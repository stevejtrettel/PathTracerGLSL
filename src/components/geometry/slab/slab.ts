import { charted } from '../charts.js';
import chart from './uv.glsl?raw';
import type { PrimitiveDescriptor } from '../../descriptors.js';
import glsl from './slab.glsl?raw';

import hyperbolic from './hyperbolic.glsl?raw';
import spherical from './spherical.glsl?raw';

export const slabDescriptor: PrimitiveDescriptor = {
    type: 'slab',
    params: [
        { name: 'halfWidth', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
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
