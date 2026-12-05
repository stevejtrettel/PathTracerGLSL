// Mesh area-light descriptor and its packers. The one light kind whose geometry lives in the
// data textures rather than the struct. It is not authored as a light record: an emissive mesh
// OBJECT becomes a mesh light (unless its material sets sampleAsLight: false). The Planner builds
// its values itself, since a mesh has no primitive parameters, so this descriptor has no
// region/valuesFromRegion pair.
//
// The sampler reads WORLD-space vertex positions, placed on the CPU (the placement must be
// constant), so the shader does no placement math and the struct has no transform rows. The
// sampling table is the normalized cumulative world triangle area, one entry per triangle, in
// the order the mesh's BVH stores its triangles (the order of the index data).

import type { LightKindDescriptor } from '../../descriptors.js';
import type { MeshObject } from '../../../compiler/types.js';
import type { Similarity } from '../../geometry/similarity.js';
import { similarityApplyPoint } from '../../geometry/similarity.js';
import { radiantScalar } from '../power.js';
import lightMeshGLSL from './mesh.glsl?raw';

export const meshLightDescriptor: LightKindDescriptor = {
    kind: 'mesh',
    glsl: lightMeshGLSL,
    delta: false,
    // Not authored: a `{ kind: 'mesh' }` light record is always rejected (validateAuthored);
    // an emissive mesh object is the way to make one.
    authoredParams: [],
    params: [
        { name: 'radiance', shape: 'vec3', role: 'emission' },        // Le
        { name: 'area', shape: 'number', kind: 'area' },   // WORLD total (s²-folded)
        // The triangle count is not a row: the compiler passes it to the sampler as a literal
        // argument (PlannedLight.mesh.triCount). Rows describe the light's physics.
    ],
    // Power of a one-sided emitter, Φ = π·A_total·Le (pbrt's PowerLightSampler weight).
    power(v) {
        return Math.max(1e-8, Math.PI * (v.area as number) * radiantScalar(v.radiance as number[]));
    },
    // The light tree can hold it, but its box is data the App supplies (the root box of the
    // mesh's BVH under its constant placement), not a formula over the values: the 'data' form.
    treeBounds: 'data',
    toValues: () => {
        throw new Error("mesh lights are not authored directly (unreachable: validateAuthored rejects '{ kind: 'mesh' }')");
    },
    validateAuthored: () => [
        "mesh lights are not authored as light records — set `sampleAsLight` (or leave it on) on an emissive material used by a mesh OBJECT (fable-mesh-lights §1)",
    ],
};

/** Total WORLD surface area under a constant similarity: the local Σ|cross|/2 times s²
 *  (rotation and translation preserve area; a uniform scale s multiplies it by s²). The pdf and
 *  the power formula both read this one number; the Planner computes it. */
export function meshWorldArea(positions: Float32Array, indices: Uint32Array, scale: number): number {
    let local = 0;
    for (let t = 0; t < indices.length; t += 3) {
        const ia = indices[t] * 3, ib = indices[t + 1] * 3, ic = indices[t + 2] * 3;
        const ux = positions[ib] - positions[ia], uy = positions[ib + 1] - positions[ia + 1], uz = positions[ib + 2] - positions[ia + 2];
        const vx = positions[ic] - positions[ia], vy = positions[ic + 1] - positions[ia + 1], vz = positions[ic + 2] - positions[ia + 2];
        const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
        local += Math.hypot(cx, cy, cz) / 2;
    }
    return local * scale * scale;
}

/** Pack a mesh light's data: its WORLD vertex positions (length 3·V; the App writes them
 *  into the `vertices` texture at the light's wposBase) and the normalized cumulative
 *  world-area table over the reordered triangles (length T, one number per triangle; written
 *  to the `records` texture at cdfBase). `reindexed` is packMesh's index in BVH leaf order, so
 *  the table and the shared index data list the triangles in the same order. */
export function packMeshLight(mesh: MeshObject, placement: Similarity, reindexed: Uint32Array): { wpos: Float32Array; cdf: Float32Array } {
    const vertexCount = mesh.positions.length / 3;
    const wpos = new Float32Array(vertexCount * 3);
    for (let i = 0; i < vertexCount; i++) {
        const w = similarityApplyPoint(placement, [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]]);
        wpos[i * 3] = w[0]; wpos[i * 3 + 1] = w[1]; wpos[i * 3 + 2] = w[2];
    }
    const T = reindexed.length / 3;
    const areas = new Float64Array(T);
    let acc = 0;
    for (let t = 0; t < T; t++) {
        // World areas from the packed world positions, exactly what the sampler fetches.
        const a = reindexed[t * 3] * 3, b = reindexed[t * 3 + 1] * 3, c = reindexed[t * 3 + 2] * 3;
        const ux = wpos[b] - wpos[a], uy = wpos[b + 1] - wpos[a + 1], uz = wpos[b + 2] - wpos[a + 2];
        const vx = wpos[c] - wpos[a], vy = wpos[c + 1] - wpos[a + 1], vz = wpos[c + 2] - wpos[a + 2];
        areas[t] = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
        acc += areas[t];
    }
    const cdf = new Float32Array(T);
    let run = 0;
    for (let t = 0; t < T; t++) {
        run += areas[t];
        cdf[t] = acc > 0 ? run / acc : (t + 1) / T;
    }
    if (T > 0) cdf[T - 1] = 1.0;   // end exactly at 1 despite floating-point drift in the sum
    return { wpos, cdf };
}
