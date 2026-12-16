// Cylinder descriptor — co-located with cylinder.glsl (the door test: first
// primitive through the descriptor front door). Canonical Y-axis: no axis param —
// orientation comes from the placement arms (box's twin), so all rows are
// separable and the fold is fully kind-derived. Both backends since placement-fold
// stage 4 (Aug 10 2026): the interval intersector (slab ∩ tube).

import { charted } from '../charts.js';
import chart from './uv.glsl?raw';
import type { MarchBound, PrimitiveDescriptor } from '../../descriptors.js';
import cylinderGLSL from './cylinder.glsl?raw';

import hyperbolic from './hyperbolic.glsl?raw';
import spherical from './spherical.glsl?raw';

// The perpendicular foot on the axis lies between the caps. Follow the
// axis to that foot, then travel at most radius to the wall.
const cylinderBall: MarchBound = {
    type: 'sphere',
    values: v => ({ center: v.center, radius: Number(v.radius) + Number(v.halfHeight) }),
};

export const cylinderDescriptor: PrimitiveDescriptor = {
    type: 'cylinder',
    params: [
        { name: 'center', kind: 'point', shape: 'vec3', required: false, default: [0, 0, 0] },
        { name: 'radius', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'halfHeight', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    ...charted(cylinderGLSL, chart, {
        hyperbolic: { glsl: hyperbolic, marchBound: cylinderBall },
        spherical: { glsl: spherical, marchBound: cylinderBall },
    }),
    intrinsicSdfOnly: true,
    provides: { sdf: true, analytic: true },
    // The march bound (impl-plan-sdf-as-shape §2.2): its own analytic form bounds it
    // exactly, so a marched arm is confined to precisely this shape's interval.
    marchBound: 'self',
    similarityClosed: false,   // canonical y-axis, no axis row (orientation-is-placement): R cannot fold
    bounds(v) {
        const c = (v.center as number[] | undefined) ?? [0, 0, 0];
        const r = v.radius as number, h = v.halfHeight as number;
        return { min: [c[0] - r, c[1] - h, c[2] - r], max: [c[0] + r, c[1] + h, c[2] + r] };
    },
};
