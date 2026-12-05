// Beam-light descriptor. Authored as {position (aperture center), direction (propagation),
// radius, emission}: `emission` is the IRRADIANCE E (W/m²) across the aperture, as for the
// directional light, the other light that is a delta in direction.

import type { LightKindDescriptor } from '../../descriptors.js';
import { unitVec3 } from '../../geometry/index.js';
import { radiantScalar } from '../power.js';
import lightBeamGLSL from './beam.glsl?raw';

export const beamLightDescriptor: LightKindDescriptor = {
    kind: 'beam',
    glsl: lightBeamGLSL,
    delta: true,   // not hittable: no region, LIGHT_DELTA, no pdf function
    // No deltaQuery fact: the emission is confined to one direction, so the equiangular medium
    // sampler's single intensity would bias the estimate; the Validator rejects beams under it.
    authoredParams: [
        { name: 'position', shape: 'vec3', required: true, kind: 'point' },
        { name: 'direction', shape: 'vec3', required: true, kind: 'direction', constraint: { kind: 'min-length', value: 1e-8 } },
        { name: 'radius', shape: 'number', required: true, kind: 'length', constraint: { kind: 'positive' } },
    ],
    params: [
        { name: 'position', shape: 'vec3', kind: 'point' },
        { name: 'direction', shape: 'vec3', kind: 'direction' },
        { name: 'radius', shape: 'number', kind: 'length' },
        { name: 'irradiance', shape: 'vec3', role: 'emission' },   // E (W/m²), precomputed product
    ],
    // Beam power: Φ = E·π·r², the irradiance times the aperture area.
    power(v) {
        const r = v.radius as number;
        return Math.max(1e-8, Math.PI * r * r * radiantScalar(v.irradiance as number[]));
    },
    // A delta light: a light entry only, with no backing geometry.
    toValues: (a, product) => ({
        position: a.position as number[],
        direction: unitVec3(a.direction as number[]),
        radius: a.radius as number,
        irradiance: product,
    }),
};
