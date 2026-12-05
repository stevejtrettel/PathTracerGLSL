// Directional (distant) light descriptor. Authored as {direction, emission}: `emission` is the
// IRRADIANCE E (W/m², measured perpendicular to the beam); `direction` is the PROPAGATION
// direction, the way the light travels (the spot light's convention).

import type { LightKindDescriptor } from '../../descriptors.js';
import { unitVec3 } from '../../geometry/index.js';
import { radiantScalar } from '../power.js';
import lightDirectionalGLSL from './directional.glsl?raw';

export const directionalLightDescriptor: LightKindDescriptor = {
    kind: 'directional',
    glsl: lightDirectionalGLSL,
    delta: true,   // not hittable: no region, LIGHT_DELTA, no pdf function
    // No deltaQuery fact: there is no position at which the equiangular medium sampler could
    // center its distribution, so the Validator rejects directional lights under it.
    authoredParams: [
        { name: 'direction', shape: 'vec3', required: true, kind: 'direction', constraint: { kind: 'min-length', value: 1e-8 } },
    ],
    params: [
        { name: 'direction', shape: 'vec3', kind: 'direction' },
        { name: 'irradiance', shape: 'vec3', role: 'emission' },   // E (W/m²), precomputed product
    ],
    // pbrt's DistantLight power, Φ = E·π·R² with R the scene's radius: the one kind that reads
    // the power context the Planner supplies. It only steers light selection (variance, never
    // the converged image); the fallback 10 matches the Planner's value for an unbounded scene.
    power(v, ctx) {
        const r = ctx?.worldRadius ?? 10;
        return Math.max(1e-8, Math.PI * r * r * radiantScalar(v.irradiance as number[]));
    },
    // A delta light: a light entry only, with no backing geometry.
    toValues: (a, product) => ({ direction: unitVec3(a.direction as number[]), irradiance: product }),
};
