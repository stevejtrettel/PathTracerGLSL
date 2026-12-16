import { charted } from '../charts.js';
import chart from './uv.glsl?raw';
import type { PrimitiveDescriptor } from '../../descriptors.js';
import glsl from './pyramid.glsl?raw';
import hyperbolic from './hyperbolic.glsl?raw';
import spherical from './spherical.glsl?raw';

export const pyramidDescriptor: PrimitiveDescriptor = {
    type: 'pyramid',
    params: [
        { name: 'inradius', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'halfHeight', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'sides', kind: 'scalar', shape: 'number', required: false, default: 4, constraint: { kind: 'positive' } },
    ],
    ...charted(glsl, hyperbolic, spherical, chart),
    intrinsicSdfOnly: true,
    provides: { sdf: true, analytic: false },
    marchBound: {
        type: 'cylinder',
        values: v => ({
            halfHeight: v.halfHeight,
            radius: Number(v.inradius) / Math.cos(Math.PI / Number(v.sides)),
        }),
    },
    similarityClosed: false,
    validateValues: v => !Number.isInteger(v.sides) || Number(v.sides) < 3 ? ['sides must be an integer ≥ 3'] : [],
};
