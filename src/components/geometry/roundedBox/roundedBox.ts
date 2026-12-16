import { charted } from '../charts.js';
import { boxCornerNorm } from '../box/corner.js';
import { gnomonic, klein, vertexBall } from '../sphere/projective.js';
import chart from './uv.glsl?raw';
import type { PrimitiveDescriptor } from '../../descriptors.js';
import glsl from './roundedBox.glsl?raw';
import hyperbolic from './hyperbolic.glsl?raw';
import spherical from './spherical.glsl?raw';
import projection from './projection.glsl?raw';

export const roundedBoxDescriptor: PrimitiveDescriptor = {
    type: 'roundedBox',
    params: [
        { name: 'halfSize', kind: 'length', shape: 'vec3', required: true, constraint: { kind: 'positive' } },
        { name: 'radius', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    ...charted(glsl, chart, {
        hyperbolic: { glsl: projection + hyperbolic, marchBound: vertexBall(klein, boxCornerNorm, v => Number(v.radius)) },
        spherical: { glsl: projection + spherical, marchBound: vertexBall(gnomonic, boxCornerNorm, v => Number(v.radius)) },
    }),
    intrinsicSdfOnly: true,
    provides: { sdf: true, analytic: false },
    marchBound: {
        type: 'box',
        values: v => ({ halfSize: (v.halfSize as number[]).map(h => h + Number(v.radius)) }),
    },
    similarityClosed: false,
};
