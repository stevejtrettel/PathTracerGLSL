// components/math/quat.ts
// Leaf quaternion and rotation algebra (Hamilton convention: q = [x, y, z, w]).
// Shared by ambient spaces and Euclidean similarity transforms without circular imports.

export type Vec3Tuple = [number, number, number];

/** Unit quaternion [x, y, z, w]. */
export type Quat = [number, number, number, number];

export const IDENTITY_QUAT: Quat = [0, 0, 0, 1];

/** Below this norm a quaternion has no rotation to normalize to. */
export const QUAT_DEGENERATE_NORM = 1e-6;

/** Below this length a rotation axis has no direction. */
export const AXIS_DEGENERATE_LENGTH = 1e-8;

export type QuaternionProblem = 'not-four-finite-numbers' | 'degenerate';

/** Why `q` is not a usable rotation quaternion, or null. */
export function quaternionProblem(q: unknown): QuaternionProblem | null {
    if (!Array.isArray(q) || q.length !== 4 || q.some((c) => typeof c !== 'number' || !Number.isFinite(c))) {
        return 'not-four-finite-numbers';
    }
    return Math.hypot(q[0], q[1], q[2], q[3]) < QUAT_DEGENERATE_NORM ? 'degenerate' : null;
}

export function quatMultiply(a: Quat, b: Quat): Quat {
    const [ax, ay, az, aw] = a;
    const [bx, by, bz, bw] = b;
    return [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ];
}

/** Conjugate = inverse for unit quaternions. */
export function quatConjugate(q: Quat): Quat {
    return [-q[0], -q[1], -q[2], q[3]];
}

export function quatNormalize(q: Quat): Quat {
    const len = Math.hypot(q[0], q[1], q[2], q[3]);
    return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

/** Axis-angle (radians) -> unit quaternion. The axis need not be unit. */
export function quatFromAxisAngle(axis: Vec3Tuple, angle: number): Quat {
    const len = Math.hypot(axis[0], axis[1], axis[2]);
    const half = angle / 2;
    const s = Math.sin(half) / len;
    return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)];
}

/** Rotate a vector by a unit quaternion (no translation, no scale). */
export function quatRotate(q: Quat, v: Vec3Tuple): Vec3Tuple {
    const [qx, qy, qz, qw] = q;
    const tx = 2 * (qy * v[2] - qz * v[1]);
    const ty = 2 * (qz * v[0] - qx * v[2]);
    const tz = 2 * (qx * v[1] - qy * v[0]);
    return [
        v[0] + qw * tx + qy * tz - qz * ty,
        v[1] + qw * ty + qz * tx - qx * tz,
        v[2] + qw * tz + qx * ty - qy * tx,
    ];
}

/** Column-major 3x3 rotation matrix of a unit quaternion (GLSL mat3 constructor order). */
export function quatToMat3(q: Quat): number[] {
    const [x, y, z, w] = q;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    return [
        1 - (yy + zz), xy + wz, xz - wy,
        xy - wz, 1 - (xx + zz), yz + wx,
        xz + wy, yz - wx, 1 - (xx + yy),
    ];
}

/** Recover a unit quaternion from right-handed orthonormal columns. */
export function quatFromAxes([x, y, z]: [Vec3Tuple, Vec3Tuple, Vec3Tuple]): Quat {
    const trace = x[0] + y[1] + z[2];
    if (trace > 0) return quatNormalize([y[2] - z[1], z[0] - x[2], x[1] - y[0], 1 + trace]);
    if (x[0] >= y[1] && x[0] >= z[2]) {
        return quatNormalize([1 + 2 * x[0] - trace, x[1] + y[0], x[2] + z[0], y[2] - z[1]]);
    }
    if (y[1] >= z[2]) return quatNormalize([x[1] + y[0], 1 + 2 * y[1] - trace, y[2] + z[1], z[0] - x[2]]);
    return quatNormalize([x[2] + z[0], y[2] + z[1], 1 + 2 * z[2] - trace, x[1] - y[0]]);
}
