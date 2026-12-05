// Soft-beam descriptor: a laser with finite divergence, as a hittable light. Authored as
// {position (aperture center), direction (propagation, also the one-sided normal), radius,
// divergence (cone half-angle, radians), emission}. `emission` is Le, the radiance inside the
// cone, as for every area light; the aperture irradiance is E = Le·π·sin²δ, so δ → 0 at fixed E
// is the delta `beam` kind's limit. The Validator requires divergence in (0, π/2): δ = 0 is the
// beam kind's job, and a hemispherical emitter is a disk light.

import type { LightKindDescriptor } from '../../descriptors.js';
import { unitVec3 } from '../../geometry/index.js';
import { radiantScalar } from '../power.js';
import lightSoftbeamGLSL from './softbeam.glsl?raw';

export const softbeamLightDescriptor: LightKindDescriptor = {
    kind: 'softbeam',
    glsl: lightSoftbeamGLSL,
    delta: false,
    authoredParams: [
        { name: 'position', shape: 'vec3', required: true, kind: 'point' },
        { name: 'direction', shape: 'vec3', required: true, kind: 'direction', constraint: { kind: 'min-length', value: 1e-8 } },
        { name: 'radius', shape: 'number', required: true, kind: 'length', constraint: { kind: 'positive' } },
        { name: 'divergence', shape: 'number', required: true, kind: 'angle', constraint: { kind: 'positive' } },
    ],
    params: [
        { name: 'position', shape: 'vec3', kind: 'point' },
        { name: 'direction', shape: 'vec3', kind: 'direction' },
        { name: 'radius', shape: 'number', kind: 'length' },
        { name: 'cos_divergence', shape: 'number', kind: 'angle' },
        { name: 'radiance', shape: 'vec3', role: 'emission' },   // Le inside the cone, precomputed product
    ],
    // Φ = Le·A·∫_cone cosθ dω = Le·(π r²)·(π sin²δ) — exact, not small-angle.
    power(v) {
        const r = v.radius as number;
        const c = v.cos_divergence as number;
        return Math.max(1e-8, Math.PI * Math.PI * r * r * (1 - c * c) * radiantScalar(v.radiance as number[]));
    },
    toValues: (a, product) => ({
        position: a.position as number[],
        direction: unitVec3(a.direction as number[]),
        radius: a.radius as number,
        cos_divergence: Math.cos(a.divergence as number),
        radiance: product,
    }),
    // Hittable: backed by a one-sided aperture disk whose normal is the propagation axis,
    // normalized by the same unitVec3 toValues applies (the disk primitive's canonicalize).
    // Deliberately no valuesFromRegion: an emissive disk OBJECT becomes a disk light, and only
    // kinds that declare valuesFromRegion are built from objects.
    region: {
        primitive: 'disk',
        parameters: (a) => ({
            center: a.position as number[],
            radius: a.radius as number,
            normal: a.direction as number[],
        }),
    },
    // The emission cone: the hit-side emission is gated by the same cone the sampler's step()
    // uses, so hitting the beam and sampling it see the same emitter.
    emissionCone: (v) => ({
        direction: v.direction as [number, number, number],
        cosDivergence: v.cos_divergence as number,
    }),
    // The (0, π/2) upper bound (positivity is checked on the row).
    validateAuthored(a) {
        const d = a.divergence as number;
        return d >= Math.PI / 2
            ? ['softbeam divergence (cone half-angle, radians) must be in (0, π/2) — a hemispherical emitter is a disk light; δ = 0 is the delta beam kind']
            : [];
    },
    // Light-tree leaf box: center ± r around the aperture. Conservative; the tree ignores the
    // beam's direction.
    treeBounds(v) {
        const c = v.position as [number, number, number];
        const r = v.radius as number;
        return { min: [c[0] - r, c[1] - r, c[2] - r], max: [c[0] + r, c[1] + r, c[2] + r] };
    },
};
