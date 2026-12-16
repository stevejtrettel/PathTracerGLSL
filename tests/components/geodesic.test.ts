import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../src/compiler/types.js';
import {
    distance, embeddedPosition, expMap, frameFromTangents, logMap, parallelTransport, point, shortestSegment, tangent,
    type Point, type Tangent,
} from '../../src/components/ambient/constructions/geodesic.js';
import { AMBIENT_SPACES, frameCoordinates, framePoint, framePosition, intrinsicFrame } from '../../src/components/ambient/index.js';

function close(actual: number[], expected: number[], precision = 12) {
    expect(actual.length).toBe(expected.length);
    actual.forEach((x, i) => expect(x).toBeCloseTo(expected[i], precision));
}

// Independent oracle in R⁴ or Minkowski space. Lift a coefficient vector
// to a derivative of the embedded position, then rotate/boost the two-plane
// spanned by the initial position and velocity. Its complement stays fixed.
function lift({ base, vector: [a, b, c] }: Tangent) {
    const [x, y, z] = base[embeddedPosition];
    const dot = x*a + y*b + z*c;
    if (base.space === 'spherical') {
        const w = base[embeddedPosition][3];
        return [w*a + y*c - z*b, w*b + z*a - x*c, w*c + x*b - y*a, -dot];
    }
    const k = dot / (1 + Math.hypot(1, x, y, z));
    return [a + k*x, b + k*y, c + k*z, dot];
}

function embedded(p: Point) {
    return p.space === 'spherical' ? p[embeddedPosition] : [...p[embeddedPosition], Math.hypot(1, ...p[embeddedPosition])];
}

const pole: Vec3 = [0, 0, 0];
const a: Vec3 = [0.4, -0.3, 0.2];
const b: Vec3 = [-0.2, 0.55, 0.7];
const ref: Vec3 = [0.5, -0.9, 1.3];

for (const space of ['euclidean', 'hyperbolic', 'spherical'] as const) describe(space, () => {
    const p = point(space, a), q = point(space, b);
    const v = tangent(p, ref);

    it('measures the closing edge by the right triangle law', () => {
        const x = 0.55, y = 0.73;
        const expected = {
            euclidean: Math.hypot(x, y),
            hyperbolic: Math.acosh(Math.cosh(x) * Math.cosh(y)),
            spherical: Math.acos(Math.cos(x) * Math.cos(y)),
        };
        expect(distance(point(space, [x, 0, 0]), point(space, [0, y, 0]))).toBeCloseTo(expected[space], 13);
    });

    it('handles zero, tiny and off-pole displacements', () => {
        expect(distance(p, p)).toBe(0);
        close(logMap(p, p).vector, pole);
        close(expMap(logMap(p, p))[embeddedPosition], p[embeddedPosition]);
        close(parallelTransport(v, logMap(p, p)).vector, ref);
        expect(() => shortestSegment(p, p)).toThrow(/distinct/);
        const tiny = tangent(p, [1e-10, -3e-10, 2e-10]);
        close(logMap(p, expMap(tiny)).vector, tiny.vector, 14);
        close(expMap(logMap(p, q))[embeddedPosition], q[embeddedPosition]);
        close(logMap(p, expMap(v)).vector, ref);
        expect(distance(q, p)).toBeCloseTo(distance(p, q), 13);
    });

    it('samples by arc length and preserves the exact endpoint bases', () => {
        const edge = shortestSegment(p, q), back = shortestSegment(q, p);
        expect(edge.at(0).base).toBe(p);
        expect(edge.at(edge.length).base).toBe(q);
        expect(() => edge.at(-0.1)).toThrow(/outside/);
        expect(() => edge.at(NaN)).toThrow(/outside/);
        expect(() => edge.at(edge.length + 0.1)).toThrow(/outside/);
        for (const f of [0.1, 0.5, 0.87]) {
            const s = edge.length * f;
            const forward = edge.at(s), reverse = back.at(back.length * (1 - f));
            close(forward.base[embeddedPosition], reverse.base[embeddedPosition]);
            close(forward.vector, reverse.vector.map(x => -x));
            expect(Math.hypot(...forward.vector)).toBeCloseTo(1, 13);
            expect(distance(p, forward.base)).toBeCloseTo(s, 13);
            const carried = edge.transport(v, s);
            expect(Math.hypot(...carried.vector)).toBeCloseTo(Math.hypot(...ref), 13);
            close(shortestSegment(forward.base, q).transport(carried).vector, edge.transport(v).vector);
        }
        close(back.transport(edge.transport(v)).vector, ref);
    });

    it('places local ±Y cap centres on the endpoints after conversion to a scene pose', () => {
        const edge = shortestSegment(p, q), h = edge.length / 2;
        const frame = frameFromTangents(edge.at(h), edge.transport(v, h));
        const g = frameCoordinates(frame);
        const placed = intrinsicFrame(AMBIENT_SPACES[space], g.translation, g.rotation);
        close(framePoint(placed, point(space, [0, -h, 0])[embeddedPosition]), p[embeddedPosition]);
        close(framePoint(placed, point(space, [0, h, 0])[embeddedPosition]), q[embeddedPosition]);
        const [x, y, z] = frame.axes;
        close([x[1]*y[2]-x[2]*y[1], x[2]*y[0]-x[0]*y[2], x[0]*y[1]-x[1]*y[0]], z);
        expect(z.reduce((d, n, i) => d + n*edge.transport(v, h).vector[i], 0)).toBeGreaterThan(0);
    });

    it('maps local scene coordinates along a frame axis at an arbitrary point', () => {
        const forward = shortestSegment(p, q).at(0);
        const frame = frameFromTangents(forward, v);
        const world = framePosition(frame, [0, 0.31, 0]);
        close(point(space, world)[embeddedPosition], shortestSegment(p, q).at(0.31).base[embeddedPosition]);
        close(framePosition(frame, pole), a);
    });

    it('rejects misplaced and degenerate references', () => {
        expect(() => frameFromTangents(v, tangent(q, ref))).toThrow(/base/);
        expect(() => parallelTransport(v, logMap(q, p))).toThrow(/base/);
        expect(() => frameFromTangents(v, tangent(p, [-1, 1.8, -2.6]))).toThrow(/parallel/);
        expect(() => frameFromTangents(tangent(p, pole), v)).toThrow(/zero/);
        expect(() => point(space, [0, 0, Infinity])).toThrow(/finite/);
        expect(() => tangent(p, [NaN, 0, 0])).toThrow(/finite/);
    });

    if (space === 'euclidean') {
        it('uses ordinary vector addition and translation', () => {
            close(expMap(v)[embeddedPosition], a.map((x, i) => x + ref[i]));
            close(shortestSegment(p, q).transport(v).vector, ref);
        });
    } else {
        it('agrees with 4D geodesic flow and parallel transport', () => {
            const d = tangent(p, [0.6, 0, -0.8]);
            const P = embedded(p), D = lift(d), V = lift(v);
            const along = 0.6*ref[0] - 0.8*ref[2];
            for (const t of [-0.7, 0.3, 1.6, Math.PI, 4.2]) {
                const step = tangent(p, [0.6*t, 0, -0.8*t]);
                const C = space === 'spherical' ? Math.cos(t) : Math.cosh(t);
                const S = space === 'spherical' ? Math.sin(t) : Math.sinh(t);
                const sign = space === 'spherical' ? -1 : 1;
                const carried = parallelTransport(v, step);
                close(embedded(carried.base), P.map((x, i) => C*x + S*D[i]), 11);
                close(lift(carried), V.map((x, i) => x + along*(sign*S*P[i] + (C-1)*D[i])), 11);
            }
        });
    }
});

it('distinguishes distance from the choice of route at spherical antipodes', () => {
    const p = point('spherical', pole), q = point('spherical', [Math.PI, 0, 0]);
    expect(distance(p, q)).toBe(Math.PI);
    expect(() => logMap(p, q)).toThrow(/Antipodal/);
    expect(() => shortestSegment(p, q)).toThrow(/Antipodal/);
    const v = tangent(p, [1, 0, 0]);
    const x = parallelTransport(v, tangent(p, [Math.PI, 0, 0]));
    const y = parallelTransport(v, tangent(p, [0, Math.PI, 0]));
    close(x.base[embeddedPosition], y.base[embeddedPosition]);
    close(x.vector, [1, 0, 0]);
    close(y.vector, [-1, 0, 0]);
    const near = point('spherical', [0, Math.PI - 1e-10, 0]);
    close(logMap(p, near).vector, [0, Math.PI - 1e-10, 0]);
});

it('does not confuse equal-looking triples from different spaces', () => {
    const p = point('euclidean', pole), q = point('hyperbolic', pole);
    expect(() => distance(p, q)).toThrow(/different spaces/);
    expect(() => frameFromTangents(tangent(p, a), tangent(q, b))).toThrow(/base/);
});

it('keeps long inward H³ steps accurate near the pole', () => {
    const p = point('hyperbolic', [20, 0, 0]);
    for (const x of [-0.25, 0, 0.25]) {
        const end = expMap(tangent(p, [x - 20, 0, 0]));
        close(end[embeddedPosition], [Math.sinh(x), 0, 0]);
    }
});

it('accumulates a quarter turn of holonomy around the spherical octant', () => {
    const o = point('spherical', pole);
    const x = point('spherical', [Math.PI / 2, 0, 0]);
    const y = point('spherical', [0, Math.PI / 2, 0]);
    let v = tangent(o, [1, 0, 0]);
    for (const end of [x, y, o]) v = shortestSegment(v.base, end).transport(v);
    close(v.vector, [0, 1, 0]);
});

it('resolves short radial H³ segments far from the pole in both directions', () => {
    for (const r of [8, 15, 20, 24]) {
        const p = point('hyperbolic', [r, 0, 0]);
        const q = point('hyperbolic', [r - 1, 0, 0]);
        expect(distance(p, q)).toBeCloseTo(1, 13);
        expect(distance(q, p)).toBeCloseTo(1, 13);
        close(logMap(p, q).vector, [-1, 0, 0]);
        close(shortestSegment(p, q).transport(tangent(p, ref)).vector, ref);
    }
});

it('returns the principal scene position when a local S³ step crosses the antipode', () => {
    const p = point('spherical', [0, Math.PI - 0.1, 0]);
    const frame = frameFromTangents(tangent(p, [0, 1, 0]), tangent(p, [0, 0, 1]));
    close(framePosition(frame, [0, 0.3, 0]), [0, 0.2 - Math.PI, 0]);
});
