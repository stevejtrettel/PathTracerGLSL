// compiler/generate/features/intersection.ts
// Geometry classes + the generated scene_intersect dispatcher.
//
// A scene may use the SDF backend (marching), the analytic backend (closed-form), or both.
// scene_intersect / scene_intersect_any are GENERATED to combine only the classes present —
// so "swapping the details of intersect" is exactly what the codegen does. Region ids are
// globally unique across both backends (§2.3), so material_of() spans them.

import { emitChartMesh, chartMeshSource } from './chartMesh.js';
import { frameExpressions } from './intrinsicFrame.js';
import charts from '../../../components/geometry/charts.glsl?raw';
import intrinsicBasis from '../../../glsl/core/intrinsic_basis.glsl?raw';
import { AMBIENT_SPACES, pointTypeFor } from '../../../components/ambient/index.js';
import type { IndexProperty } from '../../types.js';
import type { RenderPlan, PlannedPrimitiveObject, PlannedMesh, PlannedInstanceBatch, PlannedMaterial, PlannedSceneTable, DrivenPlacement, PlannedPlacement, PlannedFrame } from '../../plan/types.js';
import { bakedRegionLookup, regionMaterials } from '../../plan/regionMaterials.js';
import { isChartPlacement, isDrivenPlacement } from '../../plan/types.js';
import { materialClaimsVolume, volumeRegionIdsOf, type ContainmentRegime } from '../../plan/containment.js';
import { emptyContribution, type FeatureContribution, type PlannedTexture } from './types.js';
import type { ShaderBlock } from '../ShaderIR.js';
import { formatFloat, formatMat3, formatVec3, formatVec4 } from '../../../components/glsl-format.js';
import { emitIndex } from '../color.js';
import { modelTransmission, modelIndexRow } from '../../../components/materials/index.js';
import {
    PRIMITIVES,
    orderedPrimitiveTypes,
    primitive,
    structName,
    emitCtor,
    emitSdfCall,
    emitAnalyticTest,
    emitSignedDistance,
    emitSdfIntersect,
    marchPoint,
    emitSdfNormal,
} from '../../../components/geometry/index.js';
import {
    classifySimilarity,
    isIdentityRotation,
    isIdentityScale,
    isIdentityTranslation,
    quatConjugate,
    quatToMat3,
    rigidInverse,
    type Similarity,
} from '../../../components/geometry/similarity.js';

import bvhWalkGLSL from '../../../components/accel/bvh/bvh.glsl?raw';
import cwbvhWalkGLSL from '../../../components/accel/cwbvh/cwbvh.glsl?raw';
import { CWBVH_STACK_DEPTH } from '../../../components/accel/cwbvh/cwbvh.js';
import { NODESQ_EXTERN, NODESQ_UNIFORM } from '../../../components/data/channels.js';
import meshGLSL from '../../../components/intersection/mesh/mesh.glsl?raw';
import { MESH_TRAVERSALS, INSTANCE_ACCELS, ANALYTIC_RECORD_TEXELS, LEAF_ANALYTIC, LEAF_MESH, LEAF_BATCH, LEAF_SDF } from '../../../components/intersection/index.js';
import { generateRecordReader, sdfTailTexel } from '../records.js';
import { DATA_TEX_WIDTH } from '../../../components/data/pack.js';
import { BVH_STACK_DEPTH, BVH_TFAR_PAD, bvhWalkLines, bvhPointWalkLines } from '../../../components/accel/bvh/bvh.js';
import placementGLSL from '../../../glsl/core/placement.glsl?raw';
import marchGLSL from '../../../glsl/core/march.glsl?raw';
import dataTextureGLSL from '../../../glsl/core/data_texture.glsl?raw';
import { structFromRows } from '../schema.js';

export function contributeIntersection(plan: RenderPlan): FeatureContribution {
    // Class presence is a link-map decision (ProgramDescription.intersection.classes) —
    // no scene with geometry is empty, but a fully-empty scene contributes nothing.
    const { primitive: hasPrimitives, mesh: hasMesh, instanced: hasInstanced } = plan.program.intersection.classes;
    if (!hasPrimitives && !hasMesh && !hasInstanced) {
        return emptyContribution('intersection');
    }
    // The data rail (data_texel1d) + the accel walk support (bvh_aabb_hit/BVH_STACK_DEPTH)
    // are needed by any BVH walk — the mesh BLAS AND every instance TLAS (analytic-only
    // included: placement reads use data_texel1d). The triangle LEAF (mesh.glsl) is needed
    // only for actual triangle geometry.
    // Table dispatch (fable-object-tables): the SCALE regime — tabled objects leave the
    // unrolled arms for the scene-TLAS walk; driven/unbounded objects stay in the
    // RESIDUAL unrolled arms beside it (plus the SDF arm, unchanged).
    const tableMode = plan.program.intersection.objectDispatch === 'table' && plan.sceneTable !== undefined;
    const table = tableMode ? plan.sceneTable : undefined;
    // Boxed-SDF leaves present (impl-plan-sdf-accel T3): gates placement.glsl (the
    // leaf march conjugates by the record's rigid tail) ahead of the dispatch blocks.
    const tabledSdfPresent = tableMode && (table?.sdfRecords.length ?? 0) > 0;
    // Light-tree selection (fable-light-bvh §5): the lighting feature's generated walks
    // read nodes/records through the rail — this feature owns the addressing
    // (data_texel1d + DATA_TEX_WIDTH), so a rail-free scene under 'bvh' still gets it.
    const bvhLighting = plan.program.estimator.lighting?.selection === 'bvh'
        && plan.lights.length > 0 && plan.lightTree !== undefined;
    const needDataRail = hasMesh || hasInstanced || tableMode || bvhLighting;
    const needMeshLeaf = hasMesh || plan.instanceBatches.some((b) => b.prototype.backend === 'mesh');
    const ids = objectGlslIds(plan.objects, plan.meshes, plan.instanceBatches);
    const blocks: ShaderBlock[] = [];
    const defines: FeatureContribution['defines'] = {};
    const textures: PlannedTexture[] = [];

    // Driven placement (fable-transforms §6/§6.1): the rigid-frame query helpers +
    // per-object uniform pairs + slider metadata. Gated on the Planner's decision —
    // constant-only scenes carry ZERO placement machinery (exact linkage).
    const drivenRecords: DrivenPlacement[] = [
        ...plan.objects.map((o) => o.placement).filter((p): p is DrivenPlacement => p !== undefined && isDrivenPlacement(p)),
        ...plan.meshes.map((m) => m.placement).filter(isDrivenPlacement),
    ];
    const curvedRecords = [
        ...plan.objects.map(o => o.intrinsicPose?.live),
        ...plan.meshes.map(m => isChartPlacement(m.placement) ? m.placement.frame.live : undefined),
    ].filter((p): p is DrivenPlacement => p !== undefined);
    // A patterned + rotated constant analytic shape keeps a similarity placement (P1b) and
    // calls the SAME placement_* helpers as a driven object — but bakes constant vec4s, so it
    // needs the ABI block WITHOUT being authored-driven (no uniforms). Broaden the placement
    // gate to any PLACED analytic object; the driven-uniform machinery above stays uniform-only.
    const placedAnalytic = plan.objects.some((o) => o.intersect === 'closed-form' && o.placement !== undefined);
    const uniforms: FeatureContribution['uniforms'] = [];
    const parameters: FeatureContribution['parameters'] = {};
    // placement.glsl (the rigid-frame ABI) is needed by driven placement AND by every instance
    // batch (the loop conjugates the ray with placement_rigid/dir/normal/scale).
    if (drivenRecords.length || hasInstanced || placedAnalytic || tabledSdfPresent) {
        blocks.push({ origin: 'glsl/core/placement.glsl', source: placementGLSL });
    }
    if (curvedRecords.length) {
        blocks.push({ origin: 'glsl/core/intrinsic_basis.glsl', source: intrinsicBasis });
    }
    for (const rec of [...drivenRecords, ...curvedRecords]) {
        uniforms.push(...rec.uniforms);
        Object.assign(parameters, rec.parameters);
    }

    // Primitive math for exactly the primitives PRESENT: each is one
    // wholesale file carrying BOTH backends' functions for that primitive (§2.12 —
    // <type>_sdf also serves the analytic backend's containment classification).
    // The STRUCTS are generated from the descriptor rows first (A1: one declaration —
    // the row is the single source for struct, ctor, resolution, and validation).
    const presentTypes = new Set<string>([
        ...plan.objects.map((o) => o.type),
        // Instanced analytic prototypes contribute their primitive's struct + glsl too.
        ...plan.instanceBatches.flatMap((b) => b.prototype.backend === 'primitive' ? [b.prototype.shapeType] : []),
    ]);
    // The MARCHED set (fable-sdf-contract §4): the types whose generated
    // `<type>_sdf_intersect` + `<type>_sdf_normal` this program actually calls —
    // marched objects (residual AND tabled: the leaf arm calls the same functions)
    // plus marched instance prototypes. Exactly linked: an analytic-only program
    // carries no march code at all.
    const marchedTypes = new Set<string>([
        ...plan.objects.filter((o) => o.intersect === 'march').map((o) => o.type),
        ...plan.instanceBatches.flatMap((b) =>
            b.prototype.backend === 'primitive' && b.prototype.intersect === 'march' ? [b.prototype.shapeType] : []),
    ]);
    // A MARCH BOUND is an analytic object of a possibly DIFFERENT primitive (a torus
    // bounds with a cylinder — impl-plan-sdf-as-shape §2.2), and the marched arm calls
    // that primitive's `<type>_interval` over its struct. So the present set is closed
    // under the bound relation for the types whose arms CALL the interval — the
    // residual (unrolled) and instanced arms. A TABLED marched type's interval is the
    // TLAS node box (impl-plan-sdf-accel T4), so its bound type is NOT dragged in
    // (fable-sdf-contract B5 trimmed the previous everyone-closure). The fixpoint
    // stands: a two-step bound chain must not be a link error discovered on the GPU.
    const ambient = plan.program.measurement.ambient;
    const intervalSeeds = new Set<string>([
        ...plan.objects.filter((o) => o.intersect === 'march' && !(tableMode && o.tabled === true)).map((o) => o.type),
        ...plan.instanceBatches.flatMap((b) =>
            b.prototype.backend === 'primitive' && b.prototype.intersect === 'march' ? [b.prototype.shapeType] : []),
    ]);
    for (let grew = true; grew;) {
        grew = false;
        for (const type of [...intervalSeeds]) {
            if (ambient !== 'euclidean' && PRIMITIVES[type]?.intrinsicSdfOnly) continue;
            const mb = PRIMITIVES[type]?.marchBound;
            if (mb === undefined || mb === 'self' || mb === 'unbounded') continue;
            if (!presentTypes.has(mb.type)) { presentTypes.add(mb.type); grew = true; }
            if (!intervalSeeds.has(mb.type)) { intervalSeeds.add(mb.type); grew = true; }
        }
    }
    const present = orderedPrimitiveTypes(presentTypes).map(primitive);
    // Marching tolerances BEFORE the generated march block: march_epsilon()/
    // NORMAL_EPSILON are consumed ONLY by the generated intersects/normals now, so
    // the file rides exactly when something marches (exact linkage — an occupant
    // file no longer carries a marching half of its own).
    if (marchedTypes.size > 0) {
        blocks.push({ origin: 'glsl/core/march.glsl', source: marchGLSL });
    }
    if (present.length > 0) {
        blocks.push({
            origin: 'generated:primitive-structs',
            source: ['// Generated primitive structs (rows are the single source — A1)',
                ...present.map((d) => structFromRows(structName(d), [...d.params, ...(d.derivedFields ?? [])]))].join('\n'),
        });
    }
    const pointType = pointTypeFor(ambient);
    if (plan.objects.some(o => o.intrinsicPose) || (ambient !== 'euclidean' && plan.meshes.length)) {
        blocks.push({ origin: `components/ambient/${ambient}/placement.glsl`, source: AMBIENT_SPACES[ambient].placement! });
    }
    if (plan.program.materials.materialsReadUv) {
        blocks.push({ origin: 'components/geometry/charts.glsl', source: charts });
    }
    for (const d of present) {
        const file = ambient === 'euclidean' ? d.type : ambient;
        const source = ambient === 'euclidean' ? d.glsl : d.intrinsic?.[ambient];
        if (!source) throw new Error(`Missing ${ambient} implementation of '${d.type}'`);
        blocks.push({ origin: `components/geometry/${d.type}/${file}.glsl`, source });
    }
    // Intrinsic fields use geodesic taps in the tangent frame at p.
    // A local Euclidean field can also supply its own exact gradient.
    const authoredNormal = (d: ReturnType<typeof primitive>): boolean =>
        d.local === true && new RegExp(`vec3\\s+${d.type}_sdf_normal\\b`).test(d.glsl);
    if (marchedTypes.size > 0) {
        blocks.push({
            origin: 'generated:sdf-march',
            source: ['// Generated marching intersects + gradient normals (fable-sdf-contract §4)',
                ...present.filter((d) => marchedTypes.has(d.type))
                    .flatMap((d) => [
                        emitSdfIntersect(d, ambient),
                        ...((ambient === 'euclidean' ? !authoredNormal(d) : d.intrinsicSdfOnly) ? [emitSdfNormal(d, ambient)] : []),
                    ])].join('\n'),
        });
    }

    // Named shapes (naming batch N5): each NAMED, CONSTANT-placed object's struct is
    // hoisted to one named const — emitted source reads like the scene, machine code
    // identical (the driver folds either form). Unnamed objects keep inline ctors.
    const namedShapes = generateNamedShapes(plan.objects, ids);
    if (namedShapes !== null) {
        blocks.push({ origin: 'generated:named-shapes', source: namedShapes });
    }

    // A textured wall does not make an unrelated lamp or mesh a UV reader.
    const chartUv = (o: { materialId: number }) => plan.program.materials.uvMaterialIds?.includes(o.materialId) ?? false;

    // The occlusion query chain is a seam decision (impl-plan-exact-linkage): the opaque
    // shadow fast path is its only caller. The generated walkers (analytic_intersect_any,
    // sdf_intersect_any, scene_intersect_any) are gated together.
    const anyQuery = plan.program.intersection.anyQuery;

    // ONE dispatch over ONE list (impl-plan-sdf-as-shape T5). Each object's arm calls
    // either its shape's closed form or its shape's bounded march — a per-object fact,
    // not a scene-wide backend. Under table dispatch this covers the RESIDUAL subset
    // only (driven / unbounded / frame-retained); tabled objects are reached through
    // the scene-TLAS leaf switch instead.
    const { containment, sceneRegionAt } = plan.program.intersection;
    const volumeRegions = volumeRegionIdsOf(plan.objects, plan.meshes, plan.instanceBatches, plan.boundaryMaterials);
    const residual = tableMode ? plan.objects.filter((o) => o.tabled !== true) : plan.objects;
    const tabledSdf: SdfLeafArm[] = tableMode && table !== undefined && plan.sceneTable !== undefined
        ? plan.sceneTable.sdfRecords.map((s, i) => ({
            region: s.region, type: s.type,
            rbase: plan.sceneTable!.slot.analyticBase + (plan.sceneTable!.analyticCount + i) * ANALYTIC_RECORD_TEXELS,
        }))
        : [];
    // Per-object signed fields for MARCHED volume objects — the containment query's targets
    // (scene_region_at). Omitted when scene_region_at is not linked or no marched object
    // claims a volume interior.
    const marchedResidualVolume = sceneRegionAt && containment !== 'none'
        ? residual.filter((o) => o.intersect === 'march' && volumeRegions.has(o.index))
        : [];
    const tabledSdfVolume = sceneRegionAt && containment !== 'none'
        ? tabledSdf.filter((s) => volumeRegions.has(s.region))
        : [];
    if (marchedResidualVolume.length > 0 || tabledSdfVolume.length > 0) {
        blocks.push({ origin: 'generated:sdf-fields', source: generateSdfFields(marchedResidualVolume, tabledSdfVolume, ids, pointType) });
    }
    if (residual.length > 0) {
        const emitterRegions = new Set<number>(
            plan.lights.map((l) => l.regionId).filter((r): r is number => r !== undefined),
        );
        blocks.push({ origin: 'generated:primitive-dispatch', source: generatePrimitiveDispatch(residual, anyQuery, ids, chartUv, emitterRegions, ambient) });
    }

    // The rail's addressing (glsl/core/data_texture.glsl: data_texel1d at DATA_TEX_WIDTH)
    // + accel's ray-walk support (accel/bvh/bvh.glsl: bvh_aabb_hit, BVH_STACK_DEPTH) —
    // needed by ANY BVH walk: the mesh BLAS AND every instance TLAS (incl. analytic-only,
    // whose placement reads use data_texel1d). Included once, addressing first, before the
    // triangle leaf + the dispatch blocks that call them. The triangle LEAF (mesh.glsl) is
    // pulled ONLY when real triangle geometry exists (a mesh object or a mesh-prototype
    // instance) — an analytic-only instanced scene drags no dead triangle code.
    if (needDataRail) {
        defines.DATA_TEX_WIDTH = String(DATA_TEX_WIDTH);
        defines.BVH_STACK_DEPTH = String(BVH_STACK_DEPTH);
        defines.BVH_TFAR_PAD = String(BVH_TFAR_PAD);
        blocks.push({ origin: 'glsl/core/data_texture.glsl', source: dataTextureGLSL });
        blocks.push({ origin: 'components/accel/bvh/bvh.glsl', source: bvhWalkGLSL });
    }
    // The CWBVH occupant (fable-accel-cwbvh): scalar helpers + the integer node
    // channel + its stack depth — exact-linkage gated on the SELECTED engine.
    const cwbvhMode = hasInstanced && plan.program.intersection.instanceAccel === 'cwbvh';
    if (cwbvhMode) {
        defines.CWBVH_STACK_DEPTH = String(CWBVH_STACK_DEPTH);
        blocks.push({ origin: 'components/accel/cwbvh/cwbvh.glsl', source: cwbvhWalkGLSL });
        textures.push({ name: NODESQ_UNIFORM, source: `extern:${NODESQ_EXTERN}`, samplerType: 'usampler2D' });
    }
    if (needMeshLeaf) {
        blocks.push({ origin: 'components/intersection/mesh/mesh.glsl', source: meshGLSL });
    }

    // Rail v2 channel declarations: declare only the channels this program actually reads.
    // u_data_normals is emitted iff some mesh/mesh-prototype uses smooth normals;
    // u_data_uvs is needed only for a mesh whose own hits can be charted.
    if (needMeshLeaf) {
        textures.push(
            { name: 'u_data_vertices', source: 'extern:data_vertices' },
            { name: 'u_data_indices', source: 'extern:data_indices' },
        );
        const needMeshNormals = plan.meshes.some((m) => m.smooth)
            || plan.instanceBatches.some((b) => b.prototype.backend === 'mesh' && b.prototype.smooth);
        if (needMeshNormals) {
            textures.push({ name: 'u_data_normals', source: 'extern:data_normals' });
        }
        if (plan.meshes.some(chartUv) || plan.instanceBatches.some(b => b.prototype.backend === 'mesh' && chartUv(b))) {
            textures.push({ name: 'u_data_uvs', source: 'extern:data_uvs' });
        }
    }
    const meshEngine = MESH_TRAVERSALS[plan.program.intersection.meshTraversal];
    const instAccel = INSTANCE_ACCELS[plan.program.intersection.instanceAccel];
    const needNodes = (hasMesh && meshEngine.nodeTexture)
        || plan.meshes.some((m) => m.closed)
        || plan.instanceBatches.some((b) => b.prototype.backend === 'mesh')
        || (hasInstanced && instAccel.tlasTexture)
        || tableMode;   // the scene TLAS
    if (needNodes) textures.push({ name: 'u_data_nodes', source: 'extern:data_nodes' });
    if (hasInstanced || tableMode) textures.push({ name: 'u_data_records', source: 'extern:data_records' });

    const residualMeshes = tableMode
        ? plan.meshes.filter((m) => !table!.tabledMeshOrdinals.includes(m.ordinal))
        : plan.meshes;
    if (hasMesh) {
        if (ambient !== 'euclidean') blocks.push({ origin: `components/intersection/mesh/${ambient}.glsl`, source: chartMeshSource(ambient) });
        blocks.push({ origin: 'generated:mesh-dispatch', source: generateMeshDispatch(plan.meshes, anyQuery, plan.program.intersection.meshTraversal, ids, residualMeshes, chartUv) });
    }

    // Instanced batches (impl-plan-instancing): one prototype × N placements = the driven wrapper
    // looped over a placement texture. Mesh prototypes traverse their shared BLAS (bvh); analytic
    // prototypes intersect the closed form with s-scaled params. One region per batch.
    if (hasInstanced) {
        blocks.push({ origin: 'generated:instance-dispatch', source: generateInstanceDispatch(plan.instanceBatches, anyQuery, plan.program.intersection.instanceAccel, ids, !tableMode, chartUv) });
    }

    // The scene table (fable-object-tables): record readers + leaf dispatch + the scene
    // TLAS walk. Emitted AFTER the mesh/batch wrappers it dispatches into.
    if (tableMode) {
        const tabledSdfVolumeTypes = new Set(tabledSdfVolume.map((s) => s.type));
        blocks.push({ origin: 'generated:scene-table', source: generateSceneTable(table!, plan, ids, anyQuery, tabledSdfVolumeTypes) });
    }

    // region → material table spans EVERY geometry class (regions are globally unique).
    // The lookup FORM is a link-map decision (impl-plan-region-materials): 'data' =
    // one rail fetch against the regionMaterials tenant (table regime — generated size
    // stops scaling with objects); 'baked' = the folded per-region constants. The
    // presence guard mirrors tableMode's (a 'data' decision without a table falls back
    // to baked, exactly as 'table' dispatch itself does).
    const regionData = plan.program.materials.regionLookup === 'data' && tableMode
        && plan.sceneTable !== undefined && plan.sceneTable.regionMaterialsBase >= 0;
    const { illustration } = plan.program;
    const needsMaterial = !illustration || illustration.glass !== null || illustration.surfaceIds.length > 0;
    if (needsMaterial) blocks.push({
        origin: 'generated:material-of',
        source: regionData
            ? generateMaterialOfData(plan.sceneTable!.regionMaterialsBase, plan.ambientMedium)
            : generateMaterialOf(plan),
    });

    // region → IOR table (§2.3 generated-tables family) — only when a transmissive model
    // reads it (capability-driven, R1a; both readers — dielectric_sample and the walk's
    // eta_scale site — pass the hit point since the GRIN-interface unification).
    const needsIndex = illustration ? !!illustration.glass?.maxCrossings : plan.boundaryMaterials.some(m => modelTransmission(m.model));
    if (needsIndex) {
        const ids = illustration?.glass && new Set(illustration.glass.materialIds);
        const indexed = ids ? plan.boundaryMaterials.filter(m => ids.has(m.id)) : plan.boundaryMaterials;
        blocks.push({
            origin: 'generated:ior-of',
            source: regionData
                ? generateIorOfData(plan.meshes, plan.instanceBatches, indexed, plan.program.measurement.color)
                : generateIorOf(plan.objects, plan.meshes, plan.instanceBatches, plan.boundaryMaterials, plan.program.measurement.color, pointType),
        });
    }

    const dispersion = plan.program.dispersion;
    if (dispersion !== null && dispersion.regions.length > 0) {
        const consumers = dispersion.indexMaterials.map(id => `mat == ${id}`).join(' || ');
        const adjacent = dispersion.regions.map(id => `from == ${id} || to == ${id}`).join(' || ');
        blocks.push({ origin: 'generated:surface-dispersion', source:
            `bool surface_uses_dispersion(int mat, int from, int to) { return (${consumers}) && (${adjacent}); }` });
    }

    // Point classification (§2.7 innermost-wins) — emitted only when linked by nested
    // containment, bounded-medium camera/shadow probes, or GRIN exit tests. Tests ONLY
    // volume-claiming regions (never thin sheets or opaque medium-free solids).
    if (sceneRegionAt) {
        blocks.push({
            origin: 'generated:scene-region-at',
            source: generateSceneRegionAt(
                plan.objects, plan.meshes, plan.instanceBatches, plan.boundaryMaterials,
                plan.program.intersection.instanceAccel, ids, containment, volumeRegions, pointType, table,
            ),
        });
    }

    // The top-level dispatcher, combining only the classes present (declared after all).
    // Regions outside `volumeRegions` never claim containment in scene_region_at: under
    // 'nested' containment, a back-face hit on any non-volume region probes the entering
    // (-n) side instead of fabricating region_from = owner; under 'disjoint', only volume
    // regions exit to region_from = owner.
    const allRegionIds = [
        ...plan.objects.map((o) => o.index),
        ...plan.meshes.map((m) => m.index),
        ...plan.instanceBatches.map((b) => b.index),
    ];
    const nonVolumeRegions = allRegionIds.filter((r) => !volumeRegions.has(r));
    const volumeRegionList = allRegionIds.filter((r) => volumeRegions.has(r));
    blocks.push({
        origin: 'generated:scene-intersect',
        source: generateSceneIntersect({
            // ONE arm for every primitive object (T5) — the residual subset under
            // table dispatch, everything otherwise.
            primitive: residual.length > 0,
            mesh: hasMesh && residualMeshes.length > 0,
            instanced: hasInstanced && !tableMode,
            table: tableMode,
        }, containment, nonVolumeRegions, volumeRegionList, anyQuery),
    });

    // T4 seams: the geometry/region contract surface (§2.3 tables + the trace-loop queries).
    const provides = [
        { name: 'scene_intersect', signature: 'bool scene_intersect(Ray ray, out Hit hit)' },
        ...(sceneRegionAt ? [{ name: 'scene_region_at', signature: `int scene_region_at(${pointType} p)` }] : []),
        ...(needsMaterial ? [{ name: 'material_of', signature: 'int material_of(int region)' }] : []),
    ];
    if (anyQuery) {
        provides.push({ name: 'scene_intersect_any', signature: 'bool scene_intersect_any(Ray ray, float maxDist)' });
    }
    if (needsIndex) {
        provides.push({ name: 'ior_of', signature: `float ior_of(int region, ${pointType} p, Wavelengths wl)` });
    }

    if (dispersion !== null && dispersion.regions.length > 0)
        provides.push({ name: 'surface_uses_dispersion', signature: 'bool surface_uses_dispersion(int mat, int from, int to)' });

    // Self-require: scene_intersect probes scene_region_at only under 'nested' containment
    // (honest linkage for the seam-unused check). The placement helpers follow the same pattern.
    const requires: string[] = containment === 'nested' ? ['scene_region_at'] : [];
    if (needDataRail) {
        // The rail's addressing: provided by the included glsl/core/data_texture.glsl,
        // consumed by this feature's generated walks AND (cross-feature) by the materials
        // fill's attribute fetches — declared so the interface header forward-declares it
        // (order-independence) and seam-unused stays honest.
        provides.push({ name: 'data_texel1d', signature: 'ivec2 data_texel1d(uint i)' });
        requires.push('data_texel1d');
    }
    if (drivenRecords.length || hasInstanced || placedAnalytic || tabledSdfPresent) {
        // Only the helpers the EMITTED code calls (dir/normal are analytic-arm
        // vocabulary; a driven-SDF-only program leaves them as unlisted wholesale
        // residue of the core file, like sdf_intersect_any inside raymarch.glsl).
        // Instance batches always use all four (rigid/dir/normal/scale) in the loop;
        // the SDF leaf march uses rigid + dir (normals come from the conjugated
        // field's gradient — no placement_normal).
        const meshDriven = plan.meshes.some((m) => isDrivenPlacement(m.placement));
        const used = ['placement_rigid', 'placement_scale', ...((placedAnalytic || meshDriven || hasInstanced || tabledSdfPresent) ? ['placement_dir', 'placement_normal'] : [])];
        const sigs: Record<string, string> = {
            placement_rigid: 'vec3 placement_rigid(vec4 q, vec4 ts, vec3 p)',
            placement_dir: 'vec3 placement_dir(vec4 q, vec3 d)',
            placement_normal: 'vec3 placement_normal(vec4 q, vec3 n)',
            placement_scale: 'float placement_scale(vec4 ts)',
        };
        provides.push(...used.map((name) => ({ name, signature: sigs[name] })));
        requires.push(...used);
    }
    return { ...emptyContribution('intersection'), blocks, defines, uniforms, parameters, textures, provides, requires };
}

// ============================================================================
// Per-object GLSL identity (naming batch N5)
// ============================================================================
// Authored names flow into emitted symbols: `sdf_<name>`/`mesh_<name>`/`instance_<name>`
// wrappers and hoisted `shape_<name>` consts. Names are provenance and collision-LEGAL
// (fable-transforms §7.6), so identifiers are sanitized then deduped; unnamed objects
// keep the `object_<i>` scheme. The map spans EVERY geometry class (one identifier space,
// keyed by the shared region index).

function objectGlslIds(objects: PlannedPrimitiveObject[], meshes: PlannedMesh[], batches: PlannedInstanceBatch[]): Map<number, string> {
    const used = new Set<string>();
    const map = new Map<number, string>();
    for (const o of [...objects, ...meshes, ...batches].sort((a, b) => a.index - b.index)) {
        const base = o.name !== undefined ? sanitizeIdent(o.name) : `object_${o.index}`;
        let id = base;
        let n = 2;
        while (used.has(id)) id = `${base}_${n++}`;
        used.add(id);
        map.set(o.index, id);
    }
    return map;
}

function sanitizeIdent(name: string): string {
    // Collapse underscore RUNS: GLSL ES reserves any identifier containing `__`, and
    // ANGLE enforces it while glslang does NOT (the known dialect gap) — flatten
    // provenance paths like 'ball/#0' map char-by-char to 'ball__0' and killed the
    // flatten-tree witness at ANGLE compile (July 17 sweep). Dedup below still
    // disambiguates collapsed collisions.
    // Also trim the ends where the prefix and deduplication suffix add
    // their own separators. An unnamed group can yield a path like #0/#0.
    let s = name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'object';
    if (/^[0-9]/.test(s)) s = 'o_' + s;
    return s;
}

/** A named, CONSTANT-placed object hoists its struct to `const <Type> shape_<id>`
 *  (the `shape_` prefix keeps authored names clear of locals/params in the generated
 *  functions). Driven objects construct in-function (uniforms cannot initialize a
 *  global); unnamed objects keep inline ctors — zero churn where nothing is named. */
function hoistedShapeName(obj: PlannedPrimitiveObject, ids: Map<number, string>): string | null {
    if (obj.name === undefined) return null;
    // A retained placement means the ctor is built in-function (scaled params for the
    // closed-form arm; the march arm hoists whenever it needs no scale expression).
    const retained = obj.intersect === 'march'
        ? obj.placement !== undefined && isDrivenPlacement(obj.placement)
        : obj.placement !== undefined;
    if (retained || obj.intrinsicPose?.liveScale) return null;
    return `shape_${ids.get(obj.index)!}`;
}

function generateNamedShapes(objects: PlannedPrimitiveObject[], ids: Map<number, string>): string | null {
    const lines: string[] = [];
    for (const obj of objects) {
        const constName = hoistedShapeName(obj, ids);
        if (constName === null) continue;
        const d = primitive(obj.type);
        lines.push(`const ${structName(d)} ${constName} = ${emitCtor(d, obj.parameters)};`);
    }
    if (lines.length === 0) return null;
    return ['// Generated named shapes (authored names, constant placement — compile-time data)', ...lines].join('\n');
}

// ============================================================================
// SDF backend dispatch (per-scene)
// ============================================================================

/** One tabled SDF object's leaf arm (impl-plan-sdf-accel T3): region id + kind + the
 *  BAKED record base texel. Slot order = plan.sceneTable.sdfRecords order. */
interface SdfLeafArm { region: number; type: string; rbase: number }

function generateSdfFields(objects: PlannedPrimitiveObject[], tabled: SdfLeafArm[], ids: Map<number, string>, pointType: string): string {
    const lines: string[] = [];
    lines.push('// Generated per-object signed fields (containment targets — impl-plan-sdf-as-shape T5)');

    // Per-TYPE record-driven field helpers for TABLED objects — PROTOTYPES here
    // (the definitions live with the scene table, after the data rail + record
    // readers they need): the region-keyed queries below call them, so normals,
    // containment, and interior marching for tabled owners work off the SAME record
    // the leaf march reads.
    const tabledTypes = [...new Set(tabled.map((s) => s.type))];
    for (const t of tabledTypes) {
        lines.push(`float sdf_leaf_field_${t}(vec3 p, uint rbase);`);
    }
    if (tabledTypes.length > 0) lines.push('');

    for (const obj of objects) {
        lines.push(`float sdf_${ids.get(obj.index)!}(${pointType} p) {`);
        if (obj.intrinsicPose) lines.push(`    p = intrinsic_local(p, ${frameArgs(obj.intrinsicPose)});`);
        if (obj.placement !== undefined && isDrivenPlacement(obj.placement)) {
            // Driven (§6.1): query in the RIGID frame; the similarity-closed primitive
            // params absorb s in-shader — distances stay exact WORLD values, so the
            // marcher's stepping and every epsilon guard hold under live scale.
            const g = obj.placement;
            lines.push(`    p = placement_rigid(${g.uniformQ}, ${g.uniformTS}, p);`);
            lines.push(`    float s = placement_scale(${g.uniformTS});`);
            lines.push(`    return ${generateSDFCall(obj, ids, 's')};`);
        } else {
            // No placement = folded into the params already (world space).
            const g = obj.placement as Similarity | undefined;
            if (g !== undefined) lines.push(...emitPlacementQuery(g));
            // s·d_local keeps the wrapper a WORLD-SPACE distance field — what keeps the
            // epsilon discipline (march_epsilon/EPS_INTERFACE/ray_spawn) valid unchanged
            // (fable-transforms §5.2). s > 0 by Validator pin.
            const scalePrefix = g === undefined || isIdentityScale(g.scale) ? '' : `${formatFloat(g.scale)} * `;
            lines.push(`    return ${scalePrefix}${generateSDFCall(obj, ids, obj.intrinsicPose && frameExpressions(obj.intrinsicPose).scale)};`);
        }
        lines.push(`}`);
        lines.push('');
    }

    return lines.join('\n');
}

/** Marching and placed curved analytic objects share the local ray and hit fill.
 *  The interval restriction applies only to marches. `bound` is null for the
 *  nearest-hit dispatch (the running nearest, hit.t, is the far limit) or the occlusion
 *  distance expression for the any-query, whose acceptance is strictly before it. */
function marchedOrIntrinsicArm(obj: PlannedPrimitiveObject, ids: Map<number, string>, chartUv: boolean, bound: string | null, resetDeferred: boolean, ambient: string): string[] {
    const d = primitive(obj.type);
    const pl = obj.intrinsicPose ? emitIntrinsicPlacement(obj.intrinsicPose) : emitSdfPlacement(obj.placement);
    const far = bound ?? 'hit.t';
    const lines: string[] = ['    {'];
    for (const s of pl.setup) lines.push(`        ${s}`);
    const rayRef = pl.local ? 'lray' : 'ray';
    if (pl.local) lines.push(`        Ray lray = make_ray(${pl.ro}, ${pl.rd}, ray.wl);`);
    // A hoisted const carries UNSCALED params, so an object still holding a scale
    // residual constructs inline (post-fold, that is the driven tier only).
    let ref = pl.scale === undefined ? hoistedShapeName(obj, ids) : null;
    if (ref === null) {
        lines.push(`        ${structName(d)} shape = ${emitCtor(d, obj.parameters, pl.scale, ambient)};`);
        ref = 'shape';
    }
    const lp = ambient === 'euclidean' || pl.local ? marchPoint(rayRef, 't', ambient) : 'hit.p';
    const marched = obj.intersect === 'march';

    /** The march + hit fill, given the interval expressions. */
    const body = (t0: string, t1: string): string[] => {
        const call = marched
            ? `${d.type}_sdf_intersect(${rayRef}, ${ref}, ${t0}, ${t1}, t)`
            : `${d.type}_intersect(${rayRef}, ${ref}, t)`;
        if (bound !== null) return [`if (${call} && t < ${far}) return true;`];
        return [
            `if (${call} && t < hit.t) {`,
            ...(resetDeferred ? ['    best_idx = -1;'] : []),
            ...primitiveHitFill('    ', {
                nWorld: pl.nWorld(`${d.type}${marched ? '_sdf' : ''}_normal(${lp}, ${ref})`),
                region: obj.index,
                coordinates: coordinateFill(d, lp, ref, chartUv),
                eps: marched ? 'MARCH_CLEARANCE' : 'spawn_eps_fp(hit.p)',
            }),
            `}`,
        ];
    };

    // The bound restriction: the ray interval of the DECLARED analytic bound, clamped
    // by the running nearest / the light distance. An 'unbounded' shape (plane) skips
    // the test and marches the open interval — always visited, by its own declaration.
    const intrinsicField = ambient !== 'euclidean' && d.intrinsicSdfOnly;
    const mb = !marched || intrinsicField ? 'unbounded' : d.marchBound;
    if (mb === undefined || mb === 'unbounded') {
        // One great circle exhausts S³. In H³ keep cosh(t) and squared norms finite.
        const stop = intrinsicField ? `min(${far}, ${ambient === 'spherical' ? 'TWO_PI' : '32.0'})` : far;
        for (const l of body('0.0', stop)) lines.push(`        ${l}`);
    } else {
        const bt = mb === 'self' ? d.type : mb.type;
        const bref = mb === 'self' ? ref : emitCtor(primitive(mb.type), mb.values(obj.parameters), pl.scale, ambient);
        lines.push(`        float b0, b1;`);
        lines.push(`        if (${bt}_interval(${rayRef}, ${bref}, b0, b1)) {`);
        for (const l of body('b0', `min(b1, ${far})`)) lines.push(`            ${l}`);
        lines.push(`        }`);
    }
    lines.push('    }');
    return lines;
}

function frameArgs(frame: PlannedFrame): string {
    const { center, basis } = frameExpressions(frame);
    return `${center}, ${basis}`;
}

// Ray conjugation happens once outside any march loop. t is unchanged.
// A normal is a tangent at the hit, so its world map uses that point.
function emitIntrinsicPlacement(frame: PlannedFrame): ReturnType<typeof emitSdfPlacement> {
    const args = frameArgs(frame);
    return {
        setup: [], local: true, scale: frameExpressions(frame).scale,
        ro: `intrinsic_local(ray.origin, ${args})`,
        rd: `intrinsic_local_direction(ray.origin, ray.direction, ${args})`,
        nWorld: n => `intrinsic_world_normal(hit.p, ${n}, ${args})`,
    };
}

/** World→local RAY for one marched object's placement (impl-plan-sdf-as-shape T3) —
 *  emitPlacementQuery's tiers, for rays instead of points. The §6.1 discipline: the ray
 *  is NEVER scaled (direction stays unit, t stays a world distance); a scale residual is
 *  absorbed by the shape's params instead, which is what keeps the march's stepping and
 *  every epsilon guard world-exact. `local` false = the object already sits in world
 *  space (the folded constant case — most objects, post placement-fold). */
function emitSdfPlacement(pl: PlannedPlacement | undefined): { setup: string[]; local: boolean; ro: string; rd: string; scale?: string; nWorld: (n: string) => string } {
    if (pl === undefined) return { setup: [], local: false, ro: 'ray.origin', rd: 'ray.direction', nWorld: (n) => n };
    if (isDrivenPlacement(pl)) {
        return {
            setup: [`float s = placement_scale(${pl.uniformTS});`],
            local: true,
            ro: `placement_rigid(${pl.uniformQ}, ${pl.uniformTS}, ray.origin)`,
            rd: `placement_dir(${pl.uniformQ}, ray.direction)`,
            scale: 's',
            nWorld: (n) => `placement_normal(${pl.uniformQ}, ${n})`,
        };
    }
    const g = pl as Similarity;
    const kind = classifySimilarity(g);
    if (kind === 'identity') return { setup: [], local: false, ro: 'ray.origin', rd: 'ray.direction', nWorld: (n) => n };
    const t = g.translation;
    if (kind === 'translation') {
        return { setup: [], local: true, ro: `ray.origin - ${formatVec3(t)}`, rd: 'ray.direction', nWorld: (n) => n };
    }
    const Rt = quatToMat3(quatConjugate(g.rotation));
    const R = quatToMat3(g.rotation);
    const centered = isIdentityTranslation(t) ? 'ray.origin' : `(ray.origin - ${formatVec3(t)})`;
    return {
        setup: [], local: true,
        ro: `${formatMat3(Rt)} * ${centered}`,
        rd: `${formatMat3(Rt)} * ray.direction`,
        scale: kind === 'similarity' ? formatFloat(g.scale) : undefined,
        nWorld: isIdentityRotation(g.rotation) ? (n) => n : (n) => `${formatMat3(R)} * ${n}`,
    };
}

/**
 * World→local query-point lines for one placement (fable-transforms §5.2 tiers).
 * Emits ONLY what the authored transform needs: identity = nothing (byte gate),
 * translation = the historical subtraction (byte gate), rigid = a folded mat3
 * constant (Rᵀ), similarity = Rᵀ/s folded into one mat3 (or a plain division when
 * the rotation is trivial). The caller applies the matching s·d distance correction.
 */
function emitPlacementQuery(g: Similarity): string[] {
    const kind = classifySimilarity(g);
    if (kind === 'identity') return [];
    const t = g.translation;
    const centered = isIdentityTranslation(t) ? 'p' : `(p - ${formatVec3(t)})`;
    if (kind === 'translation') {
        return [`    p = p - ${formatVec3(t)};`];
    }
    if (kind === 'rigid') {
        return [`    p = ${formatMat3(quatToMat3(quatConjugate(g.rotation)))} * ${centered};`];
    }
    // similarity: fold 1/s into the constant so the query costs one mat3-multiply.
    if (isIdentityRotation(g.rotation)) {
        return [`    p = ${centered} / ${formatFloat(g.scale)};`];
    }
    const m = quatToMat3(quatConjugate(g.rotation)).map((v) => v / g.scale);
    return [`    p = ${formatMat3(m)} * ${centered};`];
}

/** The primitive call — DERIVED from the descriptor's schema row (impl-plan-geometry-
 *  descriptors): row order = signature order; kind≠direction params × s under the
 *  driven tier. Named constant objects reference their hoisted shape const; everyone
 *  else gets the inline ctor (literals as folded, or s-scaled expressions). */
function generateSDFCall(obj: PlannedPrimitiveObject, ids: Map<number, string>, scaleExpr?: string): string {
    const constName = hoistedShapeName(obj, ids);
    if (constName !== null) {
        return `${obj.type}_sdf(p, ${constName})`;
    }
    return emitSdfCall(primitive(obj.type), obj.parameters, { point: 'p', scale: scaleExpr, ambient: obj.intrinsicPose?.ambient });
}

// All primitive arms have the chart point in the rigid local frame.
// Struct narrowing removes unused coordinates and their computations.
function coordinateFill(d: ReturnType<typeof primitive>, chartPoint: string, shapeRef: string, chartUv: boolean): string {
    const uv = d.uvChart && chartUv
        ? `hit.uv = ${d.type}_uv(${chartPoint}, ${shapeRef});`
        : `hit.uv = vec2(hit.p.x * UV_PLANAR_SCALE, hit.p.z * UV_PLANAR_SCALE);`;
    return `hit.localP = ambient_log(${chartPoint}); ${uv}`;
}

/** THE primitive-object hit-fill (hygiene batch, audit D4: SEVEN independently-written
 *  copies of this block, already drifted on `normalize` and on field order). One shape,
 *  one order — t/found, p, frame, region_owner, element, uv — for every arm whose hit
 *  is a primitive: unrolled (marched + analytic, folded + placed), instanced
 *  (params + frame tiers), and both table leaves. Mesh arms stay their own (their
 *  normal is barycentric-interpolated and their uv comes from the leaf walk).
 *
 *  The normalize rule, settled HERE once: `<type>_normal` and the generated
 *  `<type>_sdf_normal` return UNIT vectors by contract, and every world map applied
 *  to them is a rotation (a folded constant mat3 R, `placement_normal`'s quat
 *  rotate) — length-preserving — so hit-fill NEVER re-normalizes. (The mesh arms DO:
 *  interpolated normals are genuinely non-unit.) */
function primitiveHitFill(indent: string, o: {
    nWorld: string;
    region: string | number;
    element?: string;   // default '0' — instanced arms pass the leaf-order index
    coordinates: string;
    /** Hit.eps — the arm's positional-uncertainty claim (impl-plan-epsilon-discipline):
     *  `spawn_eps_fp(hit.p)` for closed-form roots, `MARCH_CLEARANCE` for marched
     *  commits. Required so no arm can silently fall back to a wrong tier. */
    eps: string;
}): string[] {
    return [
        'hit.t = t; found = true;',
        'hit.p = ambient_geodesic(ray.origin, ray.direction, t);',
        `hit.eps = ${o.eps};`,
        `hit.frame = ambient_frame(hit.p, ${o.nWorld});`,
        'hit.ng = hit.frame.n;   // a primitive\'s normal is its true surface normal',
        `hit.region_owner = ${o.region};`,
        `hit.element = ${o.element ?? '0'};`,
        o.coordinates,
    ].map((l) => indent + l);
}

/** The rigid-frame ABI (§6.1) references for a placed analytic object — driven OR constant.
 *  Driven objects forward their two uniform names; a CONSTANT placement retained for a
 *  patterned shape (fable-imagery P1b) bakes the SAME `rigidInverse` payloads as compile-time
 *  vec4 literals, so the ONE wrapper arm serves both — a patterned shape is a movable shape
 *  with constant numbers. `placement_scale`/`_rigid`/`_dir`/`_normal` accept const args
 *  identically, so the arm body below is untouched. */
function placementRefs(p: PlannedPlacement): { q: string; ts: string } {
    if (isDrivenPlacement(p)) return { q: p.uniformQ, ts: p.uniformTS };
    const inv = rigidInverse(p);
    return { q: formatVec4(inv.q), ts: formatVec4(inv.ts) };
}


// ============================================================================
// Analytic backend dispatch (per-scene)
// ============================================================================
// Nearest-hit over the analytic objects, and a first-blocker any-hit. p and the shading frame
// come from ambient_geodesic/ambient_frame so they agree with the SDF path (cross-method match).

/** Detect an axis-aligned unit normal (±X, ±Y, ±Z) on a constant-placed plane or halfspace. */
function axisAlignedPlane(obj: PlannedPrimitiveObject): { axis: 'x' | 'y' | 'z'; sign: 1 | -1; offset: number } | null {
    if ((obj.type !== 'plane' && obj.type !== 'halfspace') || obj.placement !== undefined) return null;
    const n = obj.parameters.normal as number[];
    const offset = (obj.parameters.offset as number | undefined) ?? 0;
    const axes: Array<'x' | 'y' | 'z'> = ['x', 'y', 'z'];
    for (let i = 0; i < 3; i++) {
        if (Math.abs(Math.abs(n[i]) - 1) < 1e-6 && Math.abs(n[(i + 1) % 3]) < 1e-6 && Math.abs(n[(i + 2) % 3]) < 1e-6) {
            return { axis: axes[i], sign: n[i] > 0 ? 1 : -1, offset };
        }
    }
    return null;
}

/** Distance formula for an axis-aligned plane/halfspace dot(p, ±e_a) + offset = 0. */
function axisPlaneTExpr(ap: { axis: 'x' | 'y' | 'z'; sign: 1 | -1; offset: number }, useInvDir: boolean): string {
    const o = `ray.origin.${ap.axis}`;
    const mul = useInvDir ? `* inv_dir.${ap.axis}` : `/ ray.direction.${ap.axis}`;
    if (ap.offset === 0) return `-${o} ${mul}`;
    return ap.sign > 0
        ? `-(${o} + ${formatFloat(ap.offset)}) ${mul}`
        : `(${formatFloat(ap.offset)} - ${o}) ${mul}`;
}

interface AxisAlignedQuadInfo {
    axis: 'x' | 'y' | 'z';
    coord: number;
    uAxis: 'x' | 'y' | 'z';
    uMin: number;
    uMax: number;
    vAxis: 'x' | 'y' | 'z';
    vMin: number;
    vMax: number;
    normal: [number, number, number];
}

/** Detect a constant-placed quad whose edges lie along two distinct coordinate axes. */
function axisAlignedQuad(obj: PlannedPrimitiveObject): AxisAlignedQuadInfo | null {
    if (obj.type !== 'quad' || obj.placement !== undefined) return null;
    const c = obj.parameters.corner as number[] | undefined;
    const e1 = obj.parameters.edge1 as number[] | undefined;
    const e2 = obj.parameters.edge2 as number[] | undefined;
    if (!Array.isArray(c) || !Array.isArray(e1) || !Array.isArray(e2)) return null;
    const singleAxis = (v: number[]): number => {
        let found = -1;
        for (let i = 0; i < 3; i++) {
            if (Math.abs(v[i]) > 1e-8) {
                if (found >= 0) return -1;
                found = i;
            }
        }
        return found;
    };
    const uIdx = singleAxis(e1);
    const vIdx = singleAxis(e2);
    if (uIdx < 0 || vIdx < 0 || uIdx === vIdx) return null;
    const nIdx = 3 - uIdx - vIdx;
    const axes: Array<'x' | 'y' | 'z'> = ['x', 'y', 'z'];
    const cx = e1[1] * e2[2] - e1[2] * e2[1];
    const cy = e1[2] * e2[0] - e1[0] * e2[2];
    const cz = e1[0] * e2[1] - e1[1] * e2[0];
    const len = Math.hypot(cx, cy, cz);
    if (len < 1e-8) return null;
    return {
        axis: axes[nIdx],
        coord: c[nIdx],
        uAxis: axes[uIdx],
        uMin: Math.min(c[uIdx], c[uIdx] + e1[uIdx]),
        uMax: Math.max(c[uIdx], c[uIdx] + e1[uIdx]),
        vAxis: axes[vIdx],
        vMin: Math.min(c[vIdx], c[vIdx] + e2[vIdx]),
        vMax: Math.max(c[vIdx], c[vIdx] + e2[vIdx]),
        normal: [cx / len, cy / len, cz / len],
    };
}

function axisQuadTExpr(aq: AxisAlignedQuadInfo, useInvDir: boolean): string {
    const o = `ray.origin.${aq.axis}`;
    const mul = useInvDir ? `* inv_dir.${aq.axis}` : `/ ray.direction.${aq.axis}`;
    return aq.coord === 0 ? `-${o} ${mul}` : `(${formatFloat(aq.coord)} - ${o}) ${mul}`;
}

/** Shape expression for a constant-placed primitive: hoisted const name or inline ctor. */
function constantShapeExpr(obj: PlannedPrimitiveObject, ids: Map<number, string>): string {
    return hoistedShapeName(obj, ids) ?? emitCtor(primitive(obj.type), obj.parameters);
}

// These shortcuts assume straight rays in chart coordinates and a fixed tangent
// frame. Without those facts dispatch calls the primitive's own intersect/normal.
interface AnalyticFacts {
    plane: ReturnType<typeof axisAlignedPlane>;
    quad: AxisAlignedQuadInfo | null;
    constantNormal: number[] | null;
    box: boolean;
}

function analyticFacts(obj: PlannedPrimitiveObject, ambient: string, chartUv: boolean): AnalyticFacts {
    const facts: AnalyticFacts = { plane: null, quad: null, constantNormal: null, box: false };
    if (ambient !== 'euclidean' || obj.intersect !== 'closed-form' || obj.placement) return facts;
    facts.plane = axisAlignedPlane(obj);
    facts.quad = axisAlignedQuad(obj);
    facts.box = obj.type === 'box';
    if (chartUv && primitive(obj.type).uvChart) return facts;
    if (obj.type === 'plane' || obj.type === 'halfspace' || obj.type === 'disk') {
        facts.constantNormal = obj.parameters.normal as number[];
    } else if (facts.quad) {
        facts.constantNormal = facts.quad.normal;
    }
    return facts;
}

/** One CLOSED-FORM object's arm. Constant-placed objects in nearest-hit mode defer normal/
 *  frame/uv/eps shading until the single closest hit is known (hybrid deferred hit shading);
 *  placed objects commit immediately and clear `best_idx`. */
function analyticObjectArm(
    obj: PlannedPrimitiveObject,
    ids: Map<number, string>,
    chartUv: boolean,
    bound: string | null,
    facts: AnalyticFacts,
    useDeferred: boolean,
    useInvDir: boolean,
    trackBestN: boolean,
): string[] {
    const d = primitive(obj.type);
    const sn = structName(d);
    const lines: string[] = [];
    if (obj.placement !== undefined) {
        const { q, ts } = placementRefs(obj.placement);
        lines.push(`    {`);
        lines.push(`        Ray lray = make_ray(placement_rigid(${q}, ${ts}, ray.origin), placement_dir(${q}, ray.direction), ray.wl);`);
        lines.push(`        float s = placement_scale(${ts});`);
        if (bound !== null) {
            lines.push(`        if (${analyticTest(obj, 'lray', ids, 's')} && t < ${bound}) return true;`);
            lines.push(`    }`);
            return lines;
        }
        lines.push(`        ${sn} shape = ${emitCtor(d, obj.parameters, 's')};`);
        lines.push(`        if (${d.type}_intersect(lray, shape, t) && t < hit.t) {`);
        if (useDeferred) lines.push(`            best_idx = -1;`);
        lines.push(...primitiveHitFill('            ', {
            nWorld: `placement_normal(${q}, ${d.type}_normal(lray.origin + t * lray.direction, shape))`,
            region: obj.index,
            coordinates: coordinateFill(d, 'lray.origin + t * lray.direction', 'shape', chartUv),
            eps: 'spawn_eps_fp(hit.p)',
        }));
        lines.push(`        }`);
        lines.push(`    }`);
        return lines;
    }

    const { plane: ap, quad: aq } = facts;
    if (bound !== null) {
        if (ap !== null) {
            lines.push(`    if (abs(ray.direction.${ap.axis}) >= 1e-8) { t = ${axisPlaneTExpr(ap, useInvDir)}; if (t > 0.0 && t < ${bound}) return true; }`);
        } else if (aq !== null) {
            lines.push(`    if (abs(ray.direction.${aq.axis}) >= 1e-8) {`);
            lines.push(`        t = ${axisQuadTExpr(aq, useInvDir)};`);
            lines.push(`        if (t > 0.0 && t < ${bound}) {`);
            lines.push(`            float qu = ray.origin.${aq.uAxis} + ray.direction.${aq.uAxis} * t;`);
            lines.push(`            float qv = ray.origin.${aq.vAxis} + ray.direction.${aq.vAxis} * t;`);
            lines.push(`            if (qu >= ${formatFloat(aq.uMin)} && qu <= ${formatFloat(aq.uMax)} && qv >= ${formatFloat(aq.vMin)} && qv <= ${formatFloat(aq.vMax)}) return true;`);
            lines.push(`        }`);
            lines.push(`    }`);
        } else if (facts.box) {
            lines.push(`    if (box_intersect_inv(ray, inv_dir, ${constantShapeExpr(obj, ids)}, t) && t < ${bound}) return true;`);
        } else {
            lines.push(`    if (${analyticTest(obj, 'ray', ids)} && t < ${bound}) return true;`);
        }
        return lines;
    }

    if (useDeferred) {
        // Nearest-hit (hybrid deferred shading): constant-normal shapes record best_n inline so
        // the post-loop switch only branches for non-constant shapes (box/sphere/cylinder/SDF).
        const cn = trackBestN ? facts.constantNormal : null;
        const setBestN = cn !== null ? ` best_n = ${formatVec3(cn)};` : '';
        if (ap !== null) {
            lines.push(`    if (abs(ray.direction.${ap.axis}) >= 1e-8) { t = ${axisPlaneTExpr(ap, useInvDir)}; if (t > 0.0 && t < hit.t) { hit.t = t; best_idx = ${obj.index};${setBestN} } }`);
        } else if (aq !== null) {
            lines.push(`    if (abs(ray.direction.${aq.axis}) >= 1e-8) {`);
            lines.push(`        t = ${axisQuadTExpr(aq, useInvDir)};`);
            lines.push(`        if (t > 0.0 && t < hit.t) {`);
            lines.push(`            float qu = ray.origin.${aq.uAxis} + ray.direction.${aq.uAxis} * t;`);
            lines.push(`            float qv = ray.origin.${aq.vAxis} + ray.direction.${aq.vAxis} * t;`);
            lines.push(`            if (qu >= ${formatFloat(aq.uMin)} && qu <= ${formatFloat(aq.uMax)} && qv >= ${formatFloat(aq.vMin)} && qv <= ${formatFloat(aq.vMax)}) { hit.t = t; best_idx = ${obj.index};${setBestN} }`);
            lines.push(`        }`);
            lines.push(`    }`);
        } else if (facts.box) {
            lines.push(`    if (box_intersect_inv(ray, inv_dir, ${constantShapeExpr(obj, ids)}, t) && t < hit.t) { hit.t = t; best_idx = ${obj.index}; }`);
        } else {
            lines.push(`    if (${d.type}_intersect(ray, ${constantShapeExpr(obj, ids)}, t) && t < hit.t) { hit.t = t; best_idx = ${obj.index};${setBestN} }`);
        }
        return lines;
    }

    // Direct hit-fill for tiny scenes (1-3 constant primitives): avoids a live best_idx
    // register and post-loop re-branch while preserving axis-aligned plane and inv_dir wins.
    if (ap !== null) {
        lines.push(`    if (abs(ray.direction.${ap.axis}) >= 1e-8) {`);
        lines.push(`        t = ${axisPlaneTExpr(ap, useInvDir)};`);
        lines.push(`        if (t > 0.0 && t < hit.t) {`);
        lines.push(...primitiveHitFill('            ', {
            nWorld: formatVec3(obj.parameters.normal as number[]),
            region: obj.index,
            coordinates: coordinateFill(d, 'hit.p', constantShapeExpr(obj, ids), chartUv),
            eps: 'spawn_eps_fp(hit.p)',
        }));
        lines.push(`        }`);
        lines.push(`    }`);
        return lines;
    }
    if (aq !== null && !(d.uvChart && chartUv)) {
        lines.push(`    if (abs(ray.direction.${aq.axis}) >= 1e-8) {`);
        lines.push(`        t = ${axisQuadTExpr(aq, useInvDir)};`);
        lines.push(`        if (t > 0.0 && t < hit.t) {`);
        lines.push(`            float qu = ray.origin.${aq.uAxis} + ray.direction.${aq.uAxis} * t;`);
        lines.push(`            float qv = ray.origin.${aq.vAxis} + ray.direction.${aq.vAxis} * t;`);
        lines.push(`            if (qu >= ${formatFloat(aq.uMin)} && qu <= ${formatFloat(aq.uMax)} && qv >= ${formatFloat(aq.vMin)} && qv <= ${formatFloat(aq.vMax)}) {`);
        lines.push(...primitiveHitFill('                ', {
            nWorld: formatVec3(aq.normal),
            region: obj.index,
            coordinates: coordinateFill(d, 'hit.p', constantShapeExpr(obj, ids), chartUv),
            eps: 'spawn_eps_fp(hit.p)',
        }));
        lines.push(`            }`);
        lines.push(`        }`);
        lines.push(`    }`);
        return lines;
    }
    const constName = hoistedShapeName(obj, ids);
    const shapeRef = constName ?? 'shape';
    lines.push(`    {`);
    if (constName === null) {
        lines.push(`        ${sn} shape = ${emitCtor(d, obj.parameters)};`);
    }
    const testCall = facts.box
        ? `box_intersect_inv(ray, inv_dir, ${shapeRef}, t)`
        : `${d.type}_intersect(ray, ${shapeRef}, t)`;
    lines.push(`        if (${testCall} && t < hit.t) {`);
    lines.push(...primitiveHitFill('            ', {
        nWorld: `${d.type}_normal(hit.p, ${shapeRef})`,
        region: obj.index,
        coordinates: coordinateFill(d, 'hit.p', shapeRef, chartUv),
        eps: 'spawn_eps_fp(hit.p)',
    }));
    lines.push(`        }`);
    lines.push(`    }`);
    return lines;
}

/** Deferred shading body for one winning constant-placed closed-form primitive.
 *  Building ambient_frame INSIDE each arm lets the GPU compiler constant-fold the entire
 *  ONB (zero ALU ops) for every constant-normal plane, halfspace, quad, and disk while
 *  still running only ONCE per ray (for the winning hit). */
function deferredShadeLines(obj: PlannedPrimitiveObject, ids: Map<number, string>, chartUv: boolean, indent: string, facts: AnalyticFacts): string[] {
    const d = primitive(obj.type);
    const lines: string[] = [];
    const needUvCall = Boolean(d.uvChart && chartUv);
    if (facts.constantNormal) {
        lines.push(`${indent}hit.frame = ambient_frame(hit.p, ${formatVec3(facts.constantNormal)});`);
        lines.push(`${indent}hit.ng = hit.frame.n;`);
        return lines;
    }
    const constName = hoistedShapeName(obj, ids);
    if (constName !== null) {
        lines.push(`${indent}hit.frame = ambient_frame(hit.p, ${d.type}_normal(hit.p, ${constName}));`);
        lines.push(`${indent}hit.ng = hit.frame.n;`);
        if (needUvCall) lines.push(`${indent}hit.uv = ${d.type}_uv(hit.p, ${constName});`);
    } else if (needUvCall) {
        lines.push(`${indent}${structName(d)} shape = ${emitCtor(d, obj.parameters)};`);
        lines.push(`${indent}hit.frame = ambient_frame(hit.p, ${d.type}_normal(hit.p, shape));`);
        lines.push(`${indent}hit.ng = hit.frame.n;`);
        lines.push(`${indent}hit.uv = ${d.type}_uv(hit.p, shape);`);
    } else {
        lines.push(`${indent}hit.frame = ambient_frame(hit.p, ${d.type}_normal(hit.p, ${emitCtor(d, obj.parameters)}));`);
        lines.push(`${indent}hit.ng = hit.frame.n;`);
    }
    return lines;
}

/** Shadow-blocker priority for primitive_intersect_any: finite solid blockers first,
 *  then finite thin surfaces, then unbounded room walls/floors, then emitters last
 *  (shadow rays stop SHADOW_BACKOFF short of emitters so they almost never occlude). */
function shadowBlockerRank(obj: PlannedPrimitiveObject, emitterRegions: Set<number>): number {
    if (emitterRegions.has(obj.index)) return 3;
    if (obj.type === 'plane' || obj.type === 'halfspace') return 2;
    if (primitive(obj.type).thin) return 1;
    return 0;
}

/** THE primitive dispatch (impl-plan-sdf-as-shape T5) — ONE generated function over ONE
 *  list of objects. Uses hybrid deferred hit shading for constant closed-form primitives,
 *  hoists `inv_dir` for axis-aligned planes/halfspaces and boxes, and orders any-hit tests
 *  blocker-first. */
function generatePrimitiveDispatch(
    objects: PlannedPrimitiveObject[],
    anyQuery: boolean,
    ids: Map<number, string>,
    readsUv: (o: { materialId: number }) => boolean,
    emitterRegions: Set<number>,
    ambient: string,
): string {
    const deferredObjs = objects.filter((o) => o.intersect === 'closed-form' && !o.placement && !o.intrinsicPose);
    // Measured threshold (docs/optimal-glsl-compiler-plan.md): for 1-3 primitives, direct
    // hit-fill avoids an extra best_idx register + post-loop branch; at 4+ primitives
    // (e.g. Cornell room), deferring normal/frame/eps/uv to the winner wins cleanly.
    const hasDeferred = deferredObjs.length >= 4;
    const facts = new Map(objects.map(o => [o, analyticFacts(o, ambient, readsUv(o))]));
    const info = (o: PlannedPrimitiveObject) => facts.get(o)!;
    const complexDeferred = deferredObjs.filter(o => !info(o).constantNormal);
    const trackBestN = hasDeferred && deferredObjs.length - complexDeferred.length >= 2;
    const needsInvDir = deferredObjs.some(o => info(o).box || info(o).quad)
        || deferredObjs.filter(o => info(o).plane).length >= 2;

    // Emit object arms while grouping axis-aligned planes by axis (x/y/z) so parallel room
    // walls share a single `abs(ray.direction.<axis>) >= 1e-8` branch.
    const emitGroupedArms = (list: PlannedPrimitiveObject[], bound: string | null, deferred: boolean): string[] => {
        const out: string[] = [];
        const emitted = new Set<number>();
        for (const obj of list) {
            if (emitted.has(obj.index)) continue;
            const ap = info(obj).plane;
            if (ap !== null && (bound !== null || deferred)) {
                const sameAxis = list.filter((o) => !emitted.has(o.index) && info(o).plane?.axis === ap.axis);
                if (sameAxis.length >= 2) {
                    out.push(`    if (abs(ray.direction.${ap.axis}) >= 1e-8) {`);
                    for (const pObj of sameAxis) {
                        emitted.add(pObj.index);
                        const pInfo = info(pObj).plane!;
                        out.push(`        t = ${axisPlaneTExpr(pInfo, needsInvDir)};`);
                        if (bound !== null) {
                            out.push(`        if (t > 0.0 && t < ${bound}) return true;`);
                        } else {
                            const cn = trackBestN ? info(pObj).constantNormal : null;
                            const setBestN = cn !== null ? ` best_n = ${formatVec3(cn)};` : '';
                            out.push(`        if (t > 0.0 && t < hit.t) { hit.t = t; best_idx = ${pObj.index};${setBestN} }`);
                        }
                    }
                    out.push(`    }`);
                    continue;
                }
            }
            emitted.add(obj.index);
            out.push(...(obj.intersect === 'march' || obj.intrinsicPose
                ? marchedOrIntrinsicArm(obj, ids, readsUv(obj), bound, deferred, ambient)
                : analyticObjectArm(obj, ids, readsUv(obj), bound, info(obj), deferred, needsInvDir, trackBestN)));
        }
        return out;
    };

    const lines: string[] = ['// Generated primitive dispatch (closed forms + bounded marches, deferred hit shading)'];
    lines.push('bool primitive_intersect(Ray ray, inout Hit hit) {');
    lines.push('    bool found = false;');
    lines.push('    float t;');
    if (needsInvDir) lines.push('    vec3 inv_dir = 1.0 / ray.direction;');
    if (hasDeferred) lines.push('    int best_idx = -1;');
    if (trackBestN) lines.push('    vec3 best_n = vec3(0.0);');
    lines.push(...emitGroupedArms(objects, null, hasDeferred));
    if (hasDeferred) {
        lines.push('    if (best_idx >= 0) {');
        lines.push('        found = true;');
        lines.push('        hit.p = ambient_geodesic(ray.origin, ray.direction, hit.t);');
        lines.push('        hit.eps = spawn_eps_fp(hit.p);');
        lines.push('        hit.region_owner = best_idx;');
        lines.push('        hit.element = 0;');
        lines.push('        hit.localP = ambient_log(hit.p);');
        lines.push('        hit.uv = vec2(hit.p.x * UV_PLANAR_SCALE, hit.p.z * UV_PLANAR_SCALE);');
        if (trackBestN) {
            if (complexDeferred.length === 0) {
                lines.push('        hit.frame = ambient_frame(hit.p, best_n);');
                lines.push('        hit.ng = hit.frame.n;');
            } else {
                complexDeferred.forEach((obj, i) => {
                    const kw = i === 0 ? 'if' : 'else if';
                    lines.push(`        ${kw} (best_idx == ${obj.index}) {`);
                    lines.push(...deferredShadeLines(obj, ids, readsUv(obj), '            ', info(obj)));
                    lines.push('        }');
                });
                lines.push('        else {');
                lines.push('            hit.frame = ambient_frame(hit.p, best_n);');
                lines.push('            hit.ng = hit.frame.n;');
                lines.push('        }');
            }
        } else if (deferredObjs.length === 1) {
            lines.push(...deferredShadeLines(deferredObjs[0], ids, readsUv(deferredObjs[0]), '        ', info(deferredObjs[0])));
        } else {
            deferredObjs.forEach((obj, i) => {
                const kw = i === 0 ? 'if' : (i === deferredObjs.length - 1 ? 'else' : 'else if');
                const head = kw === 'else' ? '        else {' : `        ${kw} (best_idx == ${obj.index}) {`;
                lines.push(head);
                lines.push(...deferredShadeLines(obj, ids, readsUv(obj), '            ', info(obj)));
                lines.push('        }');
            });
        }
        lines.push('    }');
    }
    lines.push('    return found;');
    lines.push('}');

    if (anyQuery) {
        // Stable sort by shadow-blocker priority (blockers first, emitters last).
        const ordered = objects
            .map((obj, idx) => ({ obj, idx, rank: shadowBlockerRank(obj, emitterRegions) }))
            .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
            .map((e) => e.obj);
        lines.push('');
        lines.push('bool primitive_intersect_any(Ray ray, float maxDist) {');
        lines.push('    float t;');
        if (needsInvDir) lines.push('    vec3 inv_dir = 1.0 / ray.direction;');
        lines.push(...emitGroupedArms(ordered, 'maxDist', false));
        lines.push('    return false;');
        lines.push('}');
    }

    return lines.join('\n');
}

/** GLSL boolean test call that writes `t` — DERIVED from the descriptor row (quad's
 *  precomputed one-sided normal is a derived struct field). Named constant objects
 *  reference their hoisted const; with `scaleExpr` (driven §6.1), the length-like
 *  constructor args are multiplied by s in-shader. */
function analyticTest(obj: PlannedPrimitiveObject, rayVar: string, ids: Map<number, string>, scaleExpr?: string): string {
    const constName = hoistedShapeName(obj, ids);
    if (constName !== null) {
        return `${obj.type}_intersect(${rayVar}, ${constName}, t)`;
    }
    return emitAnalyticTest(primitive(obj.type), obj.parameters, rayVar, scaleExpr);
}

/** GLSL expr for the SIGNED distance to `obj` at point `p` (analytic backend) —
 *  derived: thin primitives never claim containment; everyone else reuses their own
 *  <type>_sdf body, so both backends share ONE distance truth per primitive. Named
 *  constant objects reference their hoisted const. */
function analyticSignedDistance(obj: PlannedPrimitiveObject, ids: Map<number, string>): string {
    const d = primitive(obj.type);
    if (d.thin) return '1.0e20';
    const constName = hoistedShapeName(obj, ids);
    if (constName !== null) {
        return `${obj.type}_sdf(p, ${constName})`;
    }
    return emitSignedDistance(d, obj.parameters, { point: 'p' });
}

// ============================================================================
// Mesh backend dispatch (per-scene) — impl-plan-meshes
// ============================================================================
// One wholesale triangle leaf (mesh.glsl) shared by every mesh; a generated per-mesh wrapper
// conjugates the world ray into the mesh's LOCAL frame (ray-into-local, t-preserving — the
// local direction is NOT re-normalized, so the local parameter t equals the world t) and
// assembles the world-space Hit. v0 brute force; the leaf is BVH-ready (§5.3).

/** World→local ray conjugation for one mesh placement. Returns the local origin/direction
 *  expressions (t preserved), any setup lines (driven scale), and the local→world normal map
 *  (rotation only — uniform scale never tilts a normal). Constant tiers mirror emitPlacementQuery;
 *  driven reuses the §6.1 placement helpers (rigid/dir/normal + scale), like the analytic arm. */
function emitMeshPlacement(pl: PlannedPlacement): { setup: string[]; ro: string; rd: string; nWorld: (n: string) => string } {
    if (isDrivenPlacement(pl)) {
        return {
            setup: [`float s = placement_scale(${pl.uniformTS});`],
            ro: `placement_rigid(${pl.uniformQ}, ${pl.uniformTS}, ray.origin) / s`,
            rd: `placement_dir(${pl.uniformQ}, ray.direction) / s`,
            nWorld: (n) => `placement_normal(${pl.uniformQ}, ${n})`,
        };
    }
    const g = pl as Similarity;
    const kind = classifySimilarity(g);
    if (kind === 'identity') return { setup: [], ro: 'ray.origin', rd: 'ray.direction', nWorld: (n) => n };
    const t = g.translation;
    if (kind === 'translation') {
        return { setup: [], ro: `ray.origin - ${formatVec3(t)}`, rd: 'ray.direction', nWorld: (n) => n };
    }
    // rigid or similarity: M = Rᵀ (÷ s) folded into one constant mat3 for the inverse map.
    const Rt = quatToMat3(quatConjugate(g.rotation));
    const M = kind === 'rigid' ? Rt : Rt.map((v) => v / g.scale);
    const centered = isIdentityTranslation(t) ? 'ray.origin' : `(ray.origin - ${formatVec3(t)})`;
    const R = quatToMat3(g.rotation);
    const nWorld = isIdentityRotation(g.rotation) ? (n: string) => n : (n: string) => `${formatMat3(R)} * ${n}`;
    return { setup: [], ro: `${formatMat3(M)} * ${centered}`, rd: `${formatMat3(M)} * ray.direction`, nWorld };
}

function generateMeshDispatch(meshes: PlannedMesh[], anyQuery: boolean, meshTraversal: string, ids: Map<number, string>, aggregateOver: PlannedMesh[], readsUv: (o: { materialId: number }) => boolean): string {
    const lines: string[] = [`// Generated mesh dispatch (ray-into-local; ${meshTraversal} engine)`];
    const engine = MESH_TRAVERSALS[meshTraversal];

    for (const m of meshes) {
        if (isChartPlacement(m.placement)) {
            lines.push(emitChartMesh(m, m.placement, engine, ids.get(m.index)!, readsUv(m), false));
            continue;
        }
        const pl = emitMeshPlacement(m.placement);
        const rdExpr = m.smooth && pl.rd !== 'ray.direction' ? 'mrd' : pl.rd;
        const nearest = engine.nearestCall(m.slot, { smooth: m.smooth, triCount: m.triCount, ro: pl.ro, rd: rdExpr });
        lines.push(`bool mesh_${ids.get(m.index)!}(Ray ray, inout Hit hit) {`);
        lines.push(...pl.setup.map((s) => `    ${s}`));
        if (m.smooth && pl.rd !== 'ray.direction') lines.push(`    vec3 mrd = ${pl.rd};`);
        lines.push(`    uvec3 bestTri; vec3 bestBary, gLocal;`);
        lines.push(`    if (${nearest}) {`);
        // hit.t was shrunk to the local (== world) t inside the leaf; the world point is the
        // world ray at that t (ray-into-local preserves the parameter, impl-plan-meshes §6).
        lines.push(`        hit.p = ambient_geodesic(ray.origin, ray.direction, hit.t);`);
        lines.push(`        hit.eps = spawn_eps_fp(hit.p);   // a triangle test is fp-accurate`);
        lines.push(`        hit.ng = normalize(${pl.nWorld('gLocal')});   // the triangle's plane normal`);
        if (m.smooth) {
            lines.push(`        vec3 nLocal = mesh_smooth_normal(u_data_normals, ${m.slot.vbase}u, bestTri, bestBary, ${rdExpr}, gLocal);`);
            lines.push(`        hit.frame = ambient_frame(hit.p, normalize(${pl.nWorld('nLocal')}));`);
        } else {
            lines.push(`        hit.frame = ambient_frame(hit.p, hit.ng);`);
        }
        lines.push(`        hit.region_owner = ${m.index};`);
        lines.push(`        hit.element = 0;   // per-triangle refs are a future tenant`);
        const size = isDrivenPlacement(m.placement) ? 's' : formatFloat(m.placement.scale);
        lines.push(`        hit.localP = ((${pl.ro}) + hit.t * (${rdExpr})) * ${size};`);
        lines.push(readsUv(m)
            ? `        hit.uv = mesh_interp_uv(u_data_uvs, ${m.slot.vbase}u, bestTri, bestBary);`
            : `        hit.uv = vec2(hit.p.x * UV_PLANAR_SCALE, hit.p.z * UV_PLANAR_SCALE);`);
        lines.push(`        return true;`);
        lines.push(`    }`);
        lines.push(`    return false;`);
        lines.push(`}`);
        lines.push('');
    }

    // The aggregator spans only the RESIDUAL subset under table dispatch (tabled meshes
    // are reached through the scene-TLAS leaf switch instead); empty → no aggregator.
    if (aggregateOver.length > 0) {
        lines.push('bool mesh_intersect(Ray ray, inout Hit hit) {');
        lines.push('    bool found = false;');
        for (const m of aggregateOver) lines.push(`    if (mesh_${ids.get(m.index)!}(ray, hit)) found = true;`);   // bounded by hit.t
        lines.push('    return found;');
        lines.push('}');
    }

    if (anyQuery) {
        lines.push('');
        for (const m of meshes) {
            if (isChartPlacement(m.placement)) {
                lines.push(emitChartMesh(m, m.placement, engine, ids.get(m.index)!, readsUv(m), true));
                continue;
            }
            const pl = emitMeshPlacement(m.placement);
            // maxDist is a WORLD distance; local t == world t (rd unnormalized), so compare directly.
            const any = engine.anyCall(m.slot, { triCount: m.triCount, ro: pl.ro, rd: pl.rd });
            lines.push(`bool mesh_any_${ids.get(m.index)!}(Ray ray, float maxDist) {`);
            lines.push(...pl.setup.map((s) => `    ${s}`));
            lines.push(`    return ${any};`);
            lines.push(`}`);
        }
        if (aggregateOver.length > 0) {
            lines.push('bool mesh_intersect_any(Ray ray, float maxDist) {');
            for (const m of aggregateOver) lines.push(`    if (mesh_any_${ids.get(m.index)!}(ray, maxDist)) return true;`);
            lines.push('    return false;');
            lines.push('}');
        }
    }

    return lines.join('\n');
}

// ============================================================================
// Instance dispatch (per-scene) — impl-plan-instancing + impl-plan-tlas
// ============================================================================
// One prototype × N placements, accelerated by a per-batch TLAS (a BVH over the instance WORLD
// boxes). The walk descends the TLAS with the WORLD ray (pruned by hit.t); at a leaf it loops the
// leaf's placement range and, for each, reads the placement, conjugates the ray into that instance's
// local frame, and intersects the shared prototype (mesh BLAS / analytic closed form). The leaf-item
// body is the driven-mesh / driven-analytic arm. mesh uses ÷s conjugation (Möller–Trumbore is
// non-unit-safe) + unscaled BLAS; analytic uses rigid conjugation (unit rd) + s-scaled params.

/** Params-tier ctor from one record texel: schema rows in order, mapped onto the
 *  texel's components (the pack writes them in the same order — instanceAttributeRows'
 *  one-order-truth pattern applied to the placement record). Sphere: `Sphere(rec.xyz, rec.w)`. */
function paramsCtorFromTexel(d: ReturnType<typeof primitive>, recVar: string): string {
    const comps = 'xyzw';
    let off = 0;
    const args = d.params.map((p) => {
        const w = p.shape === 'vec3' ? 3 : 1;
        const swizzle = comps.slice(off, off + w);
        off += w;
        return `${recVar}.${swizzle}`;
    });
    return `${structName(d)}(${args.join(', ')})`;
}

/** The per-placement leaf body for placement index `i` (reads texture → conjugate → intersect →
 *  record into hit / return-true for the any variant). Lines are at RELATIVE indent (0 = leaf
 *  scope); the accel occupant's walk() pads them to its own nesting depth.
 *  Params-tier analytic batches (impl-plan-placement-fold stage 3) skip conjugation
 *  entirely: ONE texel = the folded world-space parameters, intersected with the WORLD
 *  ray — no placement fetch, no ray transform, no normal back-rotation. */
function instanceLeafItem(b: PlannedInstanceBatch, forAny: boolean, chartUv: boolean, pbOverride?: number): string[] {
    // pbOverride: the cwbvh occupant's records-TWIN base (its leaf order differs from
    // the binary TLAS's — fable-accel-cwbvh §6); default = the binary-order region.
    const pb = pbOverride ?? b.slot.placementsBase;
    if (b.prototype.backend === 'primitive' && b.prototype.record === 'params') {
        const d = primitive(b.prototype.shapeType);
        const read = [
            `vec4 rec = texelFetch(u_data_records, data_texel1d(uint(${pb} + i)), 0);`,
            `${structName(d)} shape = ${paramsCtorFromTexel(d, 'rec')};`,
            'float t;',
        ];
        if (forAny) return [...read,
            `if (${b.prototype.shapeType}_intersect(ray, shape, t) && t < maxDist) return true;`];
        return [...read,
            `if (${b.prototype.shapeType}_intersect(ray, shape, t) && t < hit.t) {`,
            ...primitiveHitFill('    ', {
                nWorld: `${b.prototype.shapeType}_normal(hit.p, shape)`,
                region: b.index,
                element: 'i',   // the leaf-order placement index (attribute rows read it)
                coordinates: coordinateFill(d, 'hit.p', 'shape', chartUv),
                eps: 'spawn_eps_fp(hit.p)',
            }),
            '}'];
    }
    const read = [
        `vec4 q  = texelFetch(u_data_records, data_texel1d(uint(${pb} + 2 * i)), 0);`,
        `vec4 ts = texelFetch(u_data_records, data_texel1d(uint(${pb} + 2 * i + 1)), 0);`,
        `float s = placement_scale(ts);`,
    ];
    if (b.prototype.backend === 'mesh') {
        const g = b.prototype.geometrySlot;
        const conj = [
            'vec3 ro = placement_rigid(q, ts, ray.origin) / s;',
            'vec3 rd = placement_dir(q, ray.direction) / s;',
        ];
        if (forAny) return [...read, ...conj,
            `if (mesh_any_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${g.vbase}u, ${g.tbase}u, ${g.nbase}u, ro, rd, maxDist)) return true;`];
        return [...read, ...conj,
            'uvec3 bestTri; vec3 bestBary, gLocal;',
            `if (mesh_nearest_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${g.vbase}u, ${g.tbase}u, ${g.nbase}u, ro, rd, hit.t, bestTri, bestBary, gLocal)) {`,
            '    found = true;',
            '    hit.element = i;   // the leaf-order placement index (attribute rows read it)',
            '    hit.p = ambient_geodesic(ray.origin, ray.direction, hit.t);',
            '    hit.eps = spawn_eps_fp(hit.p);   // a triangle test is fp-accurate',
            '    hit.ng = normalize(placement_normal(q, gLocal));   // the triangle\'s plane normal',
            ...(b.prototype.smooth
                ? [
                    `    vec3 nLocal = mesh_smooth_normal(u_data_normals, ${g.vbase}u, bestTri, bestBary, rd, gLocal);`,
                    '    hit.frame = ambient_frame(hit.p, normalize(placement_normal(q, nLocal)));',
                ]
                : ['    hit.frame = ambient_frame(hit.p, hit.ng);']),
            `    hit.region_owner = ${b.index};`,
            '    hit.localP = (ro + hit.t * rd) * s;',
            chartUv
                ? `    hit.uv = mesh_interp_uv(u_data_uvs, ${g.vbase}u, bestTri, bestBary);`
                : '    hit.uv = vec2(hit.p.x * UV_PLANAR_SCALE, hit.p.z * UV_PLANAR_SCALE);',
            '}'];
    }
    const d = primitive(b.prototype.shapeType);
    const marched = b.prototype.intersect === 'march';
    const conj = [
        'vec3 ro = placement_rigid(q, ts, ray.origin);',
        'vec3 rd = placement_dir(q, ray.direction);   // unit — <type>_intersect assumes it',
        'Ray lray = make_ray(ro, rd, ray.wl);',
        `${structName(d)} shape = ${emitCtor(d, b.prototype.parameters, 's')};`,
        'float t;',
    ];
    // The MARCHED prototype (impl-plan-sdf-as-shape T7): the identical leaf item, with
    // the shape's bounded march in place of its closed form. The ray is already in the
    // prototype's own frame and the params already absorbed s, so the bound test and the
    // march need nothing further — this is the whole dividend of the T5 merge.
    const mb = d.marchBound;
    const boundOpen = marched && mb !== undefined && mb !== 'unbounded'
        ? [`float b0, b1;`, `if (!${mb === 'self' ? d.type : mb.type}_interval(lray, ${mb === 'self' ? 'shape' : emitCtor(primitive(mb.type), mb.values(b.prototype.parameters), 's')}, b0, b1)) continue;`]
        : marched ? ['float b0 = 0.0, b1 = 1.0e20;'] : [];
    const test = (far: string): string => marched
        ? `${d.type}_sdf_intersect(lray, shape, b0, min(b1, ${far}), t)`
        : `${d.type}_intersect(lray, shape, t)`;
    const normal = marched
        ? `${d.type}_sdf_normal(lray.origin + t * lray.direction, shape)`
        : `${d.type}_normal(lray.origin + t * lray.direction, shape)`;
    if (forAny) return [...read, ...conj, ...boundOpen,
        `if (${test('maxDist')} && t < maxDist) return true;`];
    return [...read, ...conj, ...boundOpen,
        `if (${test('hit.t')} && t < hit.t) {`,
        ...primitiveHitFill('    ', {
            nWorld: `placement_normal(q, ${normal})`,
            region: b.index,
            element: 'i',   // the leaf-order placement index (attribute rows read it)
            coordinates: coordinateFill(d, 'lray.origin + t * lray.direction', 'shape', chartUv),
            eps: marched ? 'MARCH_CLEARANCE' : 'spawn_eps_fp(hit.p)',
        }),
        '}'];
}

function generateInstanceDispatch(batches: PlannedInstanceBatch[], anyQuery: boolean, instanceAccel: string, ids: Map<number, string>, emitAggregator: boolean, readsUv: (o: { materialId: number }) => boolean): string {
    const lines: string[] = [`// Generated instance dispatch (${instanceAccel} — impl-plan-tlas)`];
    // The walk skeleton comes from the registry occupant (components/intersection
    // INSTANCE_ACCELS: tlas = stack-DFS over the batch's node texture, linear = the
    // baseline count-bounded scan); the per-placement leaf body is emitted here.
    const accel = INSTANCE_ACCELS[instanceAccel];

    const pbOf = (b: PlannedInstanceBatch): number | undefined =>
        instanceAccel === 'cwbvh' ? b.slot.cwbvhRecordsBase : undefined;
    for (const b of batches) {
        lines.push(`bool instance_${ids.get(b.index)!}(Ray ray, inout Hit hit) {`);
        lines.push('    bool found = false;');
        lines.push(...accel.walk(b.slot, b.instanceCount, 'hit.t', instanceLeafItem(b, false, readsUv(b), pbOf(b))));
        lines.push('    return found;');
        lines.push('}');
        lines.push('');
    }

    // Under table dispatch every batch is a scene-TLAS leaf — no linear aggregator.
    if (emitAggregator) {
        lines.push('bool instanced_intersect(Ray ray, inout Hit hit) {');
        lines.push('    bool found = false;');
        for (const b of batches) lines.push(`    if (instance_${ids.get(b.index)!}(ray, hit)) found = true;`);
        lines.push('    return found;');
        lines.push('}');
    }

    if (anyQuery) {
        lines.push('');
        for (const b of batches) {
            lines.push(`bool instance_any_${ids.get(b.index)!}(Ray ray, float maxDist) {`);
            lines.push(...accel.walk(b.slot, b.instanceCount, 'maxDist', instanceLeafItem(b, true, readsUv(b), pbOf(b))));
            lines.push('    return false;');
            lines.push('}');
        }
        if (emitAggregator) {
            lines.push('bool instanced_intersect_any(Ray ray, float maxDist) {');
            for (const b of batches) lines.push(`    if (instance_any_${ids.get(b.index)!}(ray, maxDist)) return true;`);
            lines.push('    return false;');
            lines.push('}');
        }
    }

    return lines.join('\n');
}

// ============================================================================
// Point classification — scene_region_at (§2.7 innermost-wins, §4.2)
// ============================================================================
// Among regions containing p (sdf < 0), the LEAST negative wins (innermost). The bug is one
// flipped inequality away: `d > best` among negatives — deepest-wins made a submerged sphere
// invisible (verification T2 / R-SUBMERGED). Spans both backends.

function generateSceneRegionAt(
    objects: PlannedPrimitiveObject[],
    meshes: PlannedMesh[],
    batches: PlannedInstanceBatch[],
    materials: PlannedMaterial[],
    instanceAccel: string,
    ids: Map<number, string>,
    containment: ContainmentRegime,
    volumeRegions: Set<number>,
    pointType: string,
    table?: PlannedSceneTable,
): string {
    if (containment === 'none') {
        return [
            '// Generated point classification — no bounded volume regions (uniform ambient)',
            `int scene_region_at(${pointType} p) {`,
            '    return -1;',
            '}',
        ].join('\n');
    }

    const lines: string[] = ['// Generated point classification (§2.7 innermost-wins, volume regions only)'];
    lines.push(`int scene_region_at(${pointType} p) {`);
    lines.push('    int region = -1;');
    lines.push('    float best = -1.0e20;   // best = least-negative inside distance so far');
    lines.push('    float d;');
    // ONE loop over ONE list (T5): test ONLY volume-claiming objects (never thin sheets
    // or opaque medium-free solids).
    for (const obj of objects) {
        if (!volumeRegions.has(obj.index)) continue;
        if (table !== undefined && obj.tabled === true) continue;   // containment via the record loops below
        if (obj.intersect === 'march') {
            lines.push(`    d = sdf_${ids.get(obj.index)!}(p);`);
            lines.push(`    if (d < 0.0 && d > best) { best = d; region = ${obj.index}; }`);
            continue;
        }
        if (obj.intrinsicPose) {
            const point = `intrinsic_local(p, ${frameArgs(obj.intrinsicPose)})`;
            lines.push(`    d = ${emitSignedDistance(primitive(obj.type), obj.parameters, { point, scale: frameExpressions(obj.intrinsicPose).scale, ambient: obj.intrinsicPose.ambient })};`);
        } else if (obj.placement !== undefined) {
            // Placed (§6.1) — driven OR a patterned-shape's retained constant placement (P1b):
            // classify in the rigid frame with s-scaled params — d stays an exact WORLD signed
            // distance, so innermost-wins compares correctly across constant and placed objects.
            const { q, ts } = placementRefs(obj.placement);
            lines.push(`    { vec3 lp = placement_rigid(${q}, ${ts}, p); float s = placement_scale(${ts});`);
            lines.push(`      d = ${emitSignedDistance(primitive(obj.type), obj.parameters, { point: 'lp', scale: 's' })}; }`);
        } else {
            lines.push(`    d = ${analyticSignedDistance(obj, ids)};`);
        }
        lines.push(`    if (d < 0.0 && d > best) { best = d; region = ${obj.index}; }`);
    }
    // Tabled SOLIDS — ONE DESCENT of the scene TLAS, emitted only when at least one tabled
    // solid actually claims a volume interior.
    const tabledVolAnalytic = table !== undefined
        ? objects.filter((o) => o.tabled === true && o.intersect === 'closed-form' && volumeRegions.has(o.index))
        : [];
    const tabledVolSdf = table !== undefined
        ? table.sdfRecords.filter((r) => volumeRegions.has(r.region))
        : [];
    if (table !== undefined && (tabledVolAnalytic.length > 0 || tabledVolSdf.length > 0)) {
        const analyticVolTypes = new Set(tabledVolAnalytic.map((o) => o.type));
        const sdfVolTypes = new Set(tabledVolSdf.map((r) => r.type));
        const solidKinds = table.kinds.filter((k) => analyticVolTypes.has(k.type));
        const sdfSolidKinds = table.sdfKinds.filter((k) => sdfVolTypes.has(k.type));
        const sdfSolidCount = table.sdfRecords.filter((r) => r.solid).length;
        const totalTabledSolids = table.solidCount + sdfSolidCount;
        const allTabledSolidsAreVolumes = tabledVolAnalytic.length + tabledVolSdf.length === totalTabledSolids;
        const volMatIds = materials.filter(materialClaimsVolume).map((m) => m.id);
        const leaf: string[] = [
            'for (int j = 0; j < cnt; j++) {',
            `    vec4 L = texelFetch(u_data_records, data_texel1d(${table.slot.leafListBase}u + uint(off + j)), 0);`,
            '    int lk = int(L.x); int lref = int(L.y);',
            '    uint rbase; bool solid = false;',
            ...(tabledVolAnalytic.length > 0
                ? [`    if (lk == ${LEAF_ANALYTIC}) { rbase = ${table.slot.analyticBase}u + uint(lref) * ${ANALYTIC_RECORD_TEXELS}u; solid = lref < ${table.solidCount}; }`]
                : []),
            ...(tabledVolSdf.length > 0
                ? [`    ${tabledVolAnalytic.length > 0 ? 'else ' : ''}if (lk == ${LEAF_SDF}) { rbase = ${table.slot.analyticBase}u + (${table.analyticCount}u + uint(lref)) * ${ANALYTIC_RECORD_TEXELS}u; solid = lref < ${sdfSolidCount}; }`]
                : []),
            '    else continue;   // non-volume / mesh / batch leaves',
            '    if (!solid) continue;',
            '    vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);',
            '    int reg = int(hdr.y);',
            ...(!allTabledSolidsAreVolumes
                ? [`    int rmat = material_of(reg); if (!(${volMatIds.map((id) => `rmat == ${id}`).join(' || ')})) continue;`]
                : []),
            '    float ds = 1.0e20;',
        ];
        for (const k of solidKinds) {
            const d = primitive(k.type);
            leaf.push(`    if (int(hdr.x) == ${k.code}) { ${structName(d)} shape = ${k.type}_from_record(u_data_records, rbase); ds = ${k.type}_sdf(p, shape); }`);
        }
        for (const k of sdfSolidKinds) {
            leaf.push(`    if (int(hdr.x) == ${k.code}) ds = sdf_leaf_field_${k.type}(p, rbase);`);
        }
        leaf.push('    if (ds < 0.0 && ds > best) { best = ds; region = reg; }');
        leaf.push('}');
        lines.push(...bvhPointWalkLines(table.slot.tlasBase, leaf));
    }
    // CLOSED volume meshes (fable-mesh-containment §1, amended)
    for (const m of meshes) {
        if (!volumeRegions.has(m.index)) continue;
        if (isChartPlacement(m.placement)) throw new Error('Closed mesh containment requires Euclidean placement');
        const box = m.localBox!;
        const sl = m.slot;
        const bases = `${sl.vbase}u, ${sl.tbase}u, ${sl.nbase}u`;
        lines.push(`    { // closed mesh ${ids.get(m.index) ?? m.index}`);
        lines.push('      vec3 lp = p; float ms = 1.0;');
        lines.push(...emitMeshPointQuery(m.placement).map((l) => `      ${l}`));
        lines.push('      d = 1.0e20;');
        lines.push(`      if (all(greaterThanEqual(lp, ${formatVec3(box.min)})) && all(lessThanEqual(lp, ${formatVec3(box.max)}))`);
        lines.push(`          && mesh_inside_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${bases}, lp)) {`);
        lines.push(`          d = -ms * mesh_closest_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${bases}, lp);`);
        lines.push('      } }');
        lines.push(`    if (d < 0.0 && d > best) { best = d; region = ${m.index}; }`);
    }
    // INSTANCED batches claiming an interior (impl-plan-instanced-containment)
    for (const b of batches) {
        if (b.hasInterior !== true) continue;   // exact linkage: opaque batches emit nothing
        lines.push(`    { // instanced batch ${ids.get(b.index) ?? b.index} — containment`);
        lines.push(...instanceContainmentItem(b, instanceAccel).map((l) => `    ${l}`));
        lines.push('    }');
    }
    lines.push('    return region;');
    lines.push('}');
    return lines.join('\n');
}

/**
 * The containment block for one interior-claiming batch: the TLAS point descent (or the
 * linear scan under `instanceAccel: 'linear'`, whose walk has no TLAS texture) wrapped
 * around a per-instance decode → prototype predicate → world-exact signed distance.
 *
 * Each row mirrors its own leaf item in `instanceLeafItem` — same record layout, same
 * conjugation, same scale discipline — because the two answer the same question about
 * the same instance and drift between them is the bug class this shape exists to kill:
 *   params tier: the record IS the folded WORLD shape → the field is evaluated at p, no
 *                conjugation at all (the placement-fold dividend, again).
 *   frame tier:  rigid conjugation, params ×s, so `<type>_sdf` returns a WORLD distance.
 *   mesh:        ÷s into the UNSCALED local frame, the lazy three-tier query
 *                (local box → first-hit-facing → closest triangle), distance ×s back.
 */
function instanceContainmentItem(b: PlannedInstanceBatch, accel: string): string[] {
    const pb = b.slot.placementsBase;
    const item: string[] = [];
    if (b.prototype.backend === 'primitive' && b.prototype.record === 'params') {
        const d = primitive(b.prototype.shapeType);
        item.push(
            `vec4 rec = texelFetch(u_data_records, data_texel1d(uint(${pb} + i)), 0);`,
            `${structName(d)} shape = ${paramsCtorFromTexel(d, 'rec')};`,
            `float ds = ${b.prototype.shapeType}_sdf(p, shape);`,
        );
    } else if (b.prototype.backend === 'mesh') {
        const g = b.prototype.geometrySlot;
        item.push(
            `vec4 q  = texelFetch(u_data_records, data_texel1d(uint(${pb} + 2 * i)), 0);`,
            `vec4 ts = texelFetch(u_data_records, data_texel1d(uint(${pb} + 2 * i + 1)), 0);`,
            'float s = placement_scale(ts);',
            'vec3 lp = placement_rigid(q, ts, p) / s;   // mesh data is UNSCALED (§5.2)',
            'float ds = 1.0e20;',
            `if (mesh_inside_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${g.vbase}u, ${g.tbase}u, ${g.nbase}u, lp)) {`,
            `    ds = -s * mesh_closest_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${g.vbase}u, ${g.tbase}u, ${g.nbase}u, lp);`,
            '}',
        );
    } else {
        const d = primitive(b.prototype.shapeType);
        item.push(
            `vec4 q  = texelFetch(u_data_records, data_texel1d(uint(${pb} + 2 * i)), 0);`,
            `vec4 ts = texelFetch(u_data_records, data_texel1d(uint(${pb} + 2 * i + 1)), 0);`,
            'float s = placement_scale(ts);',
            'vec3 lp = placement_rigid(q, ts, p);',
            `float ds = ${emitSignedDistance(d, b.prototype.parameters, { point: 'lp', scale: 's' })};`,
        );
    }
    item.push(`if (ds < 0.0 && ds > best) { best = ds; region = ${b.index}; }`);

    // The TLAS point descent visits only leaves whose box contains p — exactly the
    // candidate set, since a point outside an instance's world box cannot be inside it.
    // 'linear' keeps the scan (no TLAS texture); 'cwbvh' is Validator-rejected here
    // (its leaf permutation is not the binary TLAS's, so this walk would index the
    // wrong records — the same reason it rejects light-eligible batches).
    if (accel === 'linear') {
        return [
            `for (int i = 0; i < ${b.instanceCount}; i++) {`,
            ...item.map((l) => `    ${l}`),
            '}',
        ];
    }
    return bvhPointWalkLines(b.slot.tlasBase, [
        'for (int j = 0; j < cnt; j++) {',
        '    int i = off + j;',
        ...item.map((l) => `    ${l}`),
        '}',
    ]).map((l) => l.replace(/^ {4}/, ''));
}

/** World→LOCAL point conjugation lines for a mesh containment query: transform `lp` in
 *  place and set `ms` (the uniform scale — the s·d world-distance correction, §5.2).
 *  Constant tiers mirror emitPlacementQuery; driven reuses the §6.1 placement helpers.
 *  Unlike the SDF wrapper (rigid frame + s-scaled params), the mesh's vertex data is in
 *  the UNSCALED local frame, so the point divides by s and the distance multiplies back. */
function emitMeshPointQuery(pl: PlannedPlacement): string[] {
    if (isDrivenPlacement(pl)) {
        return [
            `lp = placement_rigid(${pl.uniformQ}, ${pl.uniformTS}, lp);`,
            `ms = placement_scale(${pl.uniformTS});`,
            'lp /= ms;',
        ];
    }
    const g = pl as Similarity;
    const kind = classifySimilarity(g);
    if (kind === 'identity') return [];
    const t = g.translation;
    const centered = isIdentityTranslation(t) ? 'lp' : `(lp - ${formatVec3(t)})`;
    if (kind === 'translation') return [`lp = lp - ${formatVec3(t)};`];
    if (kind === 'rigid') return [`lp = ${formatMat3(quatToMat3(quatConjugate(g.rotation)))} * ${centered};`];
    // similarity: fold 1/s into the matrix (or a plain division when rotation is trivial);
    // ms carries s for the world-distance correction.
    if (isIdentityRotation(g.rotation)) {
        return [`lp = ${centered} / ${formatFloat(g.scale)};`, `ms = ${formatFloat(g.scale)};`];
    }
    const M = quatToMat3(quatConjugate(g.rotation)).map((v) => v / g.scale);
    return [`lp = ${formatMat3(M)} * ${centered};`, `ms = ${formatFloat(g.scale)};`];
}

// ============================================================================
// The scene table (fable-object-tables): record readers + leaf dispatch + the TLAS walk
// ============================================================================
// One tree over every tabled placed thing. Leaf-list texel: (leafKind, ref, 0, 0) —
// analytic ref = record slot (header carries primKind + regionId), mesh/batch ref =
// ordinal, dispatched into the SAME generated wrappers the unrolled arms use. The
// analytic leaf reads its struct from the record and runs the SAME <type>_intersect
// the unrolled arm calls — one math, two addressings.

/** One marched scene-table leaf arm (impl-plan-sdf-as-shape T4) — the unrolled arm's
 *  body, reading its shape from a record instead of compile-time literals. `bound` is
 *  null for the nearest-hit walk or the occlusion distance for the any-walk. The
 *  interval is the node box the walk already fetched: leaf size 1 makes the node box
 *  this object's own bound, so there is no second bound test to pay for. */
function sdfLeafArm(k: { type: string; code: number }, chartUv: boolean, bound: string | null): string[] {
    const d = primitive(k.type);
    const sn = structName(d);
    const tail = sdfTailTexel(d);
    const far = bound ?? 'hit.t';
    const lp = 'lray.origin + t * lray.direction';
    const lines = [`        if (int(hdr.x) == ${k.code}) {`];
    lines.push(`            ${sn} shape = ${k.type}_from_record(u_data_records, rbase);`);
    lines.push(`            vec4 rq = texelFetch(u_data_records, data_texel1d(rbase + ${tail}u), 0);`);
    lines.push(`            vec4 rts = texelFetch(u_data_records, data_texel1d(rbase + ${tail + 1}u), 0);`);
    lines.push('            Ray lray = make_ray(placement_rigid(rq, rts, ray.origin), placement_dir(rq, ray.direction), ray.wl);');
    const call = `${k.type}_sdf_intersect(lray, shape, lt0, min(lt1, ${far}), t)`;
    if (bound !== null) {
        lines.push(`            if (${call} && t < ${far}) return true;`);
    } else {
        lines.push(`            if (${call} && t < hit.t) {`);
        lines.push(...primitiveHitFill('                ', {
            nWorld: `placement_normal(rq, ${k.type}_sdf_normal(${lp}, shape))`,
            region: 'int(hdr.y)',
            coordinates: coordinateFill(d, lp, 'shape', chartUv),
            eps: 'MARCH_CLEARANCE',
        }));
        lines.push('            }');
    }
    lines.push('        }');
    return lines;
}

function generateSceneTable(table: PlannedSceneTable, plan: RenderPlan, ids: Map<number, string>, anyQuery: boolean, tabledSdfVolumeTypes: Set<string>): string {
    const lines: string[] = ['// Generated scene table (fable-object-tables)'];
    const S = table.slot;
    const STRIDE = ANALYTIC_RECORD_TEXELS;
    // Records of a given type share a leaf arm. Specialize at that granularity.
    const chartTypes = new Set(plan.objects.filter(o => o.tabled && plan.program.materials.uvMaterialIds?.includes(o.materialId))
        .map(o => o.type));

    // Record readers for the present tabled kinds — generated from the SAME rows as the
    // structs/ctors (records.ts), so pack and read cannot drift. ONE reader per TYPE
    // across both arms (a box may be an analytic AND an SDF record — same param layout).
    const readerTypes = [...new Set([...table.kinds.map((k) => k.type), ...table.sdfKinds.map((k) => k.type)])];
    for (const t of readerTypes) {
        lines.push(generateRecordReader(primitive(t)));
    }
    lines.push('');

    // Record-driven signed fields for tabled SDF volume objects (called by scene_region_at).
    const sdfFieldKinds = table.sdfKinds.filter((k) => tabledSdfVolumeTypes.has(k.type));
    for (const k of sdfFieldKinds) {
        const d = primitive(k.type);
        const sn = structName(d);
        const tail = sdfTailTexel(d);
        lines.push(`float sdf_leaf_field_${k.type}(vec3 p, uint rbase) {`);
        lines.push(`    ${sn} shape = ${k.type}_from_record(u_data_records, rbase);`);
        lines.push(`    vec4 rq = texelFetch(u_data_records, data_texel1d(rbase + ${tail}u), 0);`);
        lines.push(`    vec4 rts = texelFetch(u_data_records, data_texel1d(rbase + ${tail + 1}u), 0);`);
        lines.push(`    return ${k.type}_sdf(placement_rigid(rq, rts, p), shape);`);
        lines.push('}');
    }
    if (sdfFieldKinds.length > 0) lines.push('');


    const tabledMeshes = plan.meshes.filter((m) => table.tabledMeshOrdinals.includes(m.ordinal));

    /** Emit only populated leaf-kind branches; collapse single-kind tables to zero dispatch. */
    const emitLeafArms = (arms: Array<{ cond: string; body: string[] }>): string[] => {
        if (arms.length === 0) return [];
        if (arms.length === 1) return arms[0].body.map((l) => l.startsWith('    ') ? l.slice(4) : l);
        const out: string[] = [];
        arms.forEach((a, i) => {
            if (i === 0) out.push(`    if (${a.cond}) {`);
            else if (i === arms.length - 1) out.push('    } else {');
            else out.push(`    } else if (${a.cond}) {`);
            out.push(...a.body);
        });
        out.push('    }');
        return out;
    };

    const nearestArms: Array<{ cond: string; body: string[] }> = [];
    if (table.kinds.length > 0) {
        const body: string[] = [
            `        uint rbase = ${S.analyticBase}u + uint(ref) * ${STRIDE}u;`,
            '        vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);',
            '        float t;',
        ];
        for (const k of table.kinds) {
            const d = primitive(k.type);
            body.push(`        if (int(hdr.x) == ${k.code}) {`);
            body.push(`            ${structName(d)} shape = ${k.type}_from_record(u_data_records, rbase);`);
            body.push(`            if (${k.type}_intersect(ray, shape, t) && t < hit.t) {`);
            body.push(...primitiveHitFill('                ', {
                nWorld: `${k.type}_normal(hit.p, shape)`,
                region: 'int(hdr.y)',
                coordinates: coordinateFill(d, 'hit.p', 'shape', chartTypes.has(k.type)),
                eps: 'spawn_eps_fp(hit.p)',
            }));
            body.push('            }');
            body.push('        }');
        }
        nearestArms.push({ cond: `lk == ${LEAF_ANALYTIC}`, body });
    }
    if (tabledMeshes.length > 0) {
        nearestArms.push({
            cond: `lk == ${LEAF_MESH}`,
            body: tabledMeshes.map((m) => `        if (ref == ${m.ordinal}) { if (mesh_${ids.get(m.index)!}(ray, hit)) found = true; }`),
        });
    }
    if (table.sdfKinds.length > 0) {
        const body: string[] = [
            `        uint rbase = ${S.analyticBase}u + (${table.analyticCount}u + uint(ref)) * ${STRIDE}u;`,
            '        vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);',
            '        float t;',
        ];
        for (const k of table.sdfKinds) body.push(...sdfLeafArm(k, chartTypes.has(k.type), null));
        nearestArms.push({ cond: `lk == ${LEAF_SDF}`, body });
    }
    if (plan.instanceBatches.length > 0) {
        nearestArms.push({
            cond: `lk == ${LEAF_BATCH}`,
            body: plan.instanceBatches.map((b) => `        if (ref == ${b.ordinal}) { if (instance_${ids.get(b.index)!}(ray, hit)) found = true; }`),
        });
    }

    // Nearest-hit leaf: kind switch over ONLY the populated leaf kinds in this scene.
    lines.push('bool scene_table_leaf(uint li, Ray ray, float lt0, float lt1, inout Hit hit) {');
    lines.push(`    vec4 L = texelFetch(u_data_records, data_texel1d(${S.leafListBase}u + li), 0);`);
    if (nearestArms.length > 1) lines.push('    int lk = int(L.x); int ref = int(L.y);');
    else lines.push('    int ref = int(L.y);');
    lines.push('    bool found = false;');
    lines.push(...emitLeafArms(nearestArms));
    lines.push('    return found;');
    lines.push('}');
    lines.push('');

    // The walk: standard stack DFS over the scene TLAS, pruned by the running nearest —
    // the shared skeleton (accel/bvh bvhWalkLines, same emitter as the instance TLAS walk).
    lines.push('bool scene_table_intersect(Ray ray, inout Hit hit) {');
    lines.push('    bool found = false;');
    lines.push(...bvhWalkLines(S.tlasBase, 'hit.t', [
        'for (int j = 0; j < cnt; j++) { if (scene_table_leaf(uint(off + j), ray, lt0, lt1, hit)) found = true; }',
    ], /*range*/ true));
    lines.push('    return found;');
    lines.push('}');

    if (anyQuery) {
        const anyArms: Array<{ cond: string; body: string[] }> = [];
        if (table.kinds.length > 0) {
            const body: string[] = [
                `        uint rbase = ${S.analyticBase}u + uint(ref) * ${STRIDE}u;`,
                '        vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);',
                '        float t;',
            ];
            for (const k of table.kinds) {
                const d = primitive(k.type);
                body.push(`        if (int(hdr.x) == ${k.code}) { ${structName(d)} shape = ${k.type}_from_record(u_data_records, rbase); if (${k.type}_intersect(ray, shape, t) && t < maxDist) return true; }`);
            }
            anyArms.push({ cond: `lk == ${LEAF_ANALYTIC}`, body });
        }
        if (tabledMeshes.length > 0) {
            anyArms.push({
                cond: `lk == ${LEAF_MESH}`,
                body: tabledMeshes.map((m) => `        if (ref == ${m.ordinal}) { if (mesh_any_${ids.get(m.index)!}(ray, maxDist)) return true; }`),
            });
        }
        if (table.sdfKinds.length > 0) {
            const body: string[] = [
                `        uint rbase = ${S.analyticBase}u + (${table.analyticCount}u + uint(ref)) * ${STRIDE}u;`,
                '        vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);',
                '        float t;',
            ];
            for (const k of table.sdfKinds) body.push(...sdfLeafArm(k, chartTypes.has(k.type), 'maxDist'));
            anyArms.push({ cond: `lk == ${LEAF_SDF}`, body });
        }
        if (plan.instanceBatches.length > 0) {
            anyArms.push({
                cond: `lk == ${LEAF_BATCH}`,
                body: plan.instanceBatches.map((b) => `        if (ref == ${b.ordinal}) { if (instance_any_${ids.get(b.index)!}(ray, maxDist)) return true; }`),
            });
        }
        lines.push('');
        lines.push('bool scene_table_leaf_any(uint li, Ray ray, float lt0, float lt1, float maxDist) {');
        lines.push(`    vec4 L = texelFetch(u_data_records, data_texel1d(${S.leafListBase}u + li), 0);`);
        if (anyArms.length > 1) lines.push('    int lk = int(L.x); int ref = int(L.y);');
        else lines.push('    int ref = int(L.y);');
        lines.push(...emitLeafArms(anyArms));
        lines.push('    return false;');
        lines.push('}');
        lines.push('');
        lines.push('bool scene_table_intersect_any(Ray ray, float maxDist) {');
        lines.push(...bvhWalkLines(S.tlasBase, 'maxDist', [
            'for (int j = 0; j < cnt; j++) { if (scene_table_leaf_any(uint(off + j), ray, lt0, lt1, maxDist)) return true; }',
        ], /*range*/ true));
        lines.push('    return false;');
        lines.push('}');
    }

    return lines.join('\n');
}

// ============================================================================
// region → material table (both backends)
// ============================================================================

function generateMaterialOf(plan: RenderPlan): string {
    const owners = regionMaterials(plan);
    const lookup = bakedRegionLookup(owners, plan.ambientMedium);
    // The normal identity inliner removes this helper and its calls.
    if (lookup.kind === 'identity') return 'int material_of(int region) { return region; }';

    const lines = ['// Generated region -> material table (§2.3)', 'int material_of(int region) {'];
    if (lookup.guardExterior) {
        lines.push(`    if (region < 0 || region >= ${owners.length}) return ${plan.ambientMedium};`);
    }
    for (const obj of lookup.rows) {
        lines.push(`    if (region == ${obj.index}) return ${obj.materialId};`);
    }
    lines.push(`    return ${lookup.fallback};`);
    lines.push('}');
    return lines.join('\n');
}

/** The DATA form (impl-plan-region-materials): region → material id is per-object
 *  DATA — one rail fetch replaces the per-region constant arms, so the generated size
 *  stops scaling with the object count (the knot scene's material_of was 3002 of its
 *  4515 lines). Ids ride the records channel four to a texel (f32 is exact far past
 *  any material count); the in-texel pick is a COMPONENT SELECT, never a dynamic
 *  vector index (the standing ANGLE dialect rule). region < 0 keeps the ambient
 *  default arm byte-for-byte. */
function generateMaterialOfData(base: number, ambientMedium: number): string {
    return [
        '// Generated region -> material lookup (impl-plan-region-materials): DATA form —',
        '// ids packed 4/texel in the records channel at the ledger-baked base.',
        'int material_of(int region) {',
        `    if (region < 0) return ${ambientMedium};`,
        `    vec4 ids = texelFetch(u_data_records, data_texel1d(uint(${base} + (region >> 2))), 0);`,
        '    int c = region & 3;',
        '    float id = c == 0 ? ids.x : c == 1 ? ids.y : c == 2 ? ids.z : ids.w;',
        '    return int(id + 0.5);',
        '}',
    ].join('\n');
}

/** The DATA form of the IOR table: the decomposition ior_of(region, p) =
 *  ior_of_material(material_of(region), p, wl). The material half STAYS generated —
 *  an index may be a FORMULA (GRIN) or a driven uniform, which is exactly why fusing
 *  it to regions was the O(N) mistake — and is sized by the MATERIAL count. The two
 *  semantic pins of the baked form carry over exactly: region −1 answers 1.0 before
 *  any fetch, and OPEN meshes (thin — excluded from the baked table) keep explicit
 *  1.0 arms, sized by the open-transmissive-mesh count (a warned configuration). */
function generateIorOfData(meshes: PlannedMesh[], batches: PlannedInstanceBatch[], materials: PlannedMaterial[], color: 'rgb' | 'spectral'): string {
    const lines: string[] = ['// Generated material -> IOR (impl-plan-region-materials: the region half is data)'];
    lines.push('float ior_of_material(int mat, vec3 p, Wavelengths wl) {');
    for (const mat of materials) {
        if (mat.medium?.ior !== undefined) {
            lines.push(`    if (mat == ${mat.id}) return ${emitIndex(mat.medium.ior as IndexProperty, color)};   // '${mat.name}' — deflecting: the medium's n(p)`);
            continue;
        }
        if (!modelTransmission(mat.model)) continue;
        const row = modelIndexRow(mat.model);
        const ior = row !== undefined ? mat.values[row.source] : undefined;
        if (ior === undefined) continue;
        const expr = emitIndex(ior as IndexProperty, color);
        lines.push(`    if (mat == ${mat.id}) return ${expr};`);
    }
    lines.push('    return 1.0;'); // non-transmissive / ambient
    lines.push('}');
    lines.push('');
    lines.push('float ior_of(int region, vec3 p, Wavelengths wl) {');
    lines.push('    if (region < 0) return 1.0;');
    const byId = new Map(materials.map((m) => [m.id, m]));
    for (const m of meshes) {
        const mat = byId.get(m.materialId);
        if (!m.closed && mat !== undefined && (mat.medium?.ior !== undefined || modelTransmission(mat.model))) {
            lines.push(`    if (region == ${m.index}) return 1.0;   // open mesh (thin): the baked table excluded it`);
        }
    }
    // The batch sibling of that rule: a batch that WANTS an interior but cannot answer
    // containment (open mesh prototype / thin primitive) stays thin, so material_of would
    // hand the data form a real ior for a region that has no inside.
    for (const b of batches) {
        const mat = byId.get(b.materialId);
        if (b.hasInterior !== true && mat !== undefined && (mat.medium?.ior !== undefined || modelTransmission(mat.model))) {
            lines.push(`    if (region == ${b.index}) return 1.0;   // batch without containment (thin): no interior`);
        }
    }
    lines.push('    return ior_of_material(material_of(region), p, wl);');
    lines.push('}');
    return lines.join('\n');
}

// region → IOR of the region's interior at a point (reference-implementations §2: dielectrics
// read the far side's IOR without a full material-properties fetch). The point argument is the
// GRIN-interface unification (impl-plan-grin-interface): a region whose material carries a
// deflecting medium answers with the medium's n(x) FORMULA evaluated at p — Snell/Fresnel at a
// curved-index wall is ordinary Snell with the LOCAL n on each side — while constant rows ignore
// p (fold away). Non-dielectric materials are 1.0 (vacuum-like — pinned in the Planner),
// ior_of(-1, p) = 1.0 (ambient; ambientMedium is a media-era concern, §2.4). Value<T>-driven ior
// reads its uniform (declared via the materials {param} scan — same for formula params).
function generateIorOf(objects: PlannedPrimitiveObject[], meshes: PlannedMesh[], batches: PlannedInstanceBatch[], materials: PlannedMaterial[], color: 'rgb' | 'spectral', pointType: string): string {
    const byId = new Map(materials.map((m) => [m.id, m]));
    const lines: string[] = ['// Generated region -> IOR table (§2.3 family; p = the GRIN-interface point argument)'];
    lines.push(`float ior_of(int region, ${pointType} p, Wavelengths wl) {`);
    // CLOSED meshes have a real interior (fable-mesh-containment) and earn rows like any
    // solid; open meshes stay off the table (thin — the Validator's warning covers them).
    // Instanced batches CLAIMING an interior (impl-plan-instanced-containment) earn rows by
    // the same rule — the region is real, so it needs an index. Omitting them was the
    // η = 1 bug: containment answered correctly, the table had no row, and every glass
    // instance rendered as perfectly clear air.
    for (const obj of [...objects, ...meshes.filter((m) => m.closed), ...batches.filter((b) => b.hasInterior === true)].sort((a, b) => a.index - b.index)) {
        const mat = byId.get(obj.materialId);
        if (!mat) continue;
        // ONE ior truth (impl-plan-grin-interface): a deflecting medium's formula IS the
        // region's index — the surface row is superseded (the Validator rejects authoring
        // both). Emitted for ANY wall model ('none' too: correct for the deferred nested
        // case, ≈ 1.0 under the v1 continuous-wall contract, and exact linkage keeps ior_of
        // out of programs with no transmission).
        if (mat.medium?.ior !== undefined) {
            lines.push(`    if (region == ${obj.index}) return ${emitIndex(mat.medium.ior as IndexProperty, color)};   // '${mat.name}' — deflecting: the medium's n(p)`);
            continue;
        }
        // Non-transmissive materials are PINNED to 1.0 (fall through to the default), even if the
        // author set an ior on them — an authored lambert ior leaking into the table silently
        // yields η = 1 at adjacent dielectric boundaries (review finding). The Validator warns.
        if (!modelTransmission(mat.model)) continue;
        // No property name here (materials-§7): the transmission capability implies a
        // region-table row on the declaring model's schema — found structurally.
        const row = modelIndexRow(mat.model);
        const ior = row !== undefined ? mat.values[row.source] : undefined;
        if (ior === undefined) continue;   // registry-test-enforced; unreachable backstop
        // The constant/driven split is emitValue's — ior_of is a region-indexed SCENE_VALUE
        // (no shading point, so it can't ride scene_material_properties, but the read obeys the
        // same one split point). An expression is rejected (the Validator already diagnosed it).
        const expr = emitIndex(ior as IndexProperty, color);
        lines.push(`    if (region == ${obj.index}) return ${expr};`);
    }
    lines.push('    return 1.0;'); // ambient / vacuum / non-transmissive regions
    lines.push('}');
    return lines.join('\n');
}

// ============================================================================
// Combined scene_intersect / scene_intersect_any dispatcher
// ============================================================================
// Emitted for exactly the backends present. The running nearest lives on hit.t (initialized to the
// far clip); each backend takes (Ray, inout Hit) and updates hit only if it finds something closer,
// so nearest-hit + bound-shrinking fall out with the Ray read-only (multi-tracing.md §5). Occlusion
// takes an explicit maxDist. See docs/trace-loop-contract.md.
// After the nearest hit is final, the dispatcher classifies the boundary ONCE (§4.2 "never per
// march step"): the owner covers its own side, so a single probe classifies the outside. The probe
// runs along the GEOMETRIC NORMAL, not the ray — the marcher stops MARCH_EPSILON shy of the
// surface, so ray-direction probes fail at grazing incidence; normal probes always clear the
// residual (EPS_INTERFACE = 10× MARCH_EPSILON). Entering ⇒ region_to = owner; exiting ⇒
// region_from = owner and the frame flips so n faces region_from (§4.1).

function generateSceneIntersect(
    arms: { primitive: boolean; mesh: boolean; instanced: boolean; table: boolean },
    containment: ContainmentRegime,
    nonVolumeRegions: number[],
    volumeRegions: number[],
    anyQuery: boolean,
): string {
    const lines: string[] = ['// Generated scene_intersect dispatcher'];

    // Under 'nested' containment, regions outside `volumeRegions` never claim containment
    // in scene_region_at, so a back-face hit probes the entering (-n) side instead of
    // fabricating region_from = owner.
    if (containment === 'nested' && nonVolumeRegions.length > 0) {
        lines.push('bool scene_region_thin(int region) {');
        lines.push(`    return ${nonVolumeRegions.map((r) => `region == ${r}`).join(' || ')};`);
        lines.push('}');
        lines.push('');
    }
    // Under 'disjoint' containment with mixed volume and non-volume objects, exiting a
    // volume sets region_from = owner while hitting the back of a non-volume keeps ambient.
    const needVolumeGuard = containment === 'disjoint' && nonVolumeRegions.length > 0 && volumeRegions.length > 0;
    if (needVolumeGuard) {
        lines.push('bool scene_region_volume(int region) {');
        lines.push(`    return ${volumeRegions.map((r) => `region == ${r}`).join(' || ')};`);
        lines.push('}');
        lines.push('');
    }

    // scene_intersect — hit.t is the running nearest (a Hit is valid only when this returns true).
    lines.push('bool scene_intersect(Ray ray, out Hit hit) {');
    lines.push('    hit.wl = ray.wl;');
    lines.push('    hit.t = MAX_DIST;   // running nearest = far clip; rest of hit undefined until a backend fills it');
    lines.push('    hit.eps = MARCH_CLEARANCE;   // conservative seed (the largest tier) — every arm overwrites; a missed arm degrades, never garbage');
    lines.push('    bool found = false;');
    if (arms.primitive) lines.push('    if (primitive_intersect(ray, hit)) found = true;');   // bounded by hit.t → only closer
    if (arms.mesh) lines.push('    if (mesh_intersect(ray, hit)) found = true;');   // bounded by hit.t → only closer
    if (arms.instanced) lines.push('    if (instanced_intersect(ray, hit)) found = true;');
    if (arms.table) lines.push('    if (scene_table_intersect(ray, hit)) found = true;');   // the scene TLAS (fable-object-tables)
    lines.push('    if (found) {');
    if (containment === 'none') {
        lines.push('        // No volume interiors in this scene: every exterior/back-side region is ambient (-1).');
        lines.push('        if (ambient_dot(ray_tangent_at(ray, hit.p), hit.ng, hit.p) < 0.0) {');
        lines.push('            hit.region_from = -1;');
        lines.push('            hit.region_to   = hit.region_owner;');
        lines.push('        } else {');
        lines.push('            hit.region_from = -1;');
        lines.push('            hit.region_to   = -1;');
        lines.push('            hit.frame = ambient_frame(hit.p, -hit.frame.n);   // §4.1: n faces region_from');
        lines.push('            hit.ng = -hit.ng;');
        lines.push('        }');
    } else if (containment === 'disjoint') {
        lines.push('        // Disjoint volumes: outside is always ambient (-1); face orientation decides entry vs exit.');
        lines.push('        if (ambient_dot(ray_tangent_at(ray, hit.p), hit.ng, hit.p) < 0.0) {');
        lines.push('            hit.region_from = -1;                   // entering from ambient');
        lines.push('            hit.region_to   = hit.region_owner;');
        lines.push('        } else {');
        lines.push(needVolumeGuard
            ? '            hit.region_from = scene_region_volume(hit.region_owner) ? hit.region_owner : -1;'
            : '            hit.region_from = hit.region_owner;     // exiting the volume');
        lines.push('            hit.region_to   = -1;');
        lines.push('            hit.frame = ambient_frame(hit.p, -hit.frame.n);   // §4.1: n faces region_from');
        lines.push('            hit.ng = -hit.ng;');
        lines.push('        }');
    } else {
        lines.push('        // §4.2/§4.3: one outside-probe along the outward normal; volume owners cover their own side.');
        lines.push('        // Which side the ray is on, and where the probe lands, are GEOMETRIC facts: both use');
        lines.push('        // the geometric normal ng, never an interpolated or perturbed shading normal.');
        lines.push('        int outside = scene_region_at(ambient_geodesic(hit.p, hit.ng, EPS_INTERFACE));');
        lines.push('        if (ambient_dot(ray_tangent_at(ray, hit.p), hit.ng, hit.p) < 0.0) {');
        lines.push('            hit.region_from = outside;              // entering the owner');
        lines.push('            hit.region_to   = hit.region_owner;');
        lines.push('        } else {');
        if (nonVolumeRegions.length > 0) {
            lines.push('            // Back-face hit on a non-volume owner: probe the entering (-n) side.');
            lines.push('            hit.region_from = scene_region_thin(hit.region_owner)');
            lines.push('                ? scene_region_at(ambient_geodesic(hit.p, hit.ng, -EPS_INTERFACE))');
            lines.push('                : hit.region_owner;             // volume owners cover their own side');
        } else {
            lines.push('            hit.region_from = hit.region_owner;     // exiting the owner');
        }
        lines.push('            hit.region_to   = outside;');
        lines.push('            hit.frame = ambient_frame(hit.p, -hit.frame.n);   // §4.1: n faces region_from');
        lines.push('            hit.ng = -hit.ng;                                  // and so does the geometric normal');
        lines.push('        }');
    }
    lines.push('    }');
    lines.push('    return found;');
    lines.push('}');
    lines.push('');

    // scene_intersect_any — occlusion within maxDist (only when the opaque shadow
    // fast path links it; the media shadow walker re-spawns scene_intersect instead).
    if (anyQuery) {
        lines.push('bool scene_intersect_any(Ray ray, float maxDist) {');
        if (arms.primitive) lines.push('    if (primitive_intersect_any(ray, maxDist)) return true;');
        if (arms.mesh) lines.push('    if (mesh_intersect_any(ray, maxDist)) return true;');
        if (arms.instanced) lines.push('    if (instanced_intersect_any(ray, maxDist)) return true;');
        if (arms.table) lines.push('    if (scene_table_intersect_any(ray, maxDist)) return true;');
        lines.push('    return false;');
        lines.push('}');
    }

    return lines.join('\n');
}
