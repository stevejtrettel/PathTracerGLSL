// compiler/generate/features/intersection.ts
// Geometry classes + the generated scene_intersect dispatcher.
//
// A scene may use the SDF backend (marching), the analytic backend (closed-form), or both.
// scene_intersect / scene_intersect_any are GENERATED to combine only the classes present —
// so "swapping the details of intersect" is exactly what the codegen does. Region ids are
// globally unique across both backends (§2.3), so material_of() spans them.

import { chartMeshSource } from './chartMesh.js';
import charts from '../../../components/geometry/charts.glsl?raw';
import intrinsicBasis from '../../../glsl/core/intrinsic_basis.glsl?raw';
import { AMBIENT_SPACES, pointTypeFor } from '../../../components/ambient/index.js';
import type { RenderPlan, DrivenPlacement } from '../../plan/types.js';
import { isChartPlacement, isDrivenPlacement } from '../../plan/types.js';
import { volumeRegionIdsOf, type ContainmentRegime } from '../../plan/containment.js';
import { emptyContribution, type FeatureContribution, type PlannedTexture } from './types.js';
import type { ShaderBlock } from '../ShaderIR.js';
import { modelTransmission } from '../../../components/materials/index.js';
import {
    marchBoundFor,
    orderedPrimitiveTypes,
    primitive,
    structName,
    emitSdfIntersect,
    emitSdfNormal,
} from '../../../components/geometry/index.js';
import bvhWalkGLSL from '../../../components/accel/bvh/bvh.glsl?raw';
import cwbvhWalkGLSL from '../../../components/accel/cwbvh/cwbvh.glsl?raw';
import { CWBVH_STACK_DEPTH } from '../../../components/accel/cwbvh/cwbvh.js';
import { NODESQ_EXTERN, NODESQ_UNIFORM } from '../../../components/data/channels.js';
import meshGLSL from '../../../components/intersection/mesh/mesh.glsl?raw';
import { MESH_TRAVERSALS, INSTANCE_ACCELS, ANALYTIC_RECORD_TEXELS } from '../../../components/intersection/index.js';
import { DATA_TEX_WIDTH } from '../../../components/data/pack.js';
import { BVH_STACK_DEPTH, BVH_TFAR_PAD } from '../../../components/accel/bvh/bvh.js';
import placementGLSL from '../../../glsl/core/placement.glsl?raw';
import marchGLSL from '../../../glsl/core/march.glsl?raw';
import dataTextureGLSL from '../../../glsl/core/data_texture.glsl?raw';
import { structFromRows } from '../schema.js';
import { objectGlslIds, generateNamedShapes } from './intersection/placement.js';
import { type SdfLeafArm, generateSdfFields, generatePrimitiveDispatch } from './intersection/primitives.js';
import { generateMeshDispatch } from './intersection/meshes.js';
import { generateInstanceDispatch } from './intersection/instancing.js';
import { generateSceneTable } from './intersection/sceneTable.js';
import {
    generateSceneRegionAt,
    generateMaterialOf,
    generateMaterialOfData,
    generateIorOfData,
    generateIorOf,
} from './intersection/regions.js';

export function contributeIntersection(plan: RenderPlan): FeatureContribution {
    const { primitive: hasPrimitives, mesh: hasMesh, instanced: hasInstanced } = plan.program.intersection.classes;
    if (!hasPrimitives && !hasMesh && !hasInstanced) {
        return emptyContribution('intersection');
    }

    const tableMode = plan.program.intersection.objectDispatch === 'table' && plan.sceneTable !== undefined;
    const table = tableMode ? plan.sceneTable : undefined;
    const tabledSdfPresent = tableMode && (table?.sdfRecords.length ?? 0) > 0;
    const bvhLighting = plan.program.estimator.lighting?.selection === 'bvh'
        && plan.lights.length > 0 && plan.lightTree !== undefined;
    const needDataRail = hasMesh || hasInstanced || tableMode || bvhLighting;
    const needMeshLeaf = hasMesh || plan.instanceBatches.some((b) => b.prototype.backend === 'mesh');
    const ids = objectGlslIds(plan.objects, plan.meshes, plan.instanceBatches);
    const blocks: ShaderBlock[] = [];
    const defines: FeatureContribution['defines'] = {};
    const textures: PlannedTexture[] = [];

    const drivenRecords: DrivenPlacement[] = [
        ...plan.objects.map((o) => o.placement).filter((p): p is DrivenPlacement => p !== undefined && isDrivenPlacement(p)),
        ...plan.meshes.map((m) => m.placement).filter(isDrivenPlacement),
    ];
    const curvedRecords = [
        ...plan.objects.map(o => o.intrinsicPose?.live),
        ...plan.meshes.map(m => isChartPlacement(m.placement) ? m.placement.frame.live : undefined),
    ].filter((p): p is DrivenPlacement => p !== undefined);
    const placedAnalytic = plan.objects.some((o) => o.intersect === 'closed-form' && o.placement !== undefined);
    const uniforms: FeatureContribution['uniforms'] = [];
    const parameters: FeatureContribution['parameters'] = {};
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

    const presentTypes = new Set<string>([
        ...plan.objects.map((o) => o.type),
        ...plan.instanceBatches.flatMap((b) => b.prototype.backend === 'primitive' ? [b.prototype.shapeType] : []),
    ]);
    const marchedTypes = new Set<string>([
        ...plan.objects.filter((o) => o.intersect === 'march').map((o) => o.type),
        ...plan.instanceBatches.flatMap((b) =>
            b.prototype.backend === 'primitive' && b.prototype.intersect === 'march' ? [b.prototype.shapeType] : []),
    ]);
    const ambient = plan.program.measurement.ambient;
    const intervalTypes = new Set<string>();
    for (const o of plan.objects) {
        if (tableMode && o.tabled) continue;
        if (typeof o.marchBound === 'object') intervalTypes.add(o.marchBound.type);
    }
    for (const { prototype } of plan.instanceBatches) {
        if (prototype.backend === 'primitive' && prototype.intersect === 'march') intervalTypes.add(prototype.shapeType);
    }
    for (const type of intervalTypes) {
        presentTypes.add(type);
        const bound = marchBoundFor(type, ambient);
        if (typeof bound === 'object') intervalTypes.add(bound.type);
    }
    const present = orderedPrimitiveTypes(presentTypes).map(primitive);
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
        const source = ambient === 'euclidean' ? d.glsl : d.intrinsic?.[ambient]?.glsl;
        if (!source) throw new Error(`Missing ${ambient} implementation of '${d.type}'`);
        blocks.push({ origin: `components/geometry/${d.type}/${file}.glsl`, source });
    }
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

    const namedShapes = generateNamedShapes(plan.objects, ids);
    if (namedShapes !== null) {
        blocks.push({ origin: 'generated:named-shapes', source: namedShapes });
    }

    const chartUv = (o: { materialId: number }) => plan.program.materials.uvMaterialIds?.includes(o.materialId) ?? false;
    const anyQuery = plan.program.intersection.anyQuery;

    const { containment, sceneRegionAt } = plan.program.intersection;
    const volumeRegions = volumeRegionIdsOf(plan.objects, plan.meshes, plan.instanceBatches, plan.boundaryMaterials);
    const residual = tableMode ? plan.objects.filter((o) => o.tabled !== true) : plan.objects;
    const tabledSdf: SdfLeafArm[] = tableMode && table !== undefined && plan.sceneTable !== undefined
        ? plan.sceneTable.sdfRecords.map((s, i) => ({
            region: s.region, type: s.type,
            rbase: plan.sceneTable!.slot.analyticBase + (plan.sceneTable!.analyticCount + i) * ANALYTIC_RECORD_TEXELS,
        }))
        : [];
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

    if (needDataRail) {
        defines.DATA_TEX_WIDTH = String(DATA_TEX_WIDTH);
        defines.BVH_STACK_DEPTH = String(BVH_STACK_DEPTH);
        defines.BVH_TFAR_PAD = String(BVH_TFAR_PAD);
        blocks.push({ origin: 'glsl/core/data_texture.glsl', source: dataTextureGLSL });
        blocks.push({ origin: 'components/accel/bvh/bvh.glsl', source: bvhWalkGLSL });
    }
    const cwbvhMode = hasInstanced && plan.program.intersection.instanceAccel === 'cwbvh';
    if (cwbvhMode) {
        defines.CWBVH_STACK_DEPTH = String(CWBVH_STACK_DEPTH);
        blocks.push({ origin: 'components/accel/cwbvh/cwbvh.glsl', source: cwbvhWalkGLSL });
        textures.push({ name: NODESQ_UNIFORM, source: `extern:${NODESQ_EXTERN}`, samplerType: 'usampler2D' });
    }
    if (needMeshLeaf) {
        blocks.push({ origin: 'components/intersection/mesh/mesh.glsl', source: meshGLSL });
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
        || tableMode;
    if (needNodes) textures.push({ name: 'u_data_nodes', source: 'extern:data_nodes' });
    if (hasInstanced || tableMode) textures.push({ name: 'u_data_records', source: 'extern:data_records' });

    const residualMeshes = tableMode
        ? plan.meshes.filter((m) => !table!.tabledMeshOrdinals.includes(m.ordinal))
        : plan.meshes;
    if (hasMesh) {
        if (ambient !== 'euclidean') blocks.push({ origin: `components/intersection/mesh/${ambient}.glsl`, source: chartMeshSource(ambient) });
        blocks.push({ origin: 'generated:mesh-dispatch', source: generateMeshDispatch(plan.meshes, anyQuery, plan.program.intersection.meshTraversal, ids, residualMeshes, chartUv) });
    }

    if (hasInstanced) {
        blocks.push({ origin: 'generated:instance-dispatch', source: generateInstanceDispatch(plan.instanceBatches, anyQuery, plan.program.intersection.instanceAccel, ids, !tableMode, chartUv) });
    }

    if (tableMode) {
        const tabledSdfVolumeTypes = new Set(tabledSdfVolume.map((s) => s.type));
        blocks.push({ origin: 'generated:scene-table', source: generateSceneTable(table!, plan, ids, anyQuery, tabledSdfVolumeTypes) });
    }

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

    const needsIndex = illustration ? !!illustration.glass?.maxCrossings : plan.boundaryMaterials.some(m => modelTransmission(m.model));
    if (needsIndex) {
        const glassIds = illustration?.glass && new Set(illustration.glass.materialIds);
        const indexed = glassIds ? plan.boundaryMaterials.filter(m => glassIds.has(m.id)) : plan.boundaryMaterials;
        blocks.push({
            origin: 'generated:ior-of',
            source: regionData
                ? generateIorOfData(plan.objects, plan.meshes, plan.instanceBatches, indexed, plan.program.measurement.color)
                : generateIorOf(plan.objects, plan.meshes, plan.instanceBatches, indexed, plan.program.measurement.color, pointType),
        });
    }

    const dispersion = plan.program.dispersion;
    if (dispersion !== null && dispersion.regions.length > 0) {
        const consumers = dispersion.indexMaterials.map(id => `mat == ${id}`).join(' || ');
        const adjacent = dispersion.regions.map(id => `from == ${id} || to == ${id}`).join(' || ');
        blocks.push({ origin: 'generated:surface-dispersion', source:
            `bool surface_uses_dispersion(int mat, int from, int to) { return (${consumers}) && (${adjacent}); }` });
    }

    if (sceneRegionAt) {
        blocks.push({
            origin: 'generated:scene-region-at',
            source: generateSceneRegionAt(
                plan.objects, plan.meshes, plan.instanceBatches, plan.boundaryMaterials,
                plan.program.intersection.instanceAccel, ids, containment, volumeRegions, pointType, table,
            ),
        });
    }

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
            primitive: residual.length > 0,
            mesh: hasMesh && residualMeshes.length > 0,
            instanced: hasInstanced && !tableMode,
            table: tableMode,
        }, containment, nonVolumeRegions, volumeRegionList, anyQuery, marchedTypes.size > 0),
    });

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
    if (dispersion !== null && dispersion.regions.length > 0) {
        provides.push({ name: 'surface_uses_dispersion', signature: 'bool surface_uses_dispersion(int mat, int from, int to)' });
    }

    const requires: string[] = containment === 'nested' ? ['scene_region_at'] : [];
    if (needDataRail) {
        provides.push({ name: 'data_texel1d', signature: 'ivec2 data_texel1d(uint i)' });
        requires.push('data_texel1d');
    }
    if (drivenRecords.length || hasInstanced || placedAnalytic || tabledSdfPresent) {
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

function generateSceneIntersect(
    arms: { primitive: boolean; mesh: boolean; instanced: boolean; table: boolean },
    containment: ContainmentRegime,
    nonVolumeRegions: number[],
    volumeRegions: number[],
    anyQuery: boolean,
    hasMarched: boolean,
): string {
    const lines: string[] = ['// Generated scene_intersect dispatcher'];

    if (containment === 'nested' && nonVolumeRegions.length > 0) {
        lines.push('bool scene_region_thin(int region) {');
        lines.push(`    return ${nonVolumeRegions.map((r) => `region == ${r}`).join(' || ')};`);
        lines.push('}');
        lines.push('');
    }
    const needVolumeGuard = containment === 'disjoint' && nonVolumeRegions.length > 0 && volumeRegions.length > 0;
    if (needVolumeGuard) {
        lines.push('bool scene_region_volume(int region) {');
        lines.push(`    return ${volumeRegions.map((r) => `region == ${r}`).join(' || ')};`);
        lines.push('}');
        lines.push('');
    }

    lines.push('bool scene_intersect(Ray ray, out Hit hit) {');
    lines.push('    hit.wl = ray.wl;');
    lines.push('    hit.t = MAX_DIST;   // running nearest = far clip; rest of hit undefined until a backend fills it');
    lines.push(hasMarched
        ? '    hit.eps = MARCH_CLEARANCE;   // conservative seed (the largest tier) — every arm overwrites; a missed arm degrades, never garbage'
        : '    hit.eps = FP_UNCERTAINTY_ABS;   // analytic/mesh-only seed (every arm overwrites with fp_uncertainty(hit.p))');
    lines.push('    bool found = false;');
    if (arms.primitive) lines.push('    if (primitive_intersect(ray, hit)) found = true;');
    if (arms.mesh) lines.push('    if (mesh_intersect(ray, hit)) found = true;');
    if (arms.instanced) lines.push('    if (instanced_intersect(ray, hit)) found = true;');
    if (arms.table) lines.push('    if (scene_table_intersect(ray, hit)) found = true;');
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
