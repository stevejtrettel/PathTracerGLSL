// Halfspace descriptor — co-located with halfspace.glsl.
// Solid semi-infinite volume { p : dot(p, normal) + offset <= 0 }, distinct from the
// zero-thickness `plane` sheet. Reuses canonicalPlane for unit-normal normalization
// and the same coupled similarity fold (R·n̂, s·d − ⟨t, R·n̂⟩).

import { charted } from '../charts.js';
import chart from './uv.glsl?raw';
import type { PrimitiveDescriptor } from '../../descriptors.js';
import { similarityApplyDirection } from '../similarity.js';
import { canonicalPlane } from '../plane/plane.js';
import halfspaceGLSL from './halfspace.glsl?raw';

import hyperbolic from './hyperbolic.glsl?raw';
import spherical from './spherical.glsl?raw';

export const halfspaceDescriptor: PrimitiveDescriptor = {
    type: 'halfspace',
    params: [
        { name: 'normal', kind: 'direction', shape: 'vec3', required: true, constraint: { kind: 'min-length', value: 1e-8 } },
        { name: 'offset', kind: 'length', shape: 'number', required: false, default: 0.0 },
    ],
    ...charted(halfspaceGLSL, chart, {
        hyperbolic: { glsl: hyperbolic, marchBound: 'unbounded' },
        spherical: { glsl: spherical, marchBound: 'unbounded' },
    }),
    intrinsicSdfOnly: true,
    provides: { sdf: true, analytic: true },
    marchBound: 'unbounded',
    similarityClosed: true,
    canonicalize: (v) => ({ ...v, ...canonicalPlane(v.normal as number[], v.offset as number | undefined) }),
    fold: (v, g) => {
        const n = similarityApplyDirection(g, v.normal as [number, number, number]);
        const t = g.translation;
        return {
            ...v,
            normal: n,
            offset: g.scale * (v.offset as number) - (t[0] * n[0] + t[1] * n[1] + t[2] * n[2]),
        };
    },
};
