import type { Vec3 } from '../../../compiler/types.js';

// Scene positions are exponential coordinates at the identity quaternion.
// The renderer keeps the full unit quaternion, including the sign of w.
export type SphericalPoint = [number, number, number, number];

export function sphericalPoint(v: Vec3): SphericalPoint {
    const t = Math.hypot(...v);
    const s = t === 0 ? 1 : Math.sin(t) / t;
    return [s * v[0], s * v[1], s * v[2], Math.cos(t)];
}

// Imaginary part of conjugate(p) q in the left-invariant frame.
export function sphericalRelative(from: Vec3, to: Vec3): Vec3 {
    return sphericalRelativeEmbedded(sphericalPoint(from), sphericalPoint(to));
}

export function sphericalRelativeEmbedded([x, y, z, w]: SphericalPoint, [a, b, c, d]: SphericalPoint): Vec3 {
    return [w*a - d*x - y*c + z*b, w*b - d*y - z*a + x*c, w*c - d*z - x*b + y*a];
}

// Along exp(t u) the left-frame coefficients of a parallel vector rotate
// by -t around u. Apply Rodrigues' formula to a reference axis at the pole.
export function sphericalTransportFromOrigin(position: Vec3, axis: Vec3): Vec3 {
    const t = Math.hypot(...position);
    if (t === 0) return axis;
    const [x, y, z] = position.map(a => a / t);
    const [a, b, c] = axis;
    const C = Math.cos(t), S = Math.sin(t);
    const k = (1 - C) * (x * a + y * b + z * c);
    return [
        C * a - S * (y * c - z * b) + k * x,
        C * b - S * (z * a - x * c) + k * y,
        C * c - S * (x * b - y * a) + k * z,
    ];
}
