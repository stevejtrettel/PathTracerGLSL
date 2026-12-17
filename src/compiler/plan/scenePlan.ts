// compiler/plan/scenePlan.ts
// Scene-level planning (`planScene`) and shared data-layout placement (`placeScene`),
// plus schema-driven material and medium value resolution.

import { namedKindOf } from '../../components/color/spectra/index.js';
import type {
    SceneDescription,
    MaterialModel,
    MediumDescription,
    MeshObject,
    Vec3,
    MaterialProperty,
    BlackbodyValue,
    GlslExpression,
    ValueParam,
    DataReads,
    SpectralIndex,
} from '../types.js';
import { isMeshObject, isInstancedObject } from '../types.js';
import { materialUseOf } from '../analyze/Analyzer.js';
import { resolveColorProperty, resolveScalarProperty } from './values.js';
import { MATERIAL_MODELS, EMISSION_KEY } from '../../components/materials/index.js';
import { LIGHT_KINDS, applyAuthoredDefaults } from '../../components/lights/index.js';
import { lightTableLayout } from '../../components/lights/table.js';
import { meshWorldArea } from '../../components/lights/mesh/mesh.js';
import { VOLUME_SCATTERING_MODELS } from '../../components/volume_scattering/index.js';
import { PRIMITIVES, canonicalizePrimitiveParameters, resolveBackend } from '../../components/geometry/index.js';
import type { DiagnosticBag } from '../../errors/core/DiagnosticBag.js';
import type {
    PlacedScene,
    ScenePlan,
    ScenePrimitiveObject,
    SceneMesh,
    SceneInstanceBatch,
    SceneLight,
    PlannedPrimitiveObject,
    PlannedMesh,
    PlannedInstanceBatch,
    PlannedMaterial,
    PlannedMedium,
    PlannedLight,
    PlannedSceneTable,
    ResolvedProperty,
} from './types.js';
import { sceneMeshes } from '../../components/intersection/mesh/mesh.js';
import { meshLocalBox } from '../../components/intersection/mesh/topology.js';
import {
    type FrameDemand,
    dataTenantsOf,
    lightRosterOf,
    authoredLightEmission,
    batchNeedsInterior,
    batchPlacementRecordOf,
    lightBatchesOf,
} from './dataTenants.js';
import { planDataLayout } from '../../components/data/ledger.js';
import { sceneInstanceBatches, instanceAttributeRows, placementCount } from '../../components/intersection/instancing/instancing.js';
import {
    planPrimitive,
    planMeshPlacement,
    emitterParameters,
    embedPoints,
    sceneWorldRadius,
} from './placement.js';

const implementedTypes = () => Object.keys(PRIMITIVES);

/**
 * What the scene is (ScenePlan): its materials, objects, meshes, instance batches and lights,
 * with ids assigned. Reads only the scene: no strategy, and no data layout.
 */
export function planScene(scene: SceneDescription, bag: DiagnosticBag, use = materialUseOf(scene)): ScenePlan {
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

    const materialIdMap = new Map<string, number>();
    for (const m of materials) {
        materialIdMap.set(m.name, m.id);
    }

    const objects: ScenePrimitiveObject[] = [];
    const meshes: SceneMesh[] = [];
    const instanceBatches: SceneInstanceBatch[] = [];
    const meshOrdinals = new Map(sceneMeshes(scene.objects).map((m, i) => [m, i] as const));
    const batchOrdinals = new Map(sceneInstanceBatches(scene.objects).map((b, i) => [b, i] as const));
    let objectIndex = 0;
    for (const obj of scene.objects) {
        if (isMeshObject(obj)) {
            const matId = materialIdMap.get(obj.material)!;
            meshes.push({
                placement: planMeshPlacement(obj, scene.ambientSpace.type, objectIndex),
                ordinal: meshOrdinals.get(obj)!,
                index: objectIndex++,
                materialId: matId,
                name: obj.name,
                triCount: obj.indices.length / 3,
                smooth: obj.normals !== undefined,
                closed: obj.closed === true,
                ...(obj.closed === true ? { localBox: meshLocalBox(obj.positions) } : {}),
            });
            continue;
        }
        if (isInstancedObject(obj)) {
            const proto = obj.prototype;
            const matId = materialIdMap.get(proto.material)!;
            const region = objectIndex++;
            const ordinal = batchOrdinals.get(obj)!;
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
                if (backend === undefined) continue;
                instanceBatches.push({
                    ordinal, index: region, materialId: matId, name: obj.name,
                    instanceCount: placementCount(obj.placements),
                    ...(attributeRows !== undefined ? { attributeRows } : {}),
                    ...(batchNeedsInterior(obj, scene) ? { hasInterior: true } : {}),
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
            const which = `Object ${scene.objects.indexOf(obj)}${obj.name !== undefined ? ` ('${obj.name}')` : ''}`;
            bag.error('missing-geometry',
                `${which}: primitive '${obj.type}' is not implemented yet (available: ${implementedTypes().join(', ')})`)
                .add();
            objectIndex++;
            continue;
        }
        const matId = materialIdMap.get(obj.material)!;
        objects.push(planPrimitive(scene, obj, objectIndex++, matId, backend));
    }

    const lights: SceneLight[] = lightRosterOf(scene).map((entry, id): SceneLight => {
        const d = LIGHT_KINDS[entry.kind];
        if ('authored' in entry.source) {
            const light = scene.lights[entry.source.authored];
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
            objects.push({
                index: regionId,
                materialId: matId,
                type: d.region.primitive,
                intersect: 'closed-form',
                parameters: canonicalizePrimitiveParameters(d.region.primitive, d.region.parameters(authored)),
            });
            return { id, kind: entry.kind, regionId, values };
        }
        const regionId = entry.source.object;
        const emissionOf = (materialId: number) => materials.find((m) => m.id === materialId)!.values[EMISSION_KEY] as Vec3 | BlackbodyValue;
        if (entry.kind === 'mesh') {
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

    const worldRadius = scene.ambientSpace.type === 'euclidean'
        ? sceneWorldRadius(objects.filter((o) => o.intersect === 'closed-form'), meshes) : 1;
    for (const l of lights) l.powerCtx = { worldRadius, ambient: scene.ambientSpace.type };

    const ambientMedium = scene.ambientMedium !== undefined
        ? materialIdMap.get(scene.ambientMedium) ?? -1
        : -1;

    return {
        objects, meshes, instanceBatches, materials, boundaryMaterials, mediumMaterials,
        lights, ambientMedium, lightBatches: lightBatchesOf(scene),
    };
}

/**
 * The scene placed in its data layout (PlacedScene). The layout holds the optional structures in
 * `reads`, the union over the scene's renderers, and each planned record gets the data-texture
 * addresses it needs. It builds new records and leaves the scene plan as it was.
 */
export function placeScene(scene: SceneDescription, scenePlan: ScenePlan, reads: DataReads, tableFrames: FrameDemand = {}): PlacedScene {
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

    const materials: PlannedMaterial[] = scenePlan.materials.map((m) => ({ ...m, values: { ...m.values } }));
    for (const b of scenePlan.instanceBatches) {
        const rows = b.attributeRows ?? [];
        const mat = materials.find((m) => m.id === b.materialId)!;
        rows.forEach((r, slot) => {
            mat.values[r.source] = { attribute: { batch: b.ordinal, base: dataLayout.batches[b.ordinal].attrsBase, slot, count: rows.length, shape: r.shape } };
        });
    }

    const lights: PlannedLight[] = scenePlan.lights.map((l) => {
        const { mesh, ...rest } = l;
        if (mesh === undefined || !reads.meshLights) return rest;
        const slot = meshes.find((m) => m.ordinal === mesh.ordinal)!.slot;
        const lslot = dataLayout.meshLights.get(mesh.ordinal)!;
        return { ...rest, mesh: { ...mesh, tbase: slot.tbase, wposBase: lslot.wposBase, cdfBase: lslot.cdfBase } };
    });

    let objects: PlannedPrimitiveObject[] = scenePlan.objects;
    let sceneTable: PlannedSceneTable | undefined;
    if (sceneTableTruth !== null && dataLayout.sceneTable !== undefined) {
        const tabledSet = new Set(sceneTableTruth.analytic.map((a) => a.sceneIndex));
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
        boundaryMaterials: scenePlan.boundaryMaterials.map(m => materials[m.id]),
        mediumMaterials: scenePlan.mediumMaterials.map(m => materials[m.id]),
        lights,
        ambientMedium: scenePlan.ambientMedium,
    };
}

/** Schema-driven property resolution: exactly the model's declared rows, `authored ?? row.default`. */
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

function resolveMedium(med: MediumDescription): PlannedMedium {
    const model = med.model ?? 'hg';
    const values: PlannedMedium['values'] = {};
    for (const row of VOLUME_SCATTERING_MODELS[model]?.properties ?? []) {
        values[row.source] = resolveScalarProperty(
            (med as unknown as Record<string, MaterialProperty | undefined>)[row.source], row.default);
    }
    const noBB = (v: ReturnType<typeof resolveColorProperty>): Vec3 | GlslExpression | ValueParam<Vec3> => {
        if (namedKindOf(v)) throw new Error(`a ${namedKindOf(v)!.label} value reached a medium property (the Validator should have rejected it)`);
        return v as Vec3 | GlslExpression | ValueParam<Vec3>;
    };
    return {
        sigma_a: noBB(resolveColorProperty(med.sigma_a, [0.0, 0.0, 0.0])),
        sigma_s: noBB(resolveColorProperty(med.sigma_s, [0.0, 0.0, 0.0])),
        model,
        ...(med.majorant !== undefined ? { majorant: med.majorant } : {}),
        emission: noBB(resolveColorProperty(med.emission, [0.0, 0.0, 0.0])),
        values,
        ...(med.ior !== undefined ? { ior: resolveScalarProperty(med.ior, 1.0) } : {}),
    };
}
