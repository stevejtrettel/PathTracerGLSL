// Sphere area-light descriptor — co-located with sphere.glsl (struct-alignment batch).
// Sampled via the visible cone; inside-the-sphere the sampler punts (deferred fallback).

import spherical from './spherical.glsl?raw';
import hyperbolic from './hyperbolic.glsl?raw';
import type { LightKindDescriptor } from '../../descriptors.js';
import { sphereSurfaceIntegral } from '../../geometry/index.js';
import { radiantScalar } from '../power.js';
import lightSphereGLSL from './sphere.glsl?raw';

export const sphereLightDescriptor: LightKindDescriptor = {
    kind: 'sphere',
    intrinsic: { hyperbolic, spherical },
    glsl: lightSphereGLSL,
    delta: false,
    // Authored input (besides kind/emission): authored `position` maps to the registry
    // row `center` in toValues — the proof the authored language needs its own schema.
    authoredParams: [
        { name: 'position', shape: 'vec3', required: true, kind: 'point' },
        { name: 'radius', shape: 'number', required: true, kind: 'length', constraint: { kind: 'positive' } },
    ],
    params: [
        { name: 'center', shape: 'vec3', kind: 'point' },
        { name: 'radius', shape: 'number', kind: 'length' },
        { name: 'radiance', shape: 'vec3', role: 'emission' },   // Le, precomputed product
    ],
    // One-sided Lambertian power is π times area times emitted radiance.
    power(v, ctx) {
        const powerPerRadiance = sphereSurfaceIntegral(v.radius as number, Math.PI, ctx?.ambient);
        return Math.max(1e-8, powerPerRadiance * radiantScalar(v.radiance as number[]));
    },
    // Desugar (A3): authored 'position' becomes the struct/primitive 'center'.
    toValues: (a, product) => ({ center: a.position as number[], radius: a.radius as number, radiance: product }),
    region: {
        primitive: 'sphere',
        parameters: (a) => ({ center: a.position as number[], radius: a.radius as number }),
    },
    valuesFromRegion: (p, Le) => ({ center: p.center, radius: p.radius, radiance: Le }),
    // No validateAuthored: every rule is separable and lives on the rows (D1).
    // Light-tree leaf box (fable-light-bvh §5): center ± r.
    treeBounds(v) {
        const c = v.center as [number, number, number];
        const r = v.radius as number;
        return { min: [c[0] - r, c[1] - r, c[2] - r], max: [c[0] + r, c[1] + r, c[2] + r] };
    },
};
