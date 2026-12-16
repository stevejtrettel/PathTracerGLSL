import { charted } from '../charts.js';
import chart from './uv.glsl?raw';
import type { PrimitiveDescriptor } from '../../descriptors.js';
import glsl from './wedge.glsl?raw';
import hyperbolic from './hyperbolic.glsl?raw';
import spherical from './spherical.glsl?raw';

export const wedgeDescriptor: PrimitiveDescriptor = {
    type: 'wedge',
    params: [
        { name: 'halfAngle', kind: 'angle', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    ...charted(glsl, chart, {
        hyperbolic: { glsl: hyperbolic, marchBound: 'unbounded' },
        spherical: { glsl: spherical, marchBound: 'unbounded' },
    }),
    intrinsicSdfOnly: true,
    provides: { sdf: true, analytic: false },
    marchBound: 'unbounded',
    similarityClosed: false,
    validateValues: v => Number(v.halfAngle) >= Math.PI / 2 ? ['halfAngle must be below pi/2'] : [],
};
