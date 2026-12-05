// Sphere area-light descriptor. Sampled by the visible cone (sphere.glsl); from inside the
// sphere the sampler gives up.

import type { LightKindDescriptor } from '../../descriptors.js';
import { radiantScalar } from '../power.js';
import lightSphereGLSL from './sphere.glsl?raw';

export const sphereLightDescriptor: LightKindDescriptor = {
    kind: 'sphere',
    glsl: lightSphereGLSL,
    delta: false,
    // Authored input besides kind and emission. The authored `position` becomes the row
    // `center` in toValues.
    authoredParams: [
        { name: 'position', shape: 'vec3', required: true, kind: 'point' },
        { name: 'radius', shape: 'number', required: true, kind: 'length', constraint: { kind: 'positive' } },
    ],
    params: [
        { name: 'center', shape: 'vec3', kind: 'point' },
        { name: 'radius', shape: 'number', kind: 'length' },
        { name: 'radiance', shape: 'vec3', role: 'emission' },   // Le, precomputed product
    ],
    // Power Φ = π·(4πr²)·Le (pbrt's PowerLightSampler weight).
    power(v) {
        const r = v.radius as number;
        return Math.max(1e-8, Math.PI * 4 * Math.PI * r * r * radiantScalar(v.radiance as number[]));
    },
    // The authored `position` becomes the struct's and the primitive's `center`.
    toValues: (a, product) => ({ center: a.position as number[], radius: a.radius as number, radiance: product }),
    region: {
        primitive: 'sphere',
        parameters: (a) => ({ center: a.position as number[], radius: a.radius as number }),
    },
    valuesFromRegion: (p, Le) => ({ center: p.center, radius: p.radius, radiance: Le }),
    // No validateAuthored: every rule concerns one value and is on the rows.
    // Light-tree leaf box: center ± r.
    treeBounds(v) {
        const c = v.center as [number, number, number];
        const r = v.radius as number;
        return { min: [c[0] - r, c[1] - r, c[2] - r], max: [c[0] + r, c[1] + r, c[2] + r] };
    },
};
