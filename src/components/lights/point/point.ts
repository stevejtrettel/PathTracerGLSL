// Point-light descriptor: the PointLight rows and the facts the compiler needs about a point
// light. The lighting feature builds the struct from these values.

import type { LightKindDescriptor } from '../../descriptors.js';
import { radiantScalar } from '../power.js';
import lightPointGLSL from './point.glsl?raw';

export const pointLightDescriptor: LightKindDescriptor = {
    kind: 'point',
    glsl: lightPointGLSL,
    delta: true,   // not hittable: no region, LIGHT_DELTA, no pdf function
    // Its intensity is the same in every direction, so the equiangular medium sampler may read
    // these rows directly (contrast spot, whose intensity depends on direction).
    deltaQuery: { positionRow: 'position', intensityRow: 'intensity' },
    // Authored input (besides kind/emission): the position.
    authoredParams: [
        { name: 'position', shape: 'vec3', required: true, kind: 'point' },
    ],
    params: [
        { name: 'position', shape: 'vec3', kind: 'point' },
        { name: 'intensity', shape: 'vec3', role: 'emission' },   // W/sr, precomputed product
    ],
    // Total power Φ = 4π·I, the weight pbrt's PowerLightSampler uses.
    power(v) {
        return Math.max(1e-8, 4 * Math.PI * radiantScalar(v.intensity as number[]));
    },
    // A delta light: a light entry only, with no backing geometry.
    toValues: (a, product) => ({ position: a.position as number[], intensity: product }),
    // Light-tree leaf box: a point light is its position.
    treeBounds(v) {
        const p = v.position as [number, number, number];
        return { min: [p[0], p[1], p[2]], max: [p[0], p[1], p[2]] };
    },
};
