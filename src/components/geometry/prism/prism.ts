import { charted } from '../charts.js';
import chart from './uv.glsl?raw';
import type { PrimitiveDescriptor, PrimitiveValues } from '../../descriptors.js';
import { gnomonic, klein, vertexBall, type ProjectiveChart } from '../sphere/projective.js';
import glsl from './prism.glsl?raw';
import hyperbolic from './hyperbolic.glsl?raw';
import spherical from './spherical.glsl?raw';

// The side planes are vertical in the chart. Their offset is the
// midplane inradius, so the same regular polygon appears at both caps.
function vertexNorm(v: PrimitiveValues, chart: ProjectiveChart): number {
    const radial = chart.tan(Number(v.inradius)) / Math.cos(Math.PI / Number(v.sides));
    return Math.hypot(radial, chart.tan(Number(v.halfHeight)));
}

export const prismDescriptor: PrimitiveDescriptor = {
    type: 'prism',
    params: [
        { name: 'inradius', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'halfHeight', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'sides', kind: 'scalar', shape: 'number', required: false, default: 4, constraint: { kind: 'positive' } },
    ],
    ...charted(glsl, chart, {
        hyperbolic: { glsl: hyperbolic, marchBound: vertexBall(klein, vertexNorm) },
        spherical: { glsl: spherical, marchBound: vertexBall(gnomonic, vertexNorm) },
    }),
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
