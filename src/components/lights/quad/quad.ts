// Quad area-light descriptor. ONE-SIDED: it emits from the cross(edge1, edge2) side. The
// normal is computed with geometry's quadNormal, the formula the analytic quad uses, so the
// side the light samples and the side a ray hits agree exactly. Struct order is the rows, then
// the derived fields: corner, edge1, edge2, radiance, normal, area.

import type { LightKindDescriptor } from '../../descriptors.js';
import { quadCross, quadNormal } from '../../geometry/index.js';
import { radiantScalar } from '../power.js';
import lightQuadGLSL from './quad.glsl?raw';

function quadArea(edge1: number[], edge2: number[]): number {
    return Math.hypot(...quadCross(edge1, edge2));
}

export const quadLightDescriptor: LightKindDescriptor = {
    kind: 'quad',
    glsl: lightQuadGLSL,
    delta: false,
    // Authored input besides kind and emission; the same names as the rows.
    authoredParams: [
        { name: 'corner', shape: 'vec3', required: true, kind: 'point' },
        { name: 'edge1', shape: 'vec3', required: true, kind: 'vector' },
        { name: 'edge2', shape: 'vec3', required: true, kind: 'vector' },
    ],
    params: [
        { name: 'corner', shape: 'vec3', kind: 'point' },
        { name: 'edge1', shape: 'vec3', kind: 'vector' },
        { name: 'edge2', shape: 'vec3', kind: 'vector' },
        { name: 'radiance', shape: 'vec3', role: 'emission' },   // Le, precomputed product
    ],
    // QuadLight.normal and QuadLight.area, computed on the CPU.
    derivedFields: [
        { name: 'normal', kind: 'direction', shape: 'vec3' },
        // Kind 'area': it scales as s², not s, if light geometry is ever transformed.
        { name: 'area', kind: 'area', shape: 'number' },
    ],
    derivedCtorFields(v) {
        const e1 = v.edge1 as number[], e2 = v.edge2 as number[];
        return [quadNormal(e1, e2), quadArea(e1, e2)];
    },
    // Power of a one-sided emitter, Φ = π·A·Le (pbrt's PowerLightSampler weight). It includes
    // the area: weighting by Le alone would rank a tiny bright panel above a big dim one that
    // emits more.
    power(v) {
        return Math.max(1e-8, Math.PI * quadArea(v.edge1 as number[], v.edge2 as number[]) * radiantScalar(v.radiance as number[]));
    },
    // Hittable: an authored quad light becomes a backing quad region plus a light entry, both
    // from the same authored fields. valuesFromRegion builds the light from an emissive quad
    // OBJECT instead, reading its placed parameters.
    toValues: (a, product) => ({
        corner: a.corner as number[], edge1: a.edge1 as number[], edge2: a.edge2 as number[], radiance: product,
    }),
    region: {
        primitive: 'quad',
        parameters: (a) => ({ corner: a.corner as number[], edge1: a.edge1 as number[], edge2: a.edge2 as number[] }),
    },
    valuesFromRegion: (p, Le) => ({ corner: p.corner, edge1: p.edge1, edge2: p.edge2, radiance: Le }),
    validateAuthored(a) {
        const area = quadArea(a.edge1 as number[], a.edge2 as number[]);
        return area < 1e-8
            ? [`quad edges are parallel or near-parallel — area |edge1 × edge2| must be >= 1e-8`]
            : [];
    },
    // Light-tree leaf box: the box around the four corners.
    treeBounds(v) {
        const c = v.corner as number[], e1 = v.edge1 as number[], e2 = v.edge2 as number[];
        const min: [number, number, number] = [Infinity, Infinity, Infinity];
        const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
        for (const [s1, s2] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
            for (let a = 0; a < 3; a++) {
                const x = c[a] + s1 * e1[a] + s2 * e2[a];
                if (x < min[a]) min[a] = x;
                if (x > max[a]) max[a] = x;
            }
        }
        return { min, max };
    },
};
