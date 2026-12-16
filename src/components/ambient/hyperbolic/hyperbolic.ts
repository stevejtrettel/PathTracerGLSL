import { quatRotate, quatNormalize } from '../../geometry/similarity.js';
import type { Vec3 } from '../../../compiler/types.js';

/** Exponential coordinates at the pole → spatial part of the hyperboloid point. */
export function hyperbolicPoint(v: Vec3): Vec3 {
    const r = Math.hypot(...v);
    const s = Math.sinh(r);
    return r === 0 ? [0, 0, 0] : v.map(x => x * s / r) as Vec3;
}

/** Import an existing hyperboloid construction into scene coordinates. */
export function fromHyperboloid(x: Vec3): Vec3 {
    const s = Math.hypot(...x);
    const r = Math.asinh(s);
    return s === 0 ? [0, 0, 0] : x.map(a => a * r / s) as Vec3;
}

/** Spatial part of the inverse boost applied to Y. Its normalization
 * gives the look-at direction in the camera's orthonormal tangent frame. */
export function relativePosition(from: Vec3, to: Vec3): Vec3 {
    return hyperbolicRelative(hyperbolicPoint(from), hyperbolicPoint(to));
}

/** Both inputs are already embedded spatial coordinates. */
export function hyperbolicRelative(x: Vec3, y: Vec3): Vec3 {
    // The inverse boost is the same map with negated spatial anchor.
    return boostPoint([-x[0], -x[1], -x[2]], y);
}

/** Poincaré radius tanh(d/2) and Klein radius tanh(d) → scene distance d. */
function fromBall(p: Vec3, factor: number): Vec3 {
    const r = Math.hypot(...p);
    if (!(r < 1)) throw new Error('A ball point must have norm strictly below 1.');
    const scale = r === 0 ? factor : factor * Math.atanh(r) / r;
    return p.map(x => x * scale) as Vec3;
}

export function fromPoincareBall(p: Vec3): Vec3 { return fromBall(p, 2); }
export function fromKleinBall(p: Vec3): Vec3 { return fromBall(p, 1); }

/** CPU counterpart of ambient_parallel_transport between boost frames.
 * The rotation quaternion is proportional to (cross(y,x), denominator). */
export function hyperbolicTransport(v: Vec3, x: Vec3, y: Vec3): Vec3 {
    // Expand the denominator as 1 + X.w + Y.w + cosh(distance).
    // This stays positive even when the time product rounds to dot(x,y).
    const w = 1 + Math.hypot(1, ...x) + Math.hypot(1, ...y) + Math.hypot(1, ...hyperbolicRelative(x, y));
    return quatRotate(quatNormalize([
        y[1]*x[2] - y[2]*x[1], y[2]*x[0] - y[0]*x[2], y[0]*x[1] - y[1]*x[0], w,
    ]), v);
}

/** Apply the Lorentz boost carrying the pole to the embedded anchor. */
export function boostPoint([a, b, c]: Vec3, [x, y, z]: Vec3): Vec3 {
    if (x === -a && y === -b && z === -c) return [0, 0, 0];
    const dot = a*x + b*y + c*z;
    const w = Math.hypot(1, a, b, c), t = Math.hypot(1, x, y, z);
    if (dot >= 0) {
        const factor = t + dot / (1 + w);
        return [x + a*factor, y + b*factor, z + c*factor];
    }
    // On an inward step the axial component w*h + r*t can subtract two
    // enormous numbers. Use w-r = 1/(w+r) and t+h = (1+|perp|²)/(t-h).
    const r = Math.hypot(a, b, c);
    const nx = a/r, ny = b/r, nz = c/r;
    const h = nx*x + ny*y + nz*z;
    // Near cancellation project the small difference instead. Its
    // perpendicular part is unchanged and its axial component is h+r.
    const dx = x+a, dy = y+b, dz = z+c;
    const near = Math.hypot(dx, dy, dz) < Math.hypot(x, y, z);
    const k = near ? nx*dx + ny*dy + nz*dz : h;
    const u = (near ? dx : x) - k*nx;
    const v = (near ? dy : y) - k*ny;
    const s = (near ? dz : z) - k*nz;
    const perp2 = u*u + v*v + s*s;
    const tPlusH = (1 + perp2)/(t-h);
    // w*(h+r) + r*(t-w), rationalizing t-w for nearby points.
    const axial = near
        ? (k*(1 + t/(w+r) + r*tPlusH) + r*perp2)/(w+t)
        : h/(w+r) + r*tPlusH;
    return [u + nx*axial, v + ny*axial, s + nz*axial];
}
