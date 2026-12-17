// Float32 twins of the H³ GLSL operations in components/ambient/hyperbolic/hyperbolic.glsl
// and components/intersection/mesh/hyperbolic.glsl, verified against double-precision
// hyperbolicRelative / hyperbolicTransport and exact Lorentz identities up to large radius.

import { describe, expect, it } from 'vitest';
import {
    hyperbolicPoint,
    hyperbolicRelative,
    hyperbolicTransport,
} from '../../src/components/ambient/hyperbolic/hyperbolic.js';
import type { Vec3 } from '../../src/compiler/types.js';

const f = Math.fround;
const v3 = (x: number, y: number, z: number): Vec3 => [f(x), f(y), f(z)];
const add = (a: Vec3, b: Vec3): Vec3 => v3(a[0] + b[0], a[1] + b[1], a[2] + b[2]);
const sub = (a: Vec3, b: Vec3): Vec3 => v3(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mul = (a: Vec3, s: number): Vec3 => v3(a[0] * s, a[1] * s, a[2] * s);
const dot = (a: Vec3, b: Vec3): number => f(f(a[0] * b[0]) + f(a[1] * b[1]) + f(a[2] * b[2]));
const cross = (a: Vec3, b: Vec3): Vec3 => v3(
    f(a[1] * b[2]) - f(a[2] * b[1]),
    f(a[2] * b[0]) - f(a[0] * b[2]),
    f(a[0] * b[1]) - f(a[1] * b[0]),
);
const len = (a: Vec3): number => f(Math.sqrt(dot(a, a)));
const norm = (a: Vec3): Vec3 => { const l = len(a); return v3(a[0] / l, a[1] / l, a[2] / l); };

const FP_UNCERTAINTY_REL = f(256 * 2 ** -23);
const FP_UNCERTAINTY_ABS = f(2 ** -16);

function h3TimeF32(x: Vec3): number {
    return f(Math.sqrt(f(1.0 + dot(x, x))));
}

function fpUncertaintyF32(p: Vec3): number {
    return f(Math.max(FP_UNCERTAINTY_ABS, f(FP_UNCERTAINTY_REL * Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])))));
}

function spawnEpsFpF32(p: Vec3, n: Vec3): number {
    const c = cross(p, n);
    const err = f(fpUncertaintyF32(p) * f(f(Math.sqrt(f(1.0 + dot(c, c)))) / h3TimeF32(p)));
    return f(Math.max(FP_UNCERTAINTY_ABS, f(Math.asinh(err))));
}

function h3RelativeF32(x: Vec3, y: Vec3): Vec3 {
    const d = sub(y, x);
    if (dot(d, d) === 0) return [0, 0, 0];
    const xy = dot(x, y);
    const w = h3TimeF32(x);
    const t = h3TimeF32(y);
    if (xy <= 0) {
        return sub(y, mul(x, f(t - f(xy / f(1.0 + w)))));
    }
    const r = len(x);
    const dir = v3(x[0] / r, x[1] / r, x[2] / r);
    const yh = f(xy / r);
    const near = dot(d, d) < dot(y, y);
    const kd = near ? dot(dir, d) : yh;
    const u = sub(near ? d : y, mul(dir, kd));
    const perp2 = dot(u, u);
    const tMinusYpar = f(f(1.0 + perp2) / f(t + yh));
    const axial = near
        ? f(f(f(kd * f(f(1.0 + f(t / f(w + r))) + f(r * tMinusYpar))) - f(r * perp2)) / f(w + t))
        : f(f(yh / f(w + r)) - f(r * tMinusYpar));
    return add(u, mul(dir, axial));
}

function parallelTransportF32(v: Vec3, x: Vec3, y: Vec3): Vec3 {
    const denom = f(f(f(1.0 + h3TimeF32(x)) + h3TimeF32(y)) + h3TimeF32(h3RelativeF32(x, y)));
    const cr = cross(sub(y, x), x);
    const k = v3(cr[0] / denom, cr[1] / denom, cr[2] / denom);
    const scale = f(2.0 / f(1.0 + dot(k, k)));
    return add(v, mul(cross(k, add(v, cross(k, v))), scale));
}

function meshChartRayF32(origin: Vec3, dir: Vec3, c: Vec3, limit: number) {
    const x = h3RelativeF32(c, origin);
    const w = h3TimeF32(x);
    const u = parallelTransportF32(dir, origin, c);
    const r2 = dot(x, x);
    const r = f(Math.sqrt(r2));
    const xu = dot(x, u);
    const uPerp = r > 0 ? sub(u, mul(x, f(xu / r2))) : u;
    const ro = v3(x[0] / w, x[1] / w, x[2] / w);
    const rd = add(u, mul(uPerp, f(r2 / f(w + 1.0))));
    const tl = limit >= 10 ? 1.0 : f(Math.tanh(limit));
    const oneMinusTl = limit >= 10 ? 0.0 : f(2.0 / f(f(Math.exp(f(2.0 * limit))) + 1.0));
    let denom: number;
    if (xu >= 0) {
        denom = f(w + f(xu * tl));
    } else {
        const cosIn = f(-xu / r);
        denom = f(f(1.0 / f(w + r)) + f(r * f(oneMinusTl + f(tl * f(dot(uPerp, uPerp) / f(1.0 + cosIn))))));
    }
    const bound = f(tl / f(w * Math.max(denom, 1e-10)));
    return { ro, rd, bound };
}

function meshChartNormalF32(c: Vec3, p: Vec3, z: Vec3, n: Vec3): Vec3 {
    const k = f(dot(n, z) / f(1.0 + f(Math.sqrt(Math.max(f(1.0 - dot(z, z)), 0.0)))));
    const localN = norm(sub(n, mul(z, k)));
    return parallelTransportF32(localN, c, p);
}

describe('H³ far-range float32 numerics', () => {
    it('h3_relative stays accurate on inward steps through r = 10..15', () => {
        for (const [rx, ry] of [[10, 9.5], [10, 2], [12, 11.5], [15, 14.5]]) {
            const x = hyperbolicPoint([rx, 0, 0]).map(f) as Vec3;
            const y = hyperbolicPoint([ry, 0, 0]).map(f) as Vec3;
            const got = h3RelativeF32(x, y);
            const expected = hyperbolicRelative(x, y);
            const err = Math.hypot(got[0] - expected[0], got[1] - expected[1], got[2] - expected[2]);
            const scale = Math.max(1, Math.hypot(...expected));
            expect(err / scale).toBeLessThan(1e-5);
        }
    });

    it('ambient_parallel_transport stays unit-preserving and matches CPU twin at r = 10', () => {
        const x = hyperbolicPoint([7, 7, 0]).map(f) as Vec3;
        const y = hyperbolicPoint([6.8, 7.1, 0.2]).map(f) as Vec3;
        const v = norm(v3(0.3, -0.7, 0.6));
        const got = parallelTransportF32(v, x, y);
        const expected = hyperbolicTransport(v, x, y);
        expect(Math.hypot(got[0] - expected[0], got[1] - expected[1], got[2] - expected[2])).toBeLessThan(1e-5);
        expect(Math.abs(Math.hypot(...got) - 1)).toBeLessThan(1e-5);
    });

    it('Klein mesh_chart_ray avoids O(e^{2r}) cancellation on inward rays at r = 10', () => {
        const origin = hyperbolicPoint([10, 0, 0]).map(f) as Vec3;
        const { ro, rd, bound } = meshChartRayF32(origin, v3(-1, 0, 0), [0, 0, 0], 1000);
        expect(ro[0]).toBeCloseTo(Math.tanh(10), 5);
        expect(rd[0]).toBeCloseTo(-1, 5);
        expect(Math.hypot(rd[1], rd[2])).toBeLessThan(1e-6);
        // Far Klein boundary from +tanh(10) along -x lies at distance 1 + tanh(10) ≈ 2.
        expect(bound).toBeCloseTo(1 + Math.tanh(10), 4);
    });

    it('Klein mesh_chart_normal stays accurate for a mesh placed at r = 10', () => {
        const c = hyperbolicPoint([10, 0, 0]).map(f) as Vec3;
        const n = meshChartNormalF32(c, c, [0, 0, 0], [1, 0, 0]);
        expect(n[0]).toBeCloseTo(1, 5);
        expect(Math.hypot(n[1], n[2])).toBeLessThan(1e-6);
    });

    it('spawn_eps_fp keeps radial offsets at FP_UNCERTAINTY_REL and prevents cosh overflow', () => {
        const p10 = hyperbolicPoint([10, 0, 0]).map(f) as Vec3;
        const p17 = hyperbolicPoint([17, 0, 0]).map(f) as Vec3;
        expect(spawnEpsFpF32(p10, [1, 0, 0])).toBeCloseTo(FP_UNCERTAINTY_REL, 6);
        expect(spawnEpsFpF32(p17, [1, 0, 0])).toBeCloseTo(FP_UNCERTAINTY_REL, 6);
        const epsTransverse17 = spawnEpsFpF32(p17, [0, 1, 0]);
        expect(Number.isFinite(Math.cosh(epsTransverse17))).toBe(true);
        expect(epsTransverse17).toBeLessThan(10);
    });
});
