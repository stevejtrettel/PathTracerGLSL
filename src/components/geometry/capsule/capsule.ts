import { charted } from '../charts.js';
import chart from './uv.glsl?raw';
import type { MarchBound, PrimitiveDescriptor } from '../../descriptors.js';
import glsl from './capsule.glsl?raw';

import hyperbolic from './hyperbolic.glsl?raw';
import spherical from './spherical.glsl?raw';

// A point of the segment is at most halfHeight from its midpoint.
const capsuleBall: MarchBound = {
    type: 'sphere',
    values: v => ({ radius: Number(v.radius) + Number(v.halfHeight) }),
};

export const capsuleDescriptor: PrimitiveDescriptor = {
    type: 'capsule',
    params: [
        { name: 'radius', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'halfHeight', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    ...charted(glsl, chart, {
        hyperbolic: { glsl: hyperbolic, marchBound: capsuleBall },
        spherical: { glsl: spherical, marchBound: capsuleBall },
    }),
    intrinsicSdfOnly: true,
    provides: { sdf: true, analytic: false },
    marchBound: capsuleBall,
    similarityClosed: false,
};
