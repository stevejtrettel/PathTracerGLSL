// compiler/plan/containment.ts
// Containment regime analysis — ONE truth shared by Planner and Intersection codegen.
//
// Only objects with a 3D interior whose material actually uses that interior
// (transmissive BSDF or interior medium) claim a region in `scene_region_at`.
// From their world bounds, each scene falls into one of three regimes:
//   'none'     — zero volume-claiming objects; scene_intersect needs no probe.
//   'disjoint' — every volume interior is provably pairwise disjoint (with safety pad),
//                and any bounded medium is disjoint from all other scene surfaces;
//                surface hits classify region_from/to purely from face orientation.
//   'nested'   — overlapping, driven, or instanced volumes; scene_intersect probes
//                scene_region_at over volume-claiming regions only.

import type { AABB } from '../../components/accel/bvh/bvh.js';
import { primitive, primitiveBounds } from '../../components/geometry/index.js';
import { similarityApplyPoint, similarityInverse, type Similarity, type Vec3Tuple } from '../../components/geometry/similarity.js';
import { modelTransmission } from '../../components/materials/index.js';
import type { SceneDescription } from '../types.js';
import {
    isDrivenPlacement,
    type PlannedMaterial,
    type PlannedPlacement,
    type SceneInstanceBatch,
    type SceneMesh,
    type ScenePrimitiveObject,
} from './types.js';

export type ContainmentRegime = 'none' | 'disjoint' | 'nested';

/** Safety pad (> EPS_INTERFACE = 1e-3) so tangent or kissing volumes stay conservatively nested. */
const DISJOINT_PAD = 2e-3;

/** True iff a material actually uses an interior region (refraction index or interior medium). */
export function materialClaimsVolume(mat: PlannedMaterial): boolean {
    return modelTransmission(mat.model) || mat.medium !== null;
}

/** Region ids that claim a 3D interior in this scene (the ONE truth for Planner and Generator). */
export function volumeRegionIdsOf(
    objects: ReadonlyArray<Pick<ScenePrimitiveObject, 'index' | 'type' | 'materialId'>>,
    meshes: ReadonlyArray<Pick<SceneMesh, 'index' | 'closed' | 'materialId'>>,
    batches: ReadonlyArray<Pick<SceneInstanceBatch, 'index' | 'hasInterior'>>,
    materials: ReadonlyArray<PlannedMaterial>,
): Set<number> {
    const byId = new Map(materials.map((m) => [m.id, m]));
    const ids = new Set<number>();
    for (const o of objects) {
        if (primitive(o.type).thin === true) continue;
        const m = byId.get(o.materialId);
        if (m !== undefined && materialClaimsVolume(m)) ids.add(o.index);
    }
    for (const m of meshes) {
        if (!m.closed) continue;
        const mat = byId.get(m.materialId);
        if (mat !== undefined && materialClaimsVolume(mat)) ids.add(m.index);
    }
    for (const b of batches) {
        if (b.hasInterior === true) ids.add(b.index);
    }
    return ids;
}

function transformAABB(box: AABB, g: Similarity): AABB {
    const min: Vec3Tuple = [Infinity, Infinity, Infinity];
    const max: Vec3Tuple = [-Infinity, -Infinity, -Infinity];
    for (let cx = 0; cx < 2; cx++) {
        for (let cy = 0; cy < 2; cy++) {
            for (let cz = 0; cz < 2; cz++) {
                const p = similarityApplyPoint(g, [
                    cx === 0 ? box.min[0] : box.max[0],
                    cy === 0 ? box.min[1] : box.max[1],
                    cz === 0 ? box.min[2] : box.max[2],
                ]);
                for (let k = 0; k < 3; k++) {
                    if (p[k] < min[k]) min[k] = p[k];
                    if (p[k] > max[k]) max[k] = p[k];
                }
            }
        }
    }
    return { min, max };
}

function primitiveWorldBox(obj: Pick<ScenePrimitiveObject, 'type' | 'parameters' | 'placement'>): AABB | null {
    if (obj.placement !== undefined && isDrivenPlacement(obj.placement)) return null;
    const local = primitiveBounds(obj.type, obj.parameters);
    if (local === null) return null;
    return obj.placement !== undefined ? transformAABB(local, obj.placement) : local;
}

function meshWorldBox(mesh: Pick<SceneMesh, 'localBox' | 'placement'>): AABB | null {
    if (mesh.localBox === undefined) return null;
    if (isDrivenPlacement(mesh.placement)) return null;
    return transformAABB(mesh.localBox, mesh.placement);
}

function boxesOverlap(a: AABB, b: AABB, pad = DISJOINT_PAD): boolean {
    return a.min[0] <= b.max[0] + pad && a.max[0] + pad >= b.min[0]
        && a.min[1] <= b.max[1] + pad && a.max[1] + pad >= b.min[1]
        && a.min[2] <= b.max[2] + pad && a.max[2] + pad >= b.min[2];
}

/** Signed distance interval [dMin, dMax] of a world AABB against plane dot(p, n) + offset = 0. */
function boxPlaneInterval(box: AABB, normal: Vec3Tuple, offset: number): [number, number] {
    let dMin = offset;
    let dMax = offset;
    for (let k = 0; k < 3; k++) {
        const nk = normal[k];
        dMin += nk >= 0 ? nk * box.min[k] : nk * box.max[k];
        dMax += nk >= 0 ? nk * box.max[k] : nk * box.min[k];
    }
    return [dMin, dMax];
}

function planeParamsOf(obj: Pick<ScenePrimitiveObject, 'type' | 'parameters' | 'placement'>): { normal: Vec3Tuple; offset: number } | null {
    if (obj.type !== 'plane' && obj.type !== 'halfspace') return null;
    if (obj.placement !== undefined && isDrivenPlacement(obj.placement)) return null;
    // plane/halfspace are similarityClosed, so constant placements are folded into parameters.
    if (obj.placement !== undefined) return null;
    return {
        normal: obj.parameters.normal as Vec3Tuple,
        offset: (obj.parameters.offset as number | undefined) ?? 0,
    };
}

interface VolumeEntry {
    index: number;
    hasMedium: boolean;
    isDriven: boolean;
    box: AABB | null;
    sphere?: { center: Vec3Tuple; radius: number };
}

function placementIsDriven(p: PlannedPlacement | undefined): boolean {
    return p !== undefined && isDrivenPlacement(p);
}

function volumesOverlap(a: VolumeEntry, b: VolumeEntry): boolean {
    if (a.sphere && b.sphere) {
        const dx = a.sphere.center[0] - b.sphere.center[0];
        const dy = a.sphere.center[1] - b.sphere.center[1];
        const dz = a.sphere.center[2] - b.sphere.center[2];
        const minDist = a.sphere.radius + b.sphere.radius + DISJOINT_PAD;
        return dx * dx + dy * dy + dz * dz <= minDist * minDist;
    }
    if (a.box === null || b.box === null) return true;
    return boxesOverlap(a.box, b.box);
}

/** True when a sphere volume `(center, radius)` is strictly disjoint from a primitive object `o`.
 *  Uses conservative 1-Lipschitz SDF evaluation when `o` has a verified TS field (e.g. marbles in a dish). */
function sphereDisjointFromPrimitive(sphere: { center: Vec3Tuple; radius: number }, o: ScenePrimitiveObject): boolean {
    const obox = primitiveWorldBox(o);
    if (obox !== null) {
        const sbox: AABB = {
            min: [sphere.center[0] - sphere.radius, sphere.center[1] - sphere.radius, sphere.center[2] - sphere.radius],
            max: [sphere.center[0] + sphere.radius, sphere.center[1] + sphere.radius, sphere.center[2] + sphere.radius],
        };
        if (!boxesOverlap(sbox, obox)) return true;
        if (o.placement === undefined || !isDrivenPlacement(o.placement)) {
            const desc = primitive(o.type);
            if (desc.fieldTwin) {
                const localP = o.placement === undefined
                    ? sphere.center
                    : similarityApplyPoint(similarityInverse(o.placement), sphere.center);
                const scale = o.placement === undefined ? 1.0 : o.placement.scale;
                const d = scale * desc.fieldTwin(localP, o.parameters);
                if (Number.isFinite(d) && d > sphere.radius + DISJOINT_PAD) return true;
            }
        }
        return false;
    }
    const pl = planeParamsOf(o);
    if (pl === null) return false;
    const dist = sphere.center[0] * pl.normal[0] + sphere.center[1] * pl.normal[1] + sphere.center[2] * pl.normal[2] + pl.offset;
    if (o.type === 'plane') return Math.abs(dist) > sphere.radius + DISJOINT_PAD;
    return dist > sphere.radius + DISJOINT_PAD;
}

/** Classify a scene's containment regime from its planned geometry and materials. */
export function classifyContainment(
    objects: ReadonlyArray<ScenePrimitiveObject>,
    meshes: ReadonlyArray<SceneMesh>,
    batches: ReadonlyArray<SceneInstanceBatch>,
    materials: ReadonlyArray<PlannedMaterial>,
    hasAmbientMedium: boolean,
    authoredObjects?: ReadonlyArray<SceneDescription['objects'][number]>,
): ContainmentRegime {
    const byId = new Map(materials.map((m) => [m.id, m]));
    const volumes: VolumeEntry[] = [];
    const nonVolumeBatchSpheres: Array<{ center: Vec3Tuple; radius: number }> = [];
    let hasUncheckedInteriorBatch = false;
    let hasUncheckedSurfaceBatch = false;

    for (const o of objects) {
        if (primitive(o.type).thin === true) continue;
        const mat = byId.get(o.materialId);
        if (mat === undefined || !materialClaimsVolume(mat)) continue;
        const sphere = o.type === 'sphere' && o.placement === undefined
            ? { center: (o.parameters.center as Vec3Tuple | undefined) ?? [0, 0, 0], radius: o.parameters.radius as number }
            : undefined;
        volumes.push({
            index: o.index,
            hasMedium: mat.medium !== null,
            isDriven: placementIsDriven(o.placement),
            box: primitiveWorldBox(o),
            sphere,
        });
    }
    for (const m of meshes) {
        if (!m.closed) continue;
        const mat = byId.get(m.materialId);
        if (mat === undefined || !materialClaimsVolume(mat)) continue;
        volumes.push({
            index: m.index,
            hasMedium: mat.medium !== null,
            isDriven: placementIsDriven(m.placement),
            box: meshWorldBox(m),
        });
    }

    // Extract per-instance sphere bounds for small sphere batches (<= 256 total instances)
    // so physically disjoint instanced marbles/spheres can prove 'disjoint' containment.
    const MAX_EXACT_INSTANCES = 256;
    let totalBatchInstances = 0;
    for (const b of batches) totalBatchInstances += b.instanceCount;
    const canCheckBatches = authoredObjects !== undefined && totalBatchInstances <= MAX_EXACT_INSTANCES;

    for (const b of batches) {
        const mat = byId.get(b.materialId);
        const authored = canCheckBatches ? authoredObjects[b.index] : undefined;
        const sphereBatch = authored !== undefined
            && 'kind' in authored && authored.kind === 'instanced'
            && Array.isArray(authored.placements)
            && !('kind' in authored.prototype) && authored.prototype.type === 'sphere'
            ? { proto: authored.prototype, placements: authored.placements }
            : null;

        const extractSpheres = (): Array<{ center: Vec3Tuple; radius: number }> | null => {
            if (sphereBatch === null) return null;
            const baseR = sphereBatch.proto.parameters.radius;
            const baseC = sphereBatch.proto.parameters.center ?? [0, 0, 0];
            if (typeof baseR !== 'number' || !Array.isArray(baseC)) return null;
            const list: Array<{ center: Vec3Tuple; radius: number }> = [];
            for (const pl of sphereBatch.placements) {
                const s = pl.scale ?? 1.0;
                const pos = pl.position ?? [0, 0, 0];
                if (typeof s !== 'number' || !Array.isArray(pos)) return null;
                list.push({
                    center: [baseC[0] * s + pos[0], baseC[1] * s + pos[1], baseC[2] * s + pos[2]],
                    radius: baseR * s,
                });
            }
            return list;
        };

        if (b.hasInterior === true) {
            const spheres = extractSpheres();
            if (spheres === null || mat === undefined) {
                hasUncheckedInteriorBatch = true;
                continue;
            }
            for (const { center, radius } of spheres) {
                volumes.push({
                    index: b.index,
                    hasMedium: mat.medium !== null,
                    isDriven: false,
                    box: {
                        min: [center[0] - radius, center[1] - radius, center[2] - radius],
                        max: [center[0] + radius, center[1] + radius, center[2] + radius],
                    },
                    sphere: { center, radius },
                });
            }
        } else {
            const spheres = extractSpheres();
            if (spheres === null) {
                hasUncheckedSurfaceBatch = true;
                continue;
            }
            for (const sp of spheres) nonVolumeBatchSpheres.push(sp);
        }
    }

    if (volumes.length === 0 && !hasUncheckedInteriorBatch) return 'none';
    if (hasUncheckedInteriorBatch || volumes.some((v) => v.isDriven)) return 'nested';

    const unbounded = volumes.filter((v) => v.box === null);
    if (unbounded.length > 0) {
        return volumes.length === 1 && !unbounded[0].hasMedium && !hasAmbientMedium ? 'disjoint' : 'nested';
    }

    for (let i = 0; i < volumes.length; i++) {
        for (let j = i + 1; j < volumes.length; j++) {
            if (volumesOverlap(volumes[i], volumes[j])) return 'nested';
        }
    }

    const mediaSensitive = hasAmbientMedium ? volumes : volumes.filter((v) => v.hasMedium);
    if (mediaSensitive.length > 0) {
        if (hasUncheckedSurfaceBatch || meshes.some((m) => !m.closed)) return 'nested';
        for (const v of mediaSensitive) {
            const vbox = v.box!;
            for (const s of nonVolumeBatchSpheres) {
                const se: VolumeEntry = {
                    index: -1,
                    hasMedium: false,
                    isDriven: false,
                    box: {
                        min: [s.center[0] - s.radius, s.center[1] - s.radius, s.center[2] - s.radius],
                        max: [s.center[0] + s.radius, s.center[1] + s.radius, s.center[2] + s.radius],
                    },
                    sphere: s,
                };
                if (volumesOverlap(v, se)) return 'nested';
            }
            for (const o of objects) {
                if (o.index === v.index) continue;
                if (placementIsDriven(o.placement)) return 'nested';
                if (v.sphere && sphereDisjointFromPrimitive(v.sphere, o)) continue;
                const obox = primitiveWorldBox(o);
                if (obox !== null) {
                    if (boxesOverlap(vbox, obox)) return 'nested';
                    continue;
                }
                const pl = planeParamsOf(o);
                if (pl === null) return 'nested';
                const [dMin, dMax] = boxPlaneInterval(vbox, pl.normal, pl.offset);
                if (o.type === 'plane') {
                    if (dMin <= DISJOINT_PAD && dMax >= -DISJOINT_PAD) return 'nested';
                } else {
                    if (dMin <= DISJOINT_PAD) return 'nested';
                }
            }
            for (const m of meshes) {
                if (m.index === v.index) continue;
                const mbox = meshWorldBox(m);
                if (mbox === null || boxesOverlap(vbox, mbox)) return 'nested';
            }
        }
    }

    return 'disjoint';
}
