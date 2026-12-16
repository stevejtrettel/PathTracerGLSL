// compiler/plan/Planner.ts

import { AMBIENT_SPACES, framePoint, frameTangent, intrinsicFrame } from '../../components/ambient/index.js';
import { isDrivenRadiometric } from '../../components/color/values.js';
import { planIllustration } from './illustration.js';
import { namedKindOf, SPECTRUM_KINDS } from '../../components/color/spectra/index.js';
import { COLOR_MODELS, resolveWavelengthSampler } from '../../components/color/index.js';
import type { PrimitiveObject, SceneDescription, RenderStrategy, MaterialModel, MediumDescription, MeshObject, Vec3, MaterialProperty, BlackbodyValue, GlslExpression, ValueParam, Transform, ParameterMetadata, SpectrumValue, DataReads, SpectralIndex } from '../types.js';
import { isPrimitiveObject, isValueParam, mediumRoutesToTracking, mediumWeightsAbsorption, mediumScatters, isMeshObject, isInstancedObject } from '../types.js';
import type { SceneFeatures } from '../analyze/types.js';
import { materialUseOf } from '../analyze/Analyzer.js';
import { resolveColorProperty, resolveScalarProperty } from './values.js';
import { MATERIAL_MODELS, modelTwoSidedShading, modelTerminatesOnHit, modelIndexRow, EMISSION_KEY } from '../../components/materials/index.js';
import { LIGHT_KINDS, applyAuthoredDefaults, DEFAULT_LIGHT_SELECTION } from '../../components/lights/index.js';
import { isRadiometric, type AuthoredParamSpec } from '../../components/descriptors.js';
import { lightTableLayout } from '../../components/lights/table.js';
import { meshWorldArea } from '../../components/lights/mesh/mesh.js';
import { tonemapModel } from '../../components/tonemap/index.js';
import { VOLUME_SCATTERING_MODELS } from '../../components/volume_scattering/index.js';
import {
    PRIMITIVES, primitive, primitiveBounds, marchBoundFor, resolvePrimitiveValues,
    canonicalizePrimitiveParameters, classifyPlacement, foldPlacementIntoParameters, derivedFold, resolveBackend,
} from '../../components/geometry/index.js';
import {
    IDENTITY_QUAT,
    isDrivenTransform,
    isIdentityRotation,
    isIdentityTranslation,
    quatFromAxes,
    quatFromAxisAngle,
    quatNormalize,
    rigidInverse,
    similarityFromTransform,
    quaternionProblem,
    type Quat,
    type Vec3Tuple,
} from '../../components/geometry/similarity.js';
import { DiagnosticBag } from '../../errors/core/DiagnosticBag.js';
import type { RenderPlan, PlacedScene, ScenePlan, ScenePrimitiveObject, SceneMesh, SceneInstanceBatch, SceneLight, PlannedPrimitiveObject, PlannedMesh, PlannedInstanceBatch, PlannedMaterial, PlannedMedium, PlannedLight, PlannedSceneTable, ProgramDescription, PlannedPipeline, DrivenPlacement, PlannedPlacement, PlannedFrame, ResolvedProperty, ResolvedEnvironment } from './types.js';
import { meshScaleLimit, primitiveScaleLimit, type ScaleLimit } from '../analyze/intrinsicScale.js';
import { meshExtent, meshChartScale, sceneMeshes } from '../../components/intersection/mesh/mesh.js';
import { meshLocalBox } from '../../components/intersection/mesh/topology.js';
import { type FrameDemand, dataTenantsOf, keepsLocalFrame, materialReadsLocal, materialReadsUv, lightRosterOf, authoredLightEmission, batchNeedsInterior, batchPlacementRecordOf, lightBatchesOf, samplesBatchLights, dataReadsOf, unionDataReads } from './dataTenants.js';
import { planDataLayout } from '../../components/data/ledger.js';
import { resolveMeasurement } from './measurement.js';
import { classifyContainment, volumeRegionIdsOf, type ContainmentRegime } from './containment.js';
import { AOVS } from '../../components/aov/index.js';
import { planPictures, pictureBuffer, bufferRef, ACCUMULATION_BUFFER } from './pictures.js';
import { sceneInstanceBatches, instanceAttributeRows, placementCount } from '../../components/intersection/instancing/instancing.js';
import { DEFAULT_MESH_TRAVERSAL, DEFAULT_INSTANCE_ACCEL, DEFAULT_OBJECT_DISPATCH, MARCHED_TABLE_THRESHOLD } from '../../components/intersection/index.js';

/** Registered primitive types — unknowns must diagnose here, not throw downstream
 *  (impl-plan-geometry-descriptors: the capability IS the descriptor fact). */
const implementedTypes = () => Object.keys(PRIMITIVES);

/** C2: the ONE place env defaults resolve — the plan record is closed (no optionals),
 *  so Generate reads values, never re-derives defaults. */
function resolveEnvironment(env: SceneDescription['environment']): ResolvedEnvironment {
    if (env === undefined || env.type === 'none') return { type: 'none' };
    if (env.type === 'constant') {
        // The color goes through the SAME spectrum normalization as material spectra: a
        // scalar broadcasts to a vec3, blackbody forms survive, a scalar {param} default
        // broadcasts. (Passed through raw, a scalar color crashed the GLSL formatter.)
        // (The cast drops GlslExpression from the return type: an env color cannot be one.)
        const color = resolveColorProperty(env.color, [0, 0, 0]) as SpectrumValue;
        return { type: 'constant', color, intensity: env.intensity ?? 1.0 };
    }
    if (env.type === 'image') return { type: 'image', url: env.url, intensity: env.intensity ?? 1.0, rotation: env.rotation ?? 0.0 };
    return { type: 'procedural', glsl: env.glsl, intensity: env.intensity ?? 1.0, rotation: env.rotation ?? 0.0 };
}

/**
 * The Plan stage for a scene's renderers. The scene is planned once (planScene), and each
 * strategy's decisions against it (planProgram). The data layout holds the union of the optional
 * structures those decisions read, and the scene is placed in it once (placeScene). Each
 * renderer's RenderPlan is that placed scene with its own decisions and pipeline, so every
 * renderer on the scene sees the same scene facts at the same addresses.
 */
export function planRenderers(features: SceneFeatures, scene: SceneDescription, strategies: RenderStrategy[], bag: DiagnosticBag): { reads: DataReads; placed: PlacedScene; plans: RenderPlan[] } {
    const scenePlan = planScene(scene, bag, features.materials);
    // The containment proof depends only on geometry and interiors, even when
    // strategies choose different intersection backends or volume estimators.
    const { objects, meshes, instanceBatches, materials, ambientMedium } = scenePlan;
    // A Euclidean box cannot prove hyperbolic volumes disjoint. Use the
    // intrinsic signed-distance query whenever there are interior regions.
    const containment = features.ambientSpace === 'euclidean'
        ? classifyContainment(objects, meshes, instanceBatches, materials, ambientMedium >= 0, scene.objects)
        : volumeRegionIdsOf(objects, meshes, instanceBatches, materials).size ? 'nested' : 'none';
    const programs = strategies.map((strategy) => planProgram(features, scene, strategy, scenePlan, containment, bag));
    const reads = unionDataReads(programs.map(program => dataReadsOf(program, scenePlan)));
    // Only table consumers constrain shared table eligibility. The actual
    // rigid wrappers remain private to programs that read these coordinates.
    const tableReaders = programs.filter(p => p.intersection.objectDispatch === 'table').map(p => directCoordinates(p.illustration));
    const placed = placeScene(scene, scenePlan, reads, {
        uv: tableReaders.some(d => d.uv), local: tableReaders.some(d => d.local),
    });
    const plans = programs.map(program => {
        const shader = directCoordinates(program.illustration);
        const objects = shader.uv || shader.local ? placed.objects.map(o => {
            const obj = scene.objects[o.index];
            if (!obj || !isPrimitiveObject(obj) || !obj.transform || isDrivenTransform(obj.transform)) return o;
            if (scene.ambientSpace.type === 'euclidean' && !keepsLocalFrame(obj, scene, shader)) return o;
            return planPrimitive(scene, obj, o.index, o.materialId, resolveBackend(obj.type, obj.backend)!, shader);
        }) : placed.objects;
        return { ...placed, objects, program, pipeline: planPipeline(program) };
    });
    return { reads, placed, plans };
}

function directCoordinates(style: ProgramDescription['illustration']): FrameDemand {
    return { uv: style?.shaders.some(s => s.readsUv), local: style?.shaders.some(s => s.readsLocal) };
}

/** Light records need world coordinates even when intersection retains a local
 * frame. Intrinsic emitters have a centre and any direction is based there.
 * The rigid motion acts on that tangent at the local centre, after scaling. */
function emitterParameters({ type, parameters, intrinsicPose, placement }: ScenePrimitiveObject) {
    if (!intrinsicPose) {
        return placement && !('kind' in placement)
            ? foldPlacementIntoParameters(type, parameters, placement) : parameters;
    }
    const center = parameters.center as number[];
    const world = { ...parameters };
    world.center = framePoint(intrinsicPose, center);
    for (const row of primitive(type).params) {
        if (row.kind === 'direction') world[row.name] = frameTangent(intrinsicPose, center, parameters[row.name] as Vec3);
    }
    return world;
}

function embedPoints(scene: SceneDescription, values: Record<string, unknown>, rows: readonly AuthoredParamSpec[]) {
    const embed = AMBIENT_SPACES[scene.ambientSpace.type]?.embedPoint;
    if (embed) for (const row of rows) {
        if (row.kind === 'point') values[row.name] = embed(values[row.name] as Vec3);
    }
}

/** Bound and field share the same local frame. Map the resolved lengths before
 * embedding points so even a bound's default centre uses the ambient point type. */
function planMarchBound(scene: SceneDescription, type: string, values: ScenePrimitiveObject['parameters'], liveScale = false) {
    const bound = marchBoundFor(type, scene.ambientSpace.type);
    if (bound === 'self' || bound === 'unbounded') return bound;
    const local = 'staticValues' in bound
        ? (liveScale ? 'unbounded' : bound.staticValues(values))
        : bound.values(values);
    if (local === 'unbounded') return local;
    const target = primitive(bound.type);
    const parameters = resolvePrimitiveValues(target, local);
    if (!liveScale) embedPoints(scene, parameters, target.params);
    return { type: bound.type, parameters };
}

/** The same canonical placement decision serves material and direct shader readers.
 * A shader's extra frame is private to its unrolled program, never packed in shared data. */
function planPrimitive(scene: SceneDescription, obj: PrimitiveObject, index: number, materialId: number,
    backend: 'analytic' | 'sdf', shader: FrameDemand = {}): ScenePrimitiveObject {
    const { type, name, transform } = obj;
    const base = { index, materialId, type, name };
    const ambient = scene.ambientSpace.type;
    if (ambient !== 'euclidean') {
        const d = primitive(type);
        const limit = isValueParam(transform?.scale) ? primitiveScaleLimit(ambient, obj) : undefined;
        const { frame, scale } = planFrame(ambient, transform, index, limit);
        const local = canonicalizePrimitiveParameters(type, obj.parameters);
        // Scale intrinsic lengths before the exponential map. Live scale does both in GLSL.
        const parameters = scale === 1 ? local : derivedFold(d, local, {
            scale, rotation: IDENTITY_QUAT, translation: [0, 0, 0],
        });
        const march = backend === 'sdf' || d.intrinsicSdfOnly;
        const marchBound = march ? planMarchBound(scene, type, parameters, frame?.liveScale) : undefined;
        if (!frame?.liveScale) embedPoints(scene, parameters, d.params);
        let pose = frame;
        if (pose && !pose.live && type === 'sphere' && !shader.uv && !shader.local
            && !materialReadsUv(obj.material, scene) && !materialReadsLocal(obj.material, scene)) {
            parameters.center = framePoint(pose, parameters.center as number[]);
            pose = undefined;
        }
        return { ...base, intersect: march ? 'march' : 'closed-form',
            parameters, marchBound, ...(pose ? { intrinsicPose: pose } : {}) };
    }
    const driven = isDrivenTransform(transform);
    const retain = !driven && keepsLocalFrame(obj, scene, shader);
    if (backend === 'sdf') {
        const local = resolveSDFPlacement(type, obj.parameters, transform, index, retain);
        return { ...base, intersect: 'march', ...local, marchBound: planMarchBound(scene, type, local.parameters) };
    }
    if (driven || retain) {
        return { ...base, intersect: 'closed-form', parameters: canonicalizePrimitiveParameters(type, obj.parameters),
            placement: driven ? buildDrivenPlacement(transform!, index) : placementOf(transform) };
    }
    const { parameters, residual } = classifyPlacement(type, obj.parameters, placementOf(transform));
    const identity = isIdentityRotation(residual.rotation) && residual.scale === 1 && isIdentityTranslation(residual.translation);
    return { ...base, intersect: 'closed-form', parameters, ...(!identity ? { placement: residual } : {}) };
}

/**
 * What the scene is (ScenePlan): its materials, objects, meshes, instance batches and lights,
 * with ids assigned. Reads only the scene: no strategy, and no data layout.
 */
export function planScene(scene: SceneDescription, bag: DiagnosticBag, use = materialUseOf(scene)): ScenePlan {
    // --- Assign material IDs in AUTHORED (insertion) order — naming batch N1 (audit P1).
    // Identity is STRUCTURAL, symmetric with objects/regions: renaming a material no
    // longer renumbers ids or churns artifacts; names are provenance. JS insertion order
    // is deterministic and JSON-round-trip-stable; the one trap — integer-like keys
    // iterate first — is Validator-rejected.
    // Property resolution is SCHEMA-DRIVEN (materials-§7): exactly the model's declared
    // rows resolve, each `authored ?? row.default` shaped by glslType. The old per-field
    // hand-resolution (and its model-conditional ior default) dissolved into the rows —
    // a non-dielectric simply has no ior value; ior_of pins it structurally.
    const materials: PlannedMaterial[] = [];
    let materialIndex = 0;
    for (const [name, mat] of Object.entries(scene.materials)) {
        materials.push({
            id: materialIndex++,
            name,
            model: mat.model,
            values: resolveMaterialValues(mat.model, mat as unknown as Record<string, MaterialProperty | undefined>),
            medium: mat.medium === undefined ? null : resolveMedium(mat.medium),
        });
    }

    const boundaryMaterials = materials.filter(m => use.boundaries.has(m.name));
    const mediumMaterials = materials.filter(m => use.media.has(m.name));

    // Build name→id lookup for objects
    const materialIdMap = new Map<string, number>();
    for (const m of materials) {
        materialIdMap.set(m.name, m.id);
    }

    // --- Assign objects; RESOLVE the backend (B1 — shape, not backend) ---
    // Auto = analytic if the primitive provides it, else sdf; a per-object `backend`
    // pin overrides (research/coverage — Validator-checked against provides).
    // `index` is assigned in scene order across BOTH backends: it is the globally-unique
    // region id (§2.3), so material_of() spans both lists and regions never collide.
    // ONE list, both intersection methods (impl-plan-sdf-as-shape T5) — scene order,
    // region ids assigned as we go.
    const objects: ScenePrimitiveObject[] = [];
    const meshes: SceneMesh[] = [];
    const instanceBatches: SceneInstanceBatch[] = [];
    // THE ordinal truth (audit A5): Planner (extern declaration) and App (upload) both
    // derive mesh/batch ordinals from the SAME shared enumerators — the assignment can
    // never diverge, including for Validator-rejected batches (which still hold their
    // ordinal on both sides; they just never plan).
    const meshOrdinals = new Map(sceneMeshes(scene.objects).map((m, i) => [m, i] as const));
    const batchOrdinals = new Map(sceneInstanceBatches(scene.objects).map((b, i) => [b, i] as const));
    let objectIndex = 0;
    for (const obj of scene.objects) {
        if (isMeshObject(obj)) {
            // Mesh (impl-plan-meshes): a region in the shared id space; placement is
            // ray-into-local for BOTH constant and driven (vertices stay object-LOCAL —
            // never folded, so a slider moves the mesh with no re-upload). Data (vertices/
            // triangles) becomes extern textures the app uploads; only counts/flags plan here.
            const matId = materialIdMap.get(obj.material)!;   // validated by the Validator
            meshes.push({
                placement: planMeshPlacement(obj, scene.ambientSpace.type, objectIndex),
                ordinal: meshOrdinals.get(obj)!,
                index: objectIndex++,
                materialId: matId,
                name: obj.name,
                triCount: obj.indices.length / 3,
                smooth: obj.normals !== undefined,
                // Solid (fable-mesh-containment) — Validator-proven; the local box is the
                // containment query's baked root-box early-out.
                closed: obj.closed === true,
                ...(obj.closed === true ? { localBox: meshLocalBox(obj.positions) } : {}),
            });
            continue;
        }
        if (isInstancedObject(obj)) {
            // Instanced batch (impl-plan-instancing): one prototype, N placements, ONE region +
            // material (the prototype's). The prototype's backend picks the loop's local-intersect;
            // its transform is ignored (placements carry all world placement). Placement values +
            // prototype geometry are computed from the scene and uploaded by the app (like meshes).
            const proto = obj.prototype;
            const matId = materialIdMap.get(proto.material)!;   // validated by the Validator
            const region = objectIndex++;
            const ordinal = batchOrdinals.get(obj)!;
            // Per-instance ATTRIBUTES (fable-instance-attributes): slot order from the ONE
            // shared helper (the app's packer calls the same one — the layout cannot drift).
            // Placing the scene points the batch material's rows at them (placeScene).
            const attrRows = instanceAttributeRows(scene.materials[proto.material]?.model ?? '', obj.attributes ?? {});
            const attributeRows = attrRows.length > 0 ? attrRows : undefined;
            if (isMeshObject(proto)) {
                instanceBatches.push({
                    ordinal, index: region, materialId: matId, name: obj.name,
                    instanceCount: placementCount(obj.placements),
                    ...(attributeRows !== undefined ? { attributeRows } : {}),
                    ...(batchNeedsInterior(obj, scene) ? { hasInterior: true } : {}),
                    prototype: { backend: 'mesh', triCount: proto.indices.length / 3, smooth: proto.normals !== undefined },
                });
            } else {
                const backend = resolveBackend(proto.type, proto.backend);
                if (backend === undefined) {
                    // Unregistered type / unhonorable pin — the Validator diagnoses; keep
                    // region ids stable and skip.
                    continue;
                }
                instanceBatches.push({
                    ordinal, index: region, materialId: matId, name: obj.name,
                    instanceCount: placementCount(obj.placements),
                    ...(attributeRows !== undefined ? { attributeRows } : {}),
                    // Containment (impl-plan-instanced-containment): omitted when false so
                    // every opaque batch's plan stays byte-identical.
                    ...(batchNeedsInterior(obj, scene) ? { hasInterior: true } : {}),
                    // Prototype has NO transform → just canonicalize (no fold). record (the
                    // adapter's ONE tier truth): 'frame' = 2-texel rigid record, s scales the
                    // params in-shader; 'params' = 1-texel folded-parameters record, world-space
                    // intersect (impl-plan-placement-fold stage 3).
                    // MARCHED prototypes (impl-plan-sdf-as-shape T7) ride the same record
                    // and the same leaf item — only the intersect line differs, which is
                    // the whole point of the merge. Frame tier: the bound test and the
                    // march both run in the prototype's own frame.
                    prototype: {
                        backend: 'primitive', shapeType: proto.type,
                        record: backend === 'sdf' ? 'frame' : batchPlacementRecordOf(obj, scene),
                        parameters: canonicalizePrimitiveParameters(proto.type, proto.parameters),
                        intersect: backend === 'sdf' ? 'march' : 'closed-form',
                    },
                });
            }
            continue;
        }
        const backend = resolveBackend(obj.type, obj.backend);
        if (backend === undefined) {
            // Unregistered type or unhonorable pin — a diagnostic, never a throw (C7).
            const which = `Object ${scene.objects.indexOf(obj)}${obj.name !== undefined ? ` ('${obj.name}')` : ''}`;
            bag.error('missing-geometry',
                `${which}: primitive '${obj.type}' is not implemented yet (available: ${implementedTypes().join(', ')})`)
                .add();
            objectIndex++;   // keep region ids scene-order stable for the remaining objects
            continue;
        }
        const matId = materialIdMap.get(obj.material)!;   // validated by Validator

        objects.push(planPrimitive(scene, obj, objectIndex++, matId, backend));
    }

    // --- Lights: the registry, in light-id order (= selection-CDF order), IS the light roster
    // (lightRosterOf): authored lights, then emissive analytic objects, then emissive meshes.
    // Each light's values are made here. The data layout sizes the light table and tree from
    // the same list, so they cannot disagree.
    //
    // An authored HITTABLE light desugars to an emissive region: a synthesized material (the
    // backing model is lambert with albedo 0 — the only site that chooses it) and an object of
    // the kind's backing primitive. The material's emission is the same value the light's rows
    // were built from (authoredLightEmission), so the hit side and the sampler agree exactly
    // (any mismatch makes pt and pt-nee converge to different images). An emissive OBJECT's
    // region id is its scene index.
    const lights: SceneLight[] = lightRosterOf(scene).map((entry, id): SceneLight => {
        const d = LIGHT_KINDS[entry.kind];
        if ('authored' in entry.source) {
            const light = scene.lights[entry.source.authored];
            // Row defaults applied once by the framework (the record the Validator judged).
            const authored = applyAuthoredDefaults(d, light as unknown as Record<string, unknown>);
            embedPoints(scene, authored, d.authoredParams);
            const values = d.toValues(authored, authoredLightEmission(light.emission));
            if (d.region === undefined) return { id, kind: entry.kind, values };
            const matId = materialIndex++;
            materials.push({
                id: matId,
                name: `__light_${id}`,
                model: 'emitter',
                values: resolveMaterialValues('emitter', { emission: authoredLightEmission(light.emission) as MaterialProperty }),
                medium: null,
            });
            boundaryMaterials.push(materials[matId]);
            const regionId = objectIndex++;
            // Canonicalization (the disk's unit normal) is the same formula the kind's toValues
            // applies, so hit side and sample side stay bit-identical.
            objects.push({
                index: regionId,
                materialId: matId,
                type: d.region.primitive,
                intersect: 'closed-form',
                parameters: canonicalizePrimitiveParameters(d.region.primitive, d.region.parameters(authored)),
            });
            return { id, kind: entry.kind, regionId, values };
        }
        // An emissive object's light is built from its planned surface: the planned object's
        // folded parameters and its planned material's emission. The sampler then describes
        // exactly the surface rays hit (pt ≡ pt-nee needs them equal). The emission is constant
        // by the census predicate; its authored radiometric form remains intact.
        const regionId = entry.source.object;
        const emissionOf = (materialId: number) => materials.find((m) => m.id === materialId)!.values[EMISSION_KEY] as Vec3 | BlackbodyValue;
        if (entry.kind === 'mesh') {
            // A mesh emitter samples its triangles by area: the literal walk range here, and the
            // channel bases of its triangles, world-position bake and area CDF when the scene is
            // placed (placeScene). Its values are the radiance and the s²-folded world area.
            const mesh = meshes.find((m) => m.index === regionId)!;
            const o = scene.objects[regionId] as MeshObject;
            if ('kind' in mesh.placement) throw new Error('Mesh lights require a constant Euclidean placement');
            const area = meshWorldArea(o.positions, o.indices, mesh.placement.scale);
            return { id, kind: 'mesh', regionId, values: { radiance: emissionOf(mesh.materialId), area }, mesh: { ordinal: mesh.ordinal, triCount: mesh.triCount } };
        }
        const surface = objects.find((o) => o.index === regionId)!;
        const values = emitterParameters(surface);
        return { id, kind: entry.kind, regionId, values: d.valuesFromRegion!(values, emissionOf(surface.materialId)) };
    });

    // Selection-power context (impl-plan-directional-beam P6): pbrt's DistantLight
    // formula Φ = E·π·R² needs the scene's bounding radius — stamped on EVERY light
    // (no kind branch, the doors discipline; kinds read it or don't). Never
    // parameter-driven, so the driven-CDF recompute closures capture it untouched.
    const worldRadius = scene.ambientSpace.type === 'euclidean'
        ? sceneWorldRadius(objects.filter((o) => o.intersect === 'closed-form'), meshes) : 1;
    for (const l of lights) l.powerCtx = { worldRadius, ambient: scene.ambientSpace.type };

    // --- Ambient medium (§2.4): material_of(-1) resolves to this id; -1 = vacuum ---
    const ambientMedium = scene.ambientMedium !== undefined
        ? materialIdMap.get(scene.ambientMedium) ?? -1   // unknown name already errored in the Validator
        : -1;

    return { objects, meshes, instanceBatches, materials, boundaryMaterials, mediumMaterials,
        lights, ambientMedium, lightBatches: lightBatchesOf(scene) };
}

/**
 * The scene placed in its data layout (PlacedScene). The layout holds the optional structures in
 * `reads`, the union over the scene's renderers, and each planned record gets the data-texture
 * addresses it needs. It builds new records and leaves the scene plan as it was.
 */
export function placeScene(scene: SceneDescription, scenePlan: ScenePlan, reads: DataReads, tableFrames: FrameDemand = {}): PlacedScene {
    // The data layout: the same adapter + ledger call, with the same `reads`, that the
    // scene-data plan is packed from — so the offsets baked here are where the bytes land.
    const dataTenantsResult = dataTenantsOf(scene, reads, tableFrames);
    const { tenants: dataTenants, batchGeometrySlot, table: sceneTableTruth } = dataTenantsResult;
    const dataLayout = planDataLayout(dataTenants);

    const meshes: PlannedMesh[] = scenePlan.meshes.map((m) => ({ ...m, slot: dataLayout.meshes[m.ordinal] }));
    const instanceBatches: PlannedInstanceBatch[] = scenePlan.instanceBatches.map((b) => ({
        ...b,
        slot: dataLayout.batches[b.ordinal],
        prototype: b.prototype.backend === 'mesh'
            ? { ...b.prototype, geometrySlot: dataLayout.meshes[batchGeometrySlot[b.ordinal]!] }
            : b.prototype,
    }));

    // A batch's per-instance attribute rows: the batch material's rows are patched to
    // AttributeValue refs, so the generated fill fetches instance_k_attrs by Hit.element. The
    // Validator guaranteed the material is exclusive to this batch, so the patch cannot affect
    // anyone else.
    const materials: PlannedMaterial[] = scenePlan.materials.map((m) => ({ ...m, values: { ...m.values } }));
    for (const b of scenePlan.instanceBatches) {
        const rows = b.attributeRows ?? [];
        const mat = materials.find((m) => m.id === b.materialId)!;
        rows.forEach((r, slot) => {
            mat.values[r.source] = { attribute: { batch: b.ordinal, base: dataLayout.batches[b.ordinal].attrsBase, slot, count: rows.length, shape: r.shape } };
        });
    }

    // A ray can hit an emissive mesh even when no strategy samples its area.
    // Only the sampler needs the world-space bake and the triangle CDF.
    const lights: PlannedLight[] = scenePlan.lights.map((l) => {
        const { mesh, ...rest } = l;
        if (mesh === undefined || !reads.meshLights) return rest;
        const slot = meshes.find((m) => m.ordinal === mesh.ordinal)!.slot;
        const lslot = dataLayout.meshLights.get(mesh.ordinal)!;
        return { ...rest, mesh: { ...mesh, tbase: slot.tbase, wposBase: lslot.wposBase, cdfBase: lslot.cdfBase } };
    });

    // --- The planned scene table (fable-object-tables) — bases + counts + kind codes
    // from the adapter's ONE truth; tabled analytic objects marked for the feature's
    // residual/table split. Present when some renderer on the scene uses table dispatch;
    // 'unrolled' programs never read it.
    let objects: PlannedPrimitiveObject[] = scenePlan.objects;
    let sceneTable: PlannedSceneTable | undefined;
    if (sceneTableTruth !== null && dataLayout.sceneTable !== undefined) {
        const tabledSet = new Set(sceneTableTruth.analytic.map((a) => a.sceneIndex));
        // Boxed-SDF leaves (impl-plan-sdf-accel T2): tabled SDF objects leave the
        // global marcher for the LEAF_SDF interval march — the same residual/table
        // split, on the SDF arm.
        const sdfTabledSet = new Set(sceneTableTruth.sdf.map((s) => s.sceneIndex));
        objects = scenePlan.objects.map((o) =>
            (o.intersect === 'closed-form' && tabledSet.has(o.index)) || sdfTabledSet.has(o.index) ? { ...o, tabled: true } : o);
        sceneTable = {
            slot: dataLayout.sceneTable,
            regionMaterialsBase: dataLayout.regionMaterials?.base ?? -1,
            leafCount: sceneTableTruth.leaves.length,
            analyticCount: sceneTableTruth.analytic.length,
            solidCount: sceneTableTruth.solidCount,
            kinds: [...sceneTableTruth.kindCodes].map(([type, code]) => ({ type, code })),
            tabledMeshOrdinals: sceneTableTruth.leaves.filter((l) => l.kind === 1).map((l) => l.ref),
            sdfRecords: sceneTableTruth.sdf.map((s) => ({ region: s.sceneIndex, type: s.type, solid: s.solid })),
            sdfKinds: [...sceneTableTruth.sdfKindCodes].map(([type, code]) => ({ type, code })),
        };
    }

    // --- The light tree's baked slot. Batch instance lights (fable-light-bvh §7 stage 2) take
    // the GLOBAL light-index bases after the registry lights: each eligible batch's instances
    // in record order.
    let lightBase = lights.length;
    const instanceLights = scenePlan.lightBatches.map(({ ordinal, count }) => {
        const entry = { ordinal, base: lightBase, count };
        lightBase += count;
        return entry;
    });
    const lightTree = dataLayout.lightTree !== undefined
        ? {
            treeBase: dataLayout.lightTree.treeBase,
            tableBase: dataLayout.lightTree.tableBase,
            trailsBase: dataLayout.lightTree.trailsBase,
            strideTexels: lights.length > 0 ? lightTableLayout(lights.map((l) => l.kind)).strideTexels : 0,
            count: lightBase,
            registryCount: lights.length,
            instanceLights,
        }
        : undefined;

    return {
        objects,
        meshes,
        instanceBatches,
        data: { tenants: dataTenantsResult, layout: dataLayout },
        ...(sceneTable !== undefined ? { sceneTable } : {}),
        ...(lightTree !== undefined ? { lightTree } : {}),
        materials,
        // Rebind to the placed rows so instance attributes carry their final addresses.
        boundaryMaterials: scenePlan.boundaryMaterials.map(m => materials[m.id]),
        mediumMaterials: scenePlan.mediumMaterials.map(m => materials[m.id]),
        lights,
        ambientMedium: scenePlan.ambientMedium,
    };
}

// ============================================================================
// Program description — what the generated program does
// ============================================================================

function planProgram(features: SceneFeatures, scene: SceneDescription, strategy: RenderStrategy, scenePlan: ScenePlan, containment: ContainmentRegime, bag: DiagnosticBag): ProgramDescription {
    const { lights, materials, boundaryMaterials, mediumMaterials, objects, meshes, instanceBatches } = scenePlan;
    // Surface models = the models of the planned boundaries. The list already
    // includes the desugared area lights' synthesized emitter materials, so a new hittable
    // light kind can never leave its backing model out of the program (the lights-door
    // rule: adding a kind must not touch this site). 'none' (§3.6) and unregistered
    // models fall out of the registry filter. Registry insertion order pins the dispatch
    // order (deterministic snapshots).
    const present = new Set(boundaryMaterials.map(m => m.model));
    const brdfModels = (Object.keys(MATERIAL_MODELS) as MaterialModel[]).filter((m) => present.has(m));

    // Directional-emission gates (softbeam v0): kinds declaring the emissionCone fact
    // gate their backing material's hit-side emission by the SAME cone the sampler
    // reads (one profile truth — pt ≡ pt-nee). Registry-driven: no kind branch; the
    // backing material is found through the light's region (the desugar's own record).
    const emissionCones = lights.flatMap((l) => {
        const fact = LIGHT_KINDS[l.kind]?.emissionCone;
        if (fact === undefined || l.regionId === undefined) return [];
        const backing = objects.find((o) => o.index === l.regionId);
        return backing === undefined ? [] : [{ materialId: backing.materialId, ...fact(l.values) }];
    });

    // A samplable environment is a light for NEE purposes (T3) — an env-only scene under
    // 'nee'/'mis' gets the lighting infrastructure with an env-only lighting_sample.
    // `envKindSamplable` is the analyzer's SCENE FACT (the kind supports sampling); the
    // program DECISION (`environmentSamplable` below) also needs the NEE machinery to
    // exist at all (impl-plan-exact-linkage: under 'none' nothing can call the sampler).
    const envKindSamplable = features.environment.samplable;
    // Batch instance lights are samplable ONLY under the tree (fable-light-bvh §7):
    // under 'power' they stay path-found — an estimator-only difference (§11.2), and
    // the power CDF never meets a 100k-entry bake. batchLights true ⇒ NEE is on ⇒
    // lighting below is non-null.
    const selection = strategy.estimator.lightSelection ?? DEFAULT_LIGHT_SELECTION;
    const batchLights = samplesBatchLights(strategy, scenePlan.lightBatches);
    const hasLights = features.lighting.totalLightCount > 0 || envKindSamplable || batchLights;
    const wantsNEE = strategy.estimator.directLighting !== 'none' && hasLights;
    // Only a sampled emitter with a region or a sampled sky can also be
    // reached by a continuation ray. With delta lights alone MIS reduces
    // to NEE at both surface and volume vertices, including in mixed media.
    const samplableEmitters = lights.some(l => l.regionId !== undefined) || batchLights;
    const mis = strategy.estimator.directLighting === 'mis' && (samplableEmitters || envKindSamplable);
    const lighting: ProgramDescription['estimator']['lighting'] = wantsNEE
        ? {
              method: mis ? 'mis' : 'nee',
              selection,
              // The env selection OVERRIDE rides only when authored — absent means the value
              // the selection method derives.
              ...(strategy.estimator.envSelectWeight !== undefined
                  ? { envSelectWeight: strategy.estimator.envSelectWeight }
                  : {}),
          }
        : null;
    const envSamplable = envKindSamplable && lighting !== null;

    // Taxonomy §8 (the volumeIntegrator split): whether scattering is COMPUTED is a
    // measurement truncation (scattering 'ignored' renders scattering media absorbing-only);
    // HOW live scattering is sampled is the estimator's volumeSampling axis. 'analytic'
    // and 'delta-tracking' survive the Validator (which also enforces coherence:
    // 'analytic' × heterogeneous medium is an error, so vs matches the scene by here).
    const measurement = resolveMeasurement(scene, strategy);
    let illustration: ProgramDescription['illustration'];
    if (measurement.illustration) {
        try {
            illustration = planIllustration(measurement.illustration, scene, scenePlan);
        } catch (error) {
            bag.error('invalid-setting', `${strategy.id}: ${error instanceof Error ? error.message : error}`).add();
        }
    }
    const scattering = measurement.scattering;
    const hasMedia = !illustration && features.media.hasMedia;
    const colored = illustration && new Set(illustration.surfaceIds);
    const shader = directCoordinates(illustration);
    // Only real frame changes need a second position in Hit. In particular,
    // a floor shader in an otherwise elaborate scene can reuse the world hit.
    const separateLocal = scene.objects.some(o => {
        const batch = isInstancedObject(o);
        if (!batch && !o.transform) return false;
        const name = batch ? o.prototype.material : o.material;
        return materialReadsLocal(name, scene);
    });
    const uvMaterials = boundaryMaterials.filter(m => shader.uv
        || ((!colored || colored.has(m.id)) && materialReadsUv(m.name, scene, !!illustration)));
    const uvIds = uvMaterials.map(m => m.id);
    for (const m of [...meshes, ...instanceBatches]) {
        if (!uvIds.includes(m.materialId)) continue;
        const owner = scene.objects[m.index];
        const proto = isInstancedObject(owner) ? owner.prototype : owner;
        if (isMeshObject(proto) && !proto.uvs) {
            bag.warning('invalid-setting', `Object ${m.index} reads UVs but has no vertex UVs. The mesh will use (0,0).`).add();
        }
    }
    if ((shader.uv || shader.local) && instanceBatches.some(b => b.prototype.backend === 'primitive' && b.prototype.record === 'params')) {
        bag.error('invalid-setting', 'A shader reading hit.uv or hit.localP needs placementRecord "frame" on primitive batches to preserve instance orientation.').add();
    }
    const vs = strategy.estimator.volumeSampling ?? 'analytic';
    // This list drives every decision about scattering, including phase dispatch.
    const scatteringMedia = mediumMaterials
        .filter(m => hasMedia && m.medium !== null && mediumScatters(m.medium, scattering))
        .map(m => m.id);
    const scatteringArms = scatteringMedia.length > 0;
    const scatters = (m: PlannedMaterial) => scatteringMedia.includes(m.id);
    // Heterogeneous media (fable-heterogeneous-media.md; emission P5): some medium
    // ROUTES to a null-collision arm, so the delta/ratio occupant is included.
    // Independent of scatteringArms — an absorbing-only heterogeneous medium needs the
    // ratio pass-through arm with no phase machinery at all. Any expression coefficient
    // counts (even under scattering 'ignored' — the D1 clamp couples the fields), and
    // so does a constant-ε SCATTERING medium (the analytic channel-MIS arm has no
    // source term; its σ̄ is auto-derived at emit time).
    const heterogeneousArms = hasMedia && mediumMaterials.some((m) =>
        m.medium !== null && mediumRoutesToTracking(m.medium, scatters(m)));
    // The interior termination rule's precondition (docs/fable-subsurface.md §6): some
    // scattering medium settles absorption by WEIGHT rather than by the tracking lottery, so a
    // per-collision survival probability is genuinely owed. Same `scatters` record as the
    // routing above and as generateMediumSample's.
    //
    // ROULETTE IS PART OF THE DECISION, not a separate gate downstream. The rule is the accessor's
    // ONLY consumer, so without roulette the accessor would link with nothing calling it — the
    // seam-unused case §2.12 exists to forbid. One decision, both emissions.
    const weightedAbsorptionArms = strategy.estimator.russianRoulette != null
        && mediumMaterials.some((m) =>
            m.medium !== null && mediumWeightsAbsorption(m.medium, scatters(m)));

    // Object dispatch (hoisted so regionLookup shares the decision — one truth):
    // scene-dependent default (T6) past MARCHED_TABLE_THRESHOLD; an explicit
    // strategy always wins.
    const objectDispatch = strategy.estimator.objectDispatch
        ?? (measurement.ambient === 'euclidean' && objects.filter((o) => o.intersect === 'march').length >= MARCHED_TABLE_THRESHOLD
            ? 'table' : DEFAULT_OBJECT_DISPATCH);

    // Dispersion needs a spectral program: RGB evaluates every index at the d line.
    const dispersion = measurement.color === 'spectral' ? planDispersion(scenePlan) : { record: null, kinds: new Set<string>() };
    const hasShadowWalker = hasMedia && lighting !== null;
    const hasDeflecting = hasMedia && mediumMaterials.some(m => m.medium?.ior !== undefined);
    const uniformAmbientShadow = hasShadowWalker
        && containment === 'none'
        && !features.media.hasNullInterfaces
        && !hasDeflecting
        && scenePlan.ambientMedium >= 0
        && materials[scenePlan.ambientMedium].medium !== null;
    const fullShadowWalker = hasShadowWalker && !uniformAmbientShadow;
    // Opaque illustration rays only need the owner and the oriented normal.
    if (illustration && !illustration.glass?.maxCrossings) containment = 'none';
    const sceneRegionAt = containment === 'nested'
        || (hasMedia && containment !== 'none')
        || fullShadowWalker
        || hasDeflecting;
    return {
        ...(illustration ? { illustration } : {}),
        dispersion: dispersion.record,
        spectrumKinds: measurement.color === 'spectral' ? spectrallyEvaluatedKinds(scenePlan, scene, dispersion.kinds) : [],
        measurement,
        estimator: {
            wavelengths: resolveWavelengthSampler(COLOR_MODELS[measurement.color], strategy.estimator.wavelengths),
            lighting,
            russianRoulette: strategy.estimator.russianRoulette,
            // Reserved values ('raymarch'/'ratio-tracking') are Validator-rejected before
            // planning, so vs here is 'analytic' | 'delta-tracking'.
            volumeSampling: scatteringArms ? (vs as 'analytic' | 'delta-tracking') : 'none',
            // Placement is a decision only where a medium NEE estimate exists at all.
            mediumLightSampling: lighting !== null && scatteringArms
                ? (strategy.estimator.mediumLightSampling ?? 'vertex')
                : 'vertex',
            envSampler: {
                chart: strategy.estimator.envSampler ?? 'equirect',
                compensation: strategy.estimator.envCompensation ?? false,
            },
            // 'exponential' is reserved-not-built: the Validator rejects it before
            // planning, so no dead construction branch survives here (C6).
            // A statistic is recorded only when on (omitted otherwise, so programs without one
            // describe exactly as before).
            accumulation: {
                type: strategy.estimator.accumulation.type,
                ...(strategy.estimator.accumulation.variance === true ? { variance: true } : {}),
            },
        },
        view: {
            tonemap: strategy.view.tonemap.type === 'none'
                ? { type: 'none' }
                : { type: strategy.view.tonemap.type, exposure: strategy.view.tonemap.exposure },
        },
        // Seam decisions (impl-plan-exact-linkage): each generated dispatch/query exists
        // iff some included technique links it — the same conditions the techniques'
        // `requires` lists state, written down ONCE where the providers read them.
        intersection: {
            // Backend presence — the intersection family's link map (symmetric across all
            // three; scene_intersect combines exactly these arms). Derived from the resolved
            // plan objects, so byte-identical to the prior local length checks in the feature.
            classes: {
                primitive: objects.length > 0,
                mesh: meshes.length > 0,
                instanced: instanceBatches.length > 0,
            },
            // Traversal engines (impl-plan-mesh-bvh / impl-plan-tlas) — registry ids;
            // defaults from the registry (components/intersection), Validator-gatekept.
            meshTraversal: strategy.estimator.meshTraversal ?? DEFAULT_MESH_TRAVERSAL,
            instanceAccel: strategy.estimator.instanceAccel ?? DEFAULT_INSTANCE_ACCEL,
            // Scene-dependent default (T6): a scene with many MARCHED objects gets the
            // table, because the unrolled regime emits one march loop per object and the
            // shader compile grows superlinearly (measurements on the constant).
            objectDispatch,
            // Opaque shadows AND no-null-interface media shadows (uniform-ambient or bounded)
            // use blocker-first scene_intersect_any; only null-interface media shadows need
            // the multi-segment re-spawn walker (§6.3).
            anyQuery: illustration ? illustration.shadowTarget !== null
                : lighting !== null && (!features.media.hasMedia || !features.media.hasNullInterfaces),
            // Any leaf with a {param} transform field (fable-transforms §6) — gates
            // glsl/core/placement.glsl + the rigid-frame query tiers. (Instanced batches
            // also need placement.glsl — the feature includes it on `instanced` too.)
            drivenPlacement: scene.objects.some((o) => !isInstancedObject(o) && isDrivenTransform(o.transform)),
            containment,
            sceneRegionAt,
        },
        materials: {
            models: brdfModels,
            // Region→material lookup form (impl-plan-region-materials): 'data' rides
            // table dispatch — the ONE regime whose programs must stop scaling with
            // the object count. 'baked' keeps the folded constant arms (byte gate).
            regionLookup: objectDispatch === 'table' ? 'data' : 'baked',
            surfaceEval: lighting !== null,
            surfacePdf: mis,
            // Two-sided selection queries (fable-rough-dielectric §3): a receiver whose
            // BSDF support is the SPHERE and which runs NEE can be lit from below its
            // shading normal, so the light tree's horizon cull must disarm there. Gated
            // on NEE because without it there is no selection to shape at all.
            twoSidedShading: lighting !== null && brdfModels.some(modelTwoSidedShading),
            terminatesOnHit: brdfModels.some(modelTerminatesOnHit),
            // Directional-emission gates (softbeam v0, fable-emitter-profiles): backing
            // materials whose hit-side emission is cone-gated by the kind's emissionCone
            // fact — registry-driven, baked literals (light geometry rows are constant).
            // OMITTED when empty so programs without softbeams are byte-identical.
            ...(emissionCones.length > 0 ? { emissionCones } : {}),
            // A first-hit guide or a reachable shading function can ask for albedo.
            ...((illustration?.shaders.some(s => s.calls.includes('surface_color'))
                || measurement.aovs?.some(name => AOVS[name].requires.includes('material_albedo'))) ? { albedo: true as const } : {}),
            ...(separateLocal ? { separateLocal: true as const } : {}),
            materialsReadUv: uvIds.length > 0,
            ...(uvIds.length ? { uvMaterialIds: uvIds } : {}),
        },
        media: {
            present: hasMedia,
            scatteringArms,
            scatteringMedia,
            heterogeneousArms,
            weightedAbsorptionArms,
            // Emissive media (impl-plan-medium-emission): the MediumProperties ε field,
            // the arms' collection lines, and the walk's radiance line exist. NOT gated
            // on scattering — emission is a source term, not scattering (the 'ignored'
            // truncation does not suppress it).
            emission: hasMedia && features.media.hasEmissiveMedia,
            nullInterfaces: features.media.hasNullInterfaces,
            // GRIN (fable-variable-ior.md): any planned medium carries a refractive index.
            deflecting: hasDeflecting,
            shadowWalker: hasShadowWalker,
            uniformAmbientShadow,
            mediumEval: scatteringArms && lighting !== null,
            mediumPdf: scatteringArms && mis,
            // Distinct scattering models present → the MediumProperties field union + the
            // generated interaction_medium_* dispatch. Only meaningful when scattering is
            // live (the phase is invoked only at scatter events); [] otherwise.
            models: scatteringArms
                ? Object.keys(VOLUME_SCATTERING_MODELS).filter((k) =>
                    mediumMaterials.some(m => scatters(m) && m.medium?.model === k))
                : [],
        },
        emitters: {
            samplable: samplableEmitters,
            lightingPdf: samplableEmitters && mis,
            // Driven-lights Stage A: a ValueParam reaches PlannedLight.values ONLY via a
            // driven radiometric row (geometry stays constant in v1), so this is exactly
            // "some light's emission is a {param}".
            driven: lighting !== null && lights.some((l) => Object.values(l.values).some(isDrivenRadiometric)),   // a driven blackbody dial is driven emission
        },
        environment: illustration && illustration.reflection?.type !== 'environment' ? { type: 'none' } : resolveEnvironment(scene.environment),
        environmentSamplable: envSamplable,
        environmentPdf: envSamplable && mis,
        // Selection is live only when finite lights split mass with the env; env-only
        // programs fold the draw to certainty (changing it would be bias — plan O1).
        // Batch instance lights are finite lights under 'bvh' (the samplers' two-stage
        // draw reads the uniform whenever the env is samplable).
        environmentSelectionLive: envSamplable && (lights.length > 0 || batchLights),
    };
}

// ============================================================================
// Pipeline — derived from program description
// ============================================================================

function planPipeline(program: ProgramDescription): PlannedPipeline {
    // Every picture is an attachment of the SAME double_buffer (MRT): one swap flips them all,
    // so they can never desynchronize. One picture keeps the plain single-target form.
    const pictures = planPictures(program);
    const main = pictures[0];
    const many = pictures.length > 1;

    return {
        pictures,
        framebuffers: [
            { id: ACCUMULATION_BUFFER, type: 'double_buffer', format: many ? pictures.map(() => 'rgba32f' as const) : 'rgba32f' },
            { id: 'screen', type: 'screen' },
            // On-demand LDR export target: the display pass is re-run into this rgba8 buffer
            // ONLY when exporting a PNG — zero cost on the normal display→screen path.
            { id: 'ldr', type: 'texture', format: 'rgba8' },
        ],
        passes: [
            {
                role: 'pathtracer',
                // Each picture's previous-frame value, bound only when the mode reads history.
                inputs: Object.fromEntries(pictures
                    .filter((p) => p.previous !== null)
                    .map((p) => [p.previous!, bufferRef(pictureBuffer(p, 'previous'))])),
                // MRT outputs name every attachment explicitly, in list order.
                output: many
                    ? pictures.map((p) => {
                        const { bufferId, attachment } = pictureBuffer(p, 'current');
                        return `${bufferId}:${attachment}`;
                    })
                    : bufferRef(pictureBuffer(main, 'current')),
            },
            {
                role: 'display',
                // Every picture's newest value during the frame (the display picks one); encoding
                // tonemaps dither the 8-bit write → they bind the global blue-noise tile, while
                // 'none' (the raw probe path) does not.
                inputs: {
                    ...Object.fromEntries(pictures.map((p) => [p.display, bufferRef(pictureBuffer(p, 'current'))])),
                    ...(tonemapModel(program.view.tonemap.type).encodesToDisplay ? { 'u_blueNoise': 'extern:blue_noise' } : {}),
                },
                output: 'screen',
            },
        ],
        swaps: [{ buffers: [ACCUMULATION_BUFFER] }],
    };
}

/** Authored TRS → the canonical Similarity. The lowering itself lives beside the
 *  algebra (`similarityFromTransform`) so the authoring layer's `flattenGroups` and
 *  this fold share ONE implementation; the alias keeps the Planner's vocabulary. */
export const placementOf = similarityFromTransform;

function planMeshPlacement(obj: MeshObject, ambient: string, index: number): SceneMesh['placement'] {
    if (ambient === 'euclidean') {
        return isDrivenTransform(obj.transform) ? buildDrivenPlacement(obj.transform!, index) : placementOf(obj.transform);
    }
    const extent = meshExtent(obj.positions);
    const { frame, scale } = planFrame(ambient, obj.transform, index, meshScaleLimit(ambient, extent), extent);
    return { kind: 'chart', frame, scale, radius: extent * scale };
}

// ============================================================================
// Driven placement (fable-transforms §6/§6.1)
// ============================================================================
// A leaf with any {param} transform field takes the uniform tier: two vec4 uniforms
// per object carrying the INVERSE similarity in rigid form — q_inv and (t_rigid=−Rᵀt, s)
// — recomputed host-side in fp64 from the parameter map on every change. Constants
// mix freely with params; they are baked into the closures. Guard rails (§6.1 pin 4):
// the Validator cannot see runtime values, so the closure renormalizes rotations,
// clamps scale away from zero, and warns ONCE instead of uploading a singular payload.

/** Reader of one TRS field from the live parameter map (constants baked in). */
type FieldReader<T> = (params: Record<string, unknown>) => T;

function placementReaders(transform: Transform, index: number, curved?: { limit?: ScaleLimit }) {
    const paths: string[] = [];
    const parameters: Record<string, ParameterMetadata> = {};
    let warned = false;
    const warnOnce = (msg: string) => {
        if (!warned) { warned = true; console.warn(`driven placement (object ${index}): ${msg}`); }
    };
    const label = (path: string) => path.split('.').pop() ?? path;

    // -- position --
    let readPosition: FieldReader<Vec3Tuple>;
    const pos = transform.position;
    if (isValueParam(pos)) {
        const def = (pos.default ?? [0, 0, 0]) as Vec3Tuple;
        paths.push(pos.param);
        parameters[pos.param] = { type: 'vec3', default: def, name: label(pos.param), group: 'Placement', triggersReset: true };
        readPosition = (p) => {
            const v = p[pos.param] as number[] | undefined;
            return Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? (v as Vec3Tuple) : def;
        };
    } else {
        const c = (pos ?? [0, 0, 0]) as Vec3Tuple;
        readPosition = () => c;
    }

    // -- rotation: quaternion (const | param) or axis-angle (angle const | param) --
    let readRotation: FieldReader<Quat>;
    const rot = transform.rotation;
    const safeQuat = (q: number[] | undefined, fallback: Quat): Quat => {
        const problem = quaternionProblem(q);   // the similarity rule the Validator applies to defaults
        if (problem === 'not-four-finite-numbers') return fallback;
        if (problem === 'degenerate') { warnOnce('degenerate quaternion — using identity'); return IDENTITY_QUAT; }
        return quatNormalize(q as Quat);
    };
    if (rot === undefined) {
        readRotation = () => IDENTITY_QUAT;
    } else if (isValueParam(rot)) {
        const def = safeQuat(rot.default as number[] | undefined, IDENTITY_QUAT);
        paths.push(rot.param);
        parameters[rot.param] = { type: 'vec4', default: def, name: label(rot.param), group: 'Placement', triggersReset: true };
        readRotation = (p) => safeQuat(p[rot.param] as number[] | undefined, def);
    } else if (Array.isArray(rot)) {
        const c = quatNormalize(rot);
        readRotation = () => c;
    } else {
        // axis-angle; the axis is constant (Validator-checked non-zero), the angle may drive.
        const axis = rot.axis as Vec3Tuple;
        const angle = rot.angle;
        if (isValueParam(angle)) {
            const def = typeof angle.default === 'number' && Number.isFinite(angle.default) ? angle.default : 0;
            paths.push(angle.param);
            parameters[angle.param] = {
                type: 'float', default: def, name: label(angle.param), group: 'Placement', triggersReset: true,
                ...(angle.min !== undefined && angle.max !== undefined ? { range: [angle.min, angle.max] as [number, number] } : {}),
            };
            readRotation = (p) => {
                const a = p[angle.param];
                return quatFromAxisAngle(axis, typeof a === 'number' && Number.isFinite(a) ? a : def);
            };
        } else {
            const c = quatFromAxisAngle(axis, angle);
            readRotation = () => c;
        }
    }

    // -- scale (strictly positive; runtime floor per §6.1 pin 4) --
    let readScale: FieldReader<number>;
    const scl = transform.scale;
    if (isValueParam(scl)) {
        const floor = scl.min !== undefined && scl.min > 0 ? scl.min : 1e-6;
        const def = typeof scl.default === 'number' && scl.default > 0 ? scl.default : 1;
        // Stay inside the open domain after float32 rounding. A user range
        // can tighten this ceiling, and a valid starting value always fits.
        const ceiling = curved ? Math.min(scl.max ?? Infinity,
            Math.max(def, (curved.limit?.below ?? Infinity) * (1 - 1e-6))) : Infinity;
        paths.push(scl.param);
        parameters[scl.param] = {
            type: 'float', default: def, name: label(scl.param), group: 'Placement', triggersReset: true,
            ...(scl.min !== undefined && scl.max !== undefined ? { range: [scl.min, Math.min(scl.max, ceiling)] as [number, number] } : {}),
        };
        readScale = (p) => {
            const s = p[scl.param];
            if (typeof s !== 'number' || !Number.isFinite(s) || s < floor) {
                if (typeof s === 'number') warnOnce(`scale ${s} clamped to ${floor} (must stay > 0)`);
                return typeof s === 'number' && Number.isFinite(s) ? floor : def;
            }
            if (s > ceiling) {
                warnOnce(`scale ${s} clamped to ${ceiling}`);
                return ceiling;
            }
            return s;
        };
    } else {
        const c = (scl ?? 1) as number;
        readScale = () => c;
    }

    return { readPosition, readRotation, readScale, paths, parameters };
}

function planFrame(ambient: string, transform: Transform | undefined, index: number, limit: ScaleLimit, extent: number): { frame: PlannedFrame; scale: number };
function planFrame(ambient: string, transform: Transform | undefined, index: number, limit?: ScaleLimit): { frame?: PlannedFrame; scale: number };
function planFrame(ambient: string, transform: Transform | undefined, index: number, limit?: ScaleLimit, extent?: number) {
    const space = AMBIENT_SPACES[ambient];
    const localSize = (s: number) => extent === undefined ? s : meshChartScale(ambient, extent, s);
    if (!transform || !isDrivenTransform(transform)) {
        const { translation, rotation, scale } = placementOf(transform);
        const placed = extent !== undefined || !isIdentityTranslation(translation) || !isIdentityRotation(rotation);
        return { frame: placed ? intrinsicFrame(space, translation, rotation) : undefined, scale: localSize(scale) };
    }

    const readers = placementReaders(transform, index, { limit });
    const { readPosition, readRotation } = readers;
    const readScale = (p: Record<string, unknown>) => localSize(readers.readScale(p));
    const liveScale = isValueParam(transform.scale);
    const spherical = ambient === 'spherical';
    const evaluate = (p: Record<string, unknown>) => intrinsicFrame(space, readPosition(p), readRotation(p));
    // H³ has a free fourth component. S³ needs the entire signed anchor,
    // so only for live size use the positive length of the basis quaternion.
    const basis = (p: Record<string, unknown>) => {
        const q = quatFromAxes(evaluate(p).axes);
        return spherical && liveScale ? q.map(x => x * readScale(p)) : q;
    };
    const anchor = (p: Record<string, unknown>) => {
        const origin = evaluate(p).origin;
        return spherical ? origin : [...origin, liveScale ? readScale(p) : 1];
    };
    const live = uniformPair(index, readers, basis, anchor);
    return { frame: { ...evaluate({}), live, liveScale }, scale: liveScale ? 1 : readScale({}) };
}

export function buildDrivenPlacement(transform: Transform, index: number): DrivenPlacement {
    const readers = placementReaders(transform, index);
    const { readPosition, readRotation, readScale } = readers;
    // The §6.1 rigid-form inverse, computed fp64 host-side (rigidInverse = the ONE ABI truth,
    // shared with instancing's constant-placement lowering).
    const evalQ = (p: Record<string, unknown>): number[] => rigidInverse({ rotation: readRotation(p), translation: readPosition(p), scale: readScale(p) }).q;
    const evalTS = (p: Record<string, unknown>): number[] => rigidInverse({ rotation: readRotation(p), translation: readPosition(p), scale: readScale(p) }).ts;

    return uniformPair(index, readers, evalQ, evalTS);
}

function uniformPair(index: number, { paths, parameters }: ReturnType<typeof placementReaders>,
    evalQ: FieldReader<number[]>, evalTS: FieldReader<number[]>): DrivenPlacement {
    const uniformQ = `u_object${index}PlacementQ`;
    const uniformTS = `u_object${index}PlacementTS`;
    return {
        kind: 'driven',
        uniformQ,
        uniformTS,
        uniforms: [
            { name: uniformQ, type: 'vec4', parameterPath: paths[0], parameterPaths: paths, default: evalQ({}), compute: evalQ },
            { name: uniformTS, type: 'vec4', parameterPath: paths[0], parameterPaths: paths, default: evalTS({}), compute: evalTS },
        ],
        parameters,
    };
}

// A retained frame must preserve the author's origin, including any
// center offset within it. Scale the recipe once, leaving a rigid pose.
export function resolveSDFPlacement(
    type: string,
    rawParameters: Record<string, number | number[]>,
    transform: Transform | undefined,
    index: number,
    retainFrame = false,
): { parameters: Record<string, number | number[]>; placement: PlannedPlacement } {
    // Driven (§6): parameters stay LOCAL — the rigid-frame query scales them in-shader,
    // so there is no fold (the wrapper handles ALL placement, live). Canonicalization
    // applies exactly ONCE on every path (plane: unit normal + scaled offset — the SDF
    // expression is a true distance bound only then); classifyPlacement canonicalizes
    // internally, so the fold path hands it RAW values.
    if (isDrivenTransform(transform)) {
        return { parameters: canonicalizePrimitiveParameters(type, rawParameters), placement: buildDrivenPlacement(transform!, index) };
    }

    const placement = placementOf(transform);
    if (retainFrame) {
        const parameters = canonicalizePrimitiveParameters(type, rawParameters);
        return {
            parameters: placement.scale === 1 ? parameters : derivedFold(primitive(type), parameters,
                { scale: placement.scale, rotation: IDENTITY_QUAT, translation: [0, 0, 0] }),
            placement: { ...placement, scale: 1 },
        };
    }

    const classified = classifyPlacement(type, rawParameters, placement);
    return { parameters: classified.parameters, placement: classified.residual };
}

/** Schema-driven property resolution (materials-§7): exactly the model's declared rows,
 *  `authored ?? row.default`, shaped by glslType (Spectrum broadcasts the scalar default
 *  and accepts scalar-with-broadcast authored values; float rejects vectors). 'none' and
 *  unregistered models resolve to no values — they declare nothing. */
export function resolveMaterialValues(
    model: MaterialModel,
    authored: Record<string, MaterialProperty | undefined>,
): Record<string, ResolvedProperty> {
    const values: Record<string, ResolvedProperty> = {};
    if (model === 'none') return values;
    for (const row of MATERIAL_MODELS[model]?.properties ?? []) {
        const v = authored[row.source];
        values[row.source] = row.role === 'index' && namedKindOf(v) !== undefined ? v as SpectralIndex : row.glslType === 'Spectrum'
            ? resolveColorProperty(v, [row.default, row.default, row.default])
            : resolveScalarProperty(v, row.default);
    }
    return values;
}

/** Medium resolution (§3.5): sigma_a/sigma_s/model are the fixed RTE core; phase params
 *  are the medium's OWN model's schema rows (union fields of other present models fall
 *  back to their row defaults at emit time). */
function resolveMedium(med: MediumDescription): PlannedMedium {
    const model = med.model ?? 'hg';
    const values: PlannedMedium['values'] = {};
    for (const row of VOLUME_SCATTERING_MODELS[model]?.properties ?? []) {
        values[row.source] = resolveScalarProperty(
            (med as unknown as Record<string, MaterialProperty | undefined>)[row.source], row.default);
    }
    // Media take plain values only; the Validator rejects a named spectrum kind here, so the
    // narrowing below is honest.
    const noBB = (v: ReturnType<typeof resolveColorProperty>): Vec3 | GlslExpression | ValueParam<Vec3> => {
        if (namedKindOf(v)) throw new Error(`a ${namedKindOf(v)!.label} value reached a medium property (the Validator should have rejected it)`);
        return v as Vec3 | GlslExpression | ValueParam<Vec3>;
    };
    return {
        sigma_a: noBB(resolveColorProperty(med.sigma_a, [0.0, 0.0, 0.0])),
        sigma_s: noBB(resolveColorProperty(med.sigma_s, [0.0, 0.0, 0.0])),
        model,
        // Heterogeneous D1: carried only when authored (the Validator enforces the
        // expression↔majorant pairing and warns on inert declarations).
        ...(med.majorant !== undefined ? { majorant: med.majorant } : {}),
        emission: noBB(resolveColorProperty(med.emission, [0.0, 0.0, 0.0])),
        values,
        // GRIN (fable-variable-ior.md): present ⇒ deflecting. Default n = 1 (vacuum) is the
        // continuous-boundary convention; a scalar constant/{param}/formula over p.
        ...(med.ior !== undefined ? { ior: resolveScalarProperty(med.ior, 1.0) } : {}),
    };
}

/** Bounding-sphere radius (about the world origin) of the scene's boundable geometry —
 *  the pbrt worldRadius for `power(values, ctx)` (impl-plan-directional-beam P6).
 *  VARIANCE-ONLY by contract (selection weights; cdf_rescale keeps them unbiased), so
 *  coarse by license: folded analytic objects through the bounds fact (unbounded
 *  primitives — plane — and local-frame/driven objects skipped), closed meshes as
 *  placed spheres around their local boxes; SDF objects and instance batches skipped.
 *  Nothing boundable → 10, the constant the directional descriptor's ctx-fallback twins. */
function sceneWorldRadius(analytic: ScenePrimitiveObject[], meshes: SceneMesh[]): number {
    let r = 0;
    let any = false;
    for (const o of analytic) {
        if (o.placement !== undefined) continue;   // local-frame parameters are not world boxes
        const b = primitiveBounds(o.type, o.parameters) ?? undefined;
        if (b === undefined) continue;
        // Max corner norm of the world AABB: per-axis worst magnitude, combined.
        r = Math.max(r, Math.hypot(
            Math.max(Math.abs(b.min[0]), Math.abs(b.max[0])),
            Math.max(Math.abs(b.min[1]), Math.abs(b.max[1])),
            Math.max(Math.abs(b.min[2]), Math.abs(b.max[2])),
        ));
        any = true;
    }
    for (const m of meshes) {
        if (m.localBox === undefined || 'kind' in m.placement) continue;
        const g = m.placement;
        const half = Math.hypot(
            (m.localBox.max[0] - m.localBox.min[0]) / 2,
            (m.localBox.max[1] - m.localBox.min[1]) / 2,
            (m.localBox.max[2] - m.localBox.min[2]) / 2,
        );
        const center = Math.hypot(
            (m.localBox.max[0] + m.localBox.min[0]) / 2,
            (m.localBox.max[1] + m.localBox.min[1]) / 2,
            (m.localBox.max[2] + m.localBox.min[2]) / 2,
        );
        // Rotation-free sphere bound: |t| + s·(local radius about the local origin).
        r = Math.max(r, Math.hypot(g.translation[0], g.translation[1], g.translation[2]) + g.scale * (half + center));
        any = true;
    }
    return any ? Math.max(r, 1e-3) : 10;
}

/** The named kinds a spectral program evaluates at wavelengths, in registry order: a named
 *  kind in any radiometric setting (a material row, a light row, the constant sky's
 *  emission), and the dispersive index kinds. */
function spectrallyEvaluatedKinds(scenePlan: ScenePlan, scene: SceneDescription, dispersive: Set<string>): string[] {
    const used = new Set(dispersive);
    const values = [
        ...scenePlan.boundaryMaterials.flatMap(m => (MATERIAL_MODELS[m.model]?.properties ?? [])
            .filter(row => isRadiometric(row.role)).map(row => m.values[row.source])),
        ...scenePlan.lights.flatMap(l => LIGHT_KINDS[l.kind].params
            .filter(row => isRadiometric(row.role)).map(row => l.values[row.name])),
        ...(scene.environment?.type === 'constant' ? [scene.environment.color] : []),
    ];
    for (const v of values) {
        const kind = namedKindOf(v);
        if (kind !== undefined) used.add(kind.id);
    }
    return SPECTRUM_KINDS.filter(k => used.has(k.id)).map(k => k.id);
}

/** Dispersive index materials and the real interiors they fill; only real interiors supply a
 *  region index, thin meshes and batches remain vacuum. Also returns the index kinds used. */
function planDispersion(scene: ScenePlan): { record: ProgramDescription['dispersion']; kinds: Set<string> } {
    const indexMaterials = scene.boundaryMaterials.filter(m => modelIndexRow(m.model) !== undefined).map(m => m.id);
    const kinds = new Set<string>();
    const dispersiveMaterials = new Set(scene.boundaryMaterials.filter(m => {
        const row = modelIndexRow(m.model);
        const value = row !== undefined ? m.values[row.source] : undefined;
        const kind = namedKindOf(value);
        if (m.medium?.ior !== undefined || kind === undefined || !kind.dispersive(value)) return false;
        kinds.add(kind.id);
        return true;
    }).map(m => m.id));
    const regions = [...scene.objects, ...scene.meshes.filter(m => m.closed),
        ...scene.instanceBatches.filter(b => b.hasInterior === true)]
        .filter(o => dispersiveMaterials.has(o.materialId)).map(o => o.index);
    return { record: dispersiveMaterials.size > 0 ? { indexMaterials, regions } : null, kinds };
}
