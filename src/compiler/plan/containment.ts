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
import { similarityApplyPoint, type Similarity, type Vec3Tuple } from '../../components/geometry/similarity.js';
import { modelTransmission } from '../../components/materials/index.js';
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
}

function placementIsDriven(p: PlannedPlacement | undefined): boolean {
    return p !== undefined && isDrivenPlacement(p);
}

/** Classify a scene's containment regime from its planned geometry and materials. */
export function classifyContainment(
    objects: ReadonlyArray<ScenePrimitiveObject>,
    meshes: ReadonlyArray<SceneMesh>,
    batches: ReadonlyArray<SceneInstanceBatch>,
    materials: ReadonlyArray<PlannedMaterial>,
    hasAmbientMedium: boolean,
): ContainmentRegime {
    const byId = new Map(materials.map((m) => [m.id, m]));
    const volumes: VolumeEntry[] = [];
    let hasInteriorBatch = false;

    for (const o of objects) {
        if (primitive(o.type).thin === true) continue;
        const mat = byId.get(o.materialId);
        if (mat === undefined || !materialClaimsVolume(mat)) continue;
        volumes.push({
            index: o.index,
            hasMedium: mat.medium !== null,
            isDriven: placementIsDriven(o.placement),
            box: primitiveWorldBox(o),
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
    for (const b of batches) {
        if (b.hasInterior === true) hasInteriorBatch = true;
    }

    if (volumes.length === 0 && !hasInteriorBatch) return 'none';
    // Interior-claiming instanced batches and driven volumes stay conservatively nested.
    if (hasInteriorBatch || volumes.some((v) => v.isDriven)) return 'nested';

    // Unbounded volume (e.g. a dielectric halfspace): provably disjoint only when it is
    // the sole volume in the scene and carries no medium (and no ambient medium, which
    // would make opaque surfaces inside it rely on region_from self-heal).
    const unbounded = volumes.filter((v) => v.box === null);
    if (unbounded.length > 0) {
        return volumes.length === 1 && !unbounded[0].hasMedium && !hasAmbientMedium ? 'disjoint' : 'nested';
    }

    // Pairwise disjointness across all volume interiors.
    for (let i = 0; i < volumes.length; i++) {
        for (let j = i + 1; j < volumes.length; j++) {
            if (boxesOverlap(volumes[i].box!, volumes[j].box!)) return 'nested';
        }
    }

    // Volumes whose interior differs from ambient in medium state (any bounded medium, or
    // any clear volume when an ambientMedium is present) must also be disjoint from every
    // OTHER surface in the scene so opaque-hit self-heal never clobbers current_medium.
    const mediaSensitive = hasAmbientMedium ? volumes : volumes.filter((v) => v.hasMedium);
    if (mediaSensitive.length > 0) {
        // Instanced batches or open meshes could place surfaces inside the volume.
        if (batches.length > 0 || meshes.some((m) => !m.closed)) return 'nested';
        for (const v of mediaSensitive) {
            const vbox = v.box!;
            for (const o of objects) {
                if (o.index === v.index) continue;
                if (placementIsDriven(o.placement)) return 'nested';
                const obox = primitiveWorldBox(o);
                if (obox !== null) {
                    if (boxesOverlap(vbox, obox)) return 'nested';
                    continue;
                }
                const pl = planeParamsOf(o);
                if (pl === null) return 'nested';
                const [dMin, dMax] = boxPlaneInterval(vbox, pl.normal, pl.offset);
                if (o.type === 'plane') {
                    // Thin plane intersects or grazes vbox iff 0 ∈ [dMin - pad, dMax + pad].
                    if (dMin <= DISJOINT_PAD && dMax >= -DISJOINT_PAD) return 'nested';
                } else {
                    // Halfspace covers dot(p, n) + offset <= 0; disjoint iff vbox lies strictly outside.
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
