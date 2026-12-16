import { charted } from '../charts.js';
import chart from './uv.glsl?raw';
import type { PrimitiveDescriptor } from '../../descriptors.js';
import glsl from './shell.glsl?raw';
import hyperbolic from './hyperbolic.glsl?raw';
import spherical from './spherical.glsl?raw';

export const shellDescriptor: PrimitiveDescriptor = {
    type: 'shell',
    params: [
        { name: 'radius', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'halfWidth', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    ...charted(glsl, hyperbolic, spherical, chart),
    intrinsicSdfOnly: true,
    provides: { sdf: true, analytic: false },
    marchBound: {
        type: 'sphere',
        values: v => ({ radius: Number(v.radius) + Number(v.halfWidth) }),
    },
    similarityClosed: false,
    validateValues: v => Number(v.halfWidth) >= Number(v.radius) ? ['shell needs halfWidth smaller than radius'] : [],
};
