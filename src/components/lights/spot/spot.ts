// Spot-light descriptor. Authored as {position, direction, angle, falloffStart?, emission}:
// `angle` is the outer cone HALF-angle in radians; `falloffStart` is the inner half-angle where
// the smooth band begins (default 0.8·angle; it must be < angle, since a hard edge is both ugly
// and undefined for smoothstep); `emission` is the on-axis radiant intensity (W/sr).
// The rows store the COSINES of the two angles, with kind 'angle': an angle is unchanged by
// rotation and scaling, unlike a `length`.
// No deltaQuery fact: the intensity depends on direction (see spot.glsl).

import type { LightKindDescriptor } from '../../descriptors.js';
import { unitVec3 } from '../../geometry/index.js';
import { radiantScalar } from '../power.js';
import lightSpotGLSL from './spot.glsl?raw';

export const spotLightDescriptor: LightKindDescriptor = {
    kind: 'spot',
    glsl: lightSpotGLSL,
    delta: true,   // not hittable: no region, LIGHT_DELTA, no pdf function
    authoredParams: [
        { name: 'position', shape: 'vec3', required: true, kind: 'point' },
        { name: 'direction', shape: 'vec3', required: true, kind: 'direction', constraint: { kind: 'min-length', value: 1e-8 } },
        // angle's (0, π) bound and falloffStart < angle relate two values or bound a range, so
        // validateAuthored checks them, not the rows. falloffStart's default is computed
        // (0.8·angle), so it is not a row default either.
        { name: 'angle', shape: 'number', required: true, kind: 'angle', constraint: { kind: 'positive' } },
        { name: 'falloffStart', shape: 'number', required: false, kind: 'angle' },
    ],
    params: [
        { name: 'position', shape: 'vec3', kind: 'point' },
        { name: 'direction', shape: 'vec3', kind: 'direction' },
        { name: 'cos_falloff_start', shape: 'number', kind: 'angle' },
        { name: 'cos_falloff_end', shape: 'number', kind: 'angle' },
        { name: 'intensity', shape: 'vec3', role: 'emission' },   // W/sr on-axis, precomputed product
    ],
    // pbrt-v4 SpotLight power: Φ = 2π·I·[(1−cosStart) + (cosStart−cosEnd)/2]
    // (the smoothstep band integrates to half its width).
    power(v) {
        const cs = v.cos_falloff_start as number;
        const ce = v.cos_falloff_end as number;
        return Math.max(1e-8, 2 * Math.PI * ((1 - cs) + (cs - ce) / 2) * radiantScalar(v.intensity as number[]));
    },
    // A delta light: a light entry only, with no backing geometry. falloffStart defaults to
    // 0.8·angle, a 20% smooth band (pbrt's default is 5° at 30°).
    toValues: (a, product) => {
        const angle = a.angle as number;
        const start = (a.falloffStart as number | undefined) ?? 0.8 * angle;
        return {
            position: a.position as number[],
            direction: unitVec3(a.direction as number[]),
            cos_falloff_start: Math.cos(start),
            cos_falloff_end: Math.cos(angle),
            intensity: product,
        };
    },
    // Rules that relate two values or bound a range; single-value checks (direction length,
    // angle positivity) are on the rows.
    validateAuthored(a) {
        const msgs: string[] = [];
        const angle = a.angle as number;
        if (angle >= Math.PI) msgs.push('spot angle (outer cone half-angle, radians) must be in (0, π)');
        const start = a.falloffStart as number | undefined;
        if (start !== undefined && (!(start > 0) || start >= angle)) {
            msgs.push('spot falloffStart must be in (0, angle) — a hard edge (falloffStart = angle) is smoothstep-undefined; use a thin band instead');
        }
        return msgs;
    },
    // Light-tree leaf box: the emitting position. The tree ignores the cone, which is
    // conservative (it can only over-weight the light).
    treeBounds(v) {
        const p = v.position as [number, number, number];
        return { min: [p[0], p[1], p[2]], max: [p[0], p[1], p[2]] };
    },
};
