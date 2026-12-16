import { charted } from '../charts.js';
import chart from './uv.glsl?raw';
import type { PrimitiveDescriptor } from '../../descriptors.js';
import glsl from './tube.glsl?raw';

import hyperbolic from './hyperbolic.glsl?raw';
import spherical from './spherical.glsl?raw';

export const tubeDescriptor: PrimitiveDescriptor = {
    type: 'tube',
    params: [
        { name: 'radius', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    ...charted(glsl, chart, {
        hyperbolic: { glsl: hyperbolic, marchBound: 'unbounded' },
        spherical: { glsl: spherical, marchBound: 'unbounded' },
    }),
    intrinsicSdfOnly: true,
    provides: { sdf: true, analytic: false },
    marchBound: 'unbounded',
    similarityClosed: false,
};
