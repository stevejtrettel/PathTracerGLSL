// draine.test.ts — the Draine occupant's gates, and the volume_scattering family's first
// §11.3 pdf-histogram harness (its README names HG's as "the unbuilt first customer"; the shape
// here is ggx.test.ts's, transposed to a phase function: no cosine Jacobian, full sphere).
//
// THE TWIN. These are TS transcriptions of draine.glsl, line for line, and the point of that is
// the FOUR EXACT EQUIVALENCES they let us assert. Draine contains two occupants already in the
// suite as parameter points, so most of this file checks new code against code that has been
// carrying witnesses for a year, rather than against my own arithmetic:
//
//   eval  α = 0        ≡ hg          eval  g = 0, α = 1  ≡ rayleigh
//   sample α = 0       ≡ hg's exact inverse (bit-identical expression)
//   sample g = 0, α = 1 ≡ rayleigh's Cardano root (bit-identical expression)
//
// Plus the statistical gate that no equivalence can give: a χ² histogram of the sampler against
// the density at parameter points that are NOT any existing occupant.

import { describe, it, expect } from 'vitest';

// ── The twin (draine.glsl, transcribed) ───────────────────────────────────────────────────────

const PI = Math.PI;

/** φ_{α,g}(u) per unit solid angle. u = cos(deflection) from the propagation direction. */
function draineEval(u: number, g: number, a: number): number {
    const d = 1 + g * g - 2 * g * u;
    const lobe = (1 - g * g) / (4 * PI * d * Math.sqrt(Math.max(d, 1e-8)));
    return (lobe * (1 + a * u * u)) / (1 + (a * (1 + 2 * g * g)) / 3);
}

const CBRT2 = 1.2599210498948732;

function draineSampleCos(xi: number, g: number, a: number): number {
    if (a < 1e-6) {
        if (Math.abs(g) < 1e-3) return 1 - 2 * xi;
        const sq = (1 - g * g) / (1 - g + 2 * g * xi);
        return (1 + g * g - sq * sq) / (2 * g);
    }
    if (Math.abs(g) < 1e-3) {
        const p = 3 / a;
        const q = (p + 1) - xi * (2 * p + 2);
        const h = -0.5 * q;
        const D = Math.sqrt(h * h + (p * p * p) / 27);
        return Math.min(1, Math.max(-1, Math.cbrt(h + D) - Math.cbrt(D - h)));
    }
    const g2 = g * g, g3 = g * g2, g4 = g2 * g2, g6 = g2 * g4;
    const pgp1_2 = (1 + g2) * (1 + g2);
    const T1a = -a + a * g4;
    const T1a3 = T1a * T1a * T1a;
    const T2 = -1296 * (-1 + g2) * (a - a * g2) * T1a * (4 * g2 + a * pgp1_2);
    const T3 = 3 * g2 * (1 + g * (-1 + 2 * xi)) + a * (2 + g2 + g3 * (1 + 2 * g2) * (-1 + 2 * xi));
    const T4a = 432 * T1a3 + T2 + 432 * (a - a * g2) * T3 * T3;
    const T4b = -144 * a * g2 + 288 * a * g4 - 144 * a * g6;
    const T4b3 = T4b * T4b * T4b;
    const radicand = -4 * T4b3 + T4a * T4a;
    const root = Math.sqrt(Math.max(radicand, 0));
    const T4 = T4a > 0 ? T4a + root : (-4 * T4b3) / (root - T4a);
    const T4p3 = Math.pow(Math.max(T4, 1e-30), 1 / 3);
    const T6 = (2 * T1a + (48 * CBRT2 * (-(a * g2) + 2 * a * g4 - a * g6)) / T4p3
        + T4p3 / (3 * CBRT2)) / (a - a * g2);
    const T5 = 6 * (1 + g2) + T6;
    const sqrtT5 = Math.sqrt(Math.max(T5, 1e-30));
    const inner = 6 * (1 + g2) - (8 * T3) / (a * (-1 + g2) * sqrtT5) - T6;
    const s = -0.5 * sqrtT5 + 0.5 * Math.sqrt(Math.max(inner, 0));
    return Math.min(1, Math.max(-1, (1 + g2 - s * s) / (2 * g)));
}

/** The two occupants Draine contains, transcribed from hg.glsl / rayleigh.glsl. */
function hgEval(u: number, g: number): number {
    const d = 1 + g * g - 2 * g * u;
    return (1 - g * g) / (4 * PI * d * Math.sqrt(d));
}
function hgSampleCos(xi: number, g: number): number {
    if (Math.abs(g) < 1e-3) return 1 - 2 * xi;
    const sq = (1 - g * g) / (1 - g + 2 * g * xi);
    return (1 + g * g - sq * sq) / (2 * g);
}
function rayleighEval(u: number): number { return (3 / (16 * PI)) * (1 + u * u); }
function rayleighSampleCos(xi: number): number {
    const u = 4 * xi - 2;
    const D = Math.sqrt(u * u + 1);
    return Math.min(1, Math.max(-1, Math.pow(u + D, 1 / 3) - Math.pow(D - u, 1 / 3)));
}

const US = [-1, -0.9, -0.5, -0.1, 0, 0.1, 0.5, 0.9, 1];
const GS = [-0.8, -0.4, -0.05, 0, 0.05, 0.4, 0.8, 0.95];
const ALPHAS = [0, 0.5, 1, 3, 12, 37];      // the fog fit reaches α ≈ 37 at large droplets

// ── Containment: the sharpest gates in the file ───────────────────────────────────────────────

describe('Draine contains the occupants we already ship', () => {
    it('α = 0 IS Henyey–Greenstein (eval)', () => {
        for (const g of GS) for (const u of US) {
            expect(draineEval(u, g, 0), `g=${g} u=${u}`).toBeCloseTo(hgEval(u, g), 12);
        }
    });

    it('g = 0, α = 1 IS Rayleigh (eval)', () => {
        for (const u of US) expect(draineEval(u, 0, 1)).toBeCloseTo(rayleighEval(u), 14);
    });

    // Bit-identical, not merely close: branch 1 is written to be hg.glsl's expression, so a draine
    // medium at α = 0 walks the same path as an hg medium given the same sample stream.
    it('α = 0 sampling is BIT-IDENTICAL to hg', () => {
        for (const g of GS) for (let i = 0; i <= 64; i++) {
            const xi = i / 64;
            expect(draineSampleCos(xi, g, 0)).toBe(hgSampleCos(xi, g));
        }
    });

    it('g = 0, α = 1 sampling reproduces rayleigh exactly', () => {
        for (let i = 0; i <= 64; i++) {
            const xi = i / 64;
            expect(draineSampleCos(xi, 0, 1)).toBeCloseTo(rayleighSampleCos(xi), 12);
        }
    });

    it('α = 1 IS Cornette–Shanks', () => {
        // CS: (3/8π)·(1−g²)/(2+g²)·(1+u²)/(1+g²−2gu)^1.5 — an independent spelling of the same
        // function, so this catches a normalization slip that the α = 0 gate cannot see.
        const cs = (u: number, g: number) =>
            ((3 / (8 * PI)) * ((1 - g * g) / (2 + g * g)) * (1 + u * u))
            / Math.pow(1 + g * g - 2 * g * u, 1.5);
        for (const g of GS) for (const u of US) {
            expect(draineEval(u, g, 1), `g=${g} u=${u}`).toBeCloseTo(cs(u, g), 12);
        }
    });
});

// ── The density is a density ──────────────────────────────────────────────────────────────────

describe('draine_eval', () => {
    it('integrates to 1 over the sphere at every parameter point', () => {
        const N = 400_000;
        for (const g of GS) for (const a of ALPHAS) {
            let sum = 0;
            for (let i = 0; i < N; i++) sum += draineEval(-1 + (2 * (i + 0.5)) / N, g, a);
            expect((sum * 4 * PI) / N, `g=${g} α=${a}`).toBeCloseTo(1, 3);
        }
    });

    it('is non-negative, and peaks forward for g > 0', () => {
        for (const g of GS) for (const a of ALPHAS) for (const u of US) {
            expect(draineEval(u, g, a)).toBeGreaterThanOrEqual(0);
        }
        for (const a of ALPHAS) expect(draineEval(1, 0.8, a)).toBeGreaterThan(draineEval(-1, 0.8, a));
    });
});

// ── The sampler matches the density ───────────────────────────────────────────────────────────

describe('draine_sample_cos', () => {
    // ORIENTATION IS NOT PART OF THE CONTRACT, and asserting it caught a pre-existing quirk
    // rather than a bug. A sampler owes a correct DISTRIBUTION; which end of [0,1] maps to which
    // end of [−1,1] is free. hg.glsl's isotropic line is `1 − 2ξ` (ξ=0 → +1) while its exact
    // inverse is ξ=0 → −1 — the two branches of hg's OWN sampler run opposite ways. Branch 1 here
    // reproduces hg character for character on purpose (that is what makes the bit-identical gate
    // above exact), so it inherits the flip at g ≈ 0, α ≈ 0. Left alone deliberately: changing
    // hg.glsl would re-roll the sample stream of every scattering witness in the suite for no
    // correctness gain. So the gate below is bijectivity plus monotonicity in WHICHEVER direction
    // the configuration runs.
    it('maps [0,1] bijectively onto [−1,1], monotonically', () => {
        for (const g of GS) for (const a of ALPHAS) {
            const lo = draineSampleCos(0, g, a);
            const hi = draineSampleCos(1, g, a);
            const ends = [lo, hi].sort((x, y) => x - y);
            expect(ends[0], `g=${g} α=${a} lower end`).toBeCloseTo(-1, 4);
            expect(ends[1], `g=${g} α=${a} upper end`).toBeCloseTo(1, 4);

            const ascending = hi > lo;
            let prev = ascending ? -Infinity : Infinity;
            for (let i = 0; i <= 200; i++) {
                const u = draineSampleCos(i / 200, g, a);
                expect(Number.isFinite(u), `g=${g} α=${a} ξ=${i / 200}`).toBe(true);
                expect(u).toBeGreaterThanOrEqual(-1 - 1e-9);
                expect(u).toBeLessThanOrEqual(1 + 1e-9);
                if (ascending) expect(u).toBeGreaterThanOrEqual(prev - 1e-6);
                else expect(u).toBeLessThanOrEqual(prev + 1e-6);
                prev = u;
            }
        }
    });

    // The flip is confined to the one sub-branch that inherits it; everything else runs ascending.
    it('only the true-isotropic sub-branch runs descending', () => {
        for (const g of GS) for (const a of ALPHAS) {
            const ascending = draineSampleCos(1, g, a) > draineSampleCos(0, g, a);
            const isotropic = Math.abs(g) < 1e-3 && a < 1e-6;
            expect(ascending, `g=${g} α=${a}`).toBe(!isotropic);
        }
    });

    // §11.3: the histogram gate. Stratified ξ, so this measures the INVERSE CDF against the
    // density rather than a random-number generator. Parameter points deliberately away from the
    // HG and Rayleigh special cases, where the containment gates already bite.
    it('χ²: the sampled cosine follows the density (general branch)', () => {
        const BINS = 40;
        const N = 400_000;
        for (const [g, a] of [[0.5, 3], [0.8, 12], [-0.4, 1], [0.3, 37], [0.95, 0.5]] as const) {
            const hist = new Array(BINS).fill(0);
            for (let i = 0; i < N; i++) {
                const u = draineSampleCos((i + 0.5) / N, g, a);
                hist[Math.min(BINS - 1, Math.max(0, Math.floor(((u + 1) / 2) * BINS)))]++;
            }
            for (let b = 0; b < BINS; b++) {
                // Expected count = N·∫bin p(u)du, integrated adaptively (the forward peak is sharp
                // at g = 0.95, so a midpoint sample of the bin is not good enough).
                const lo = -1 + (2 * b) / BINS;
                const hi = lo + 2 / BINS;
                const SUB = 512;
                let integral = 0;
                for (let k = 0; k < SUB; k++) {
                    integral += draineEval(lo + ((hi - lo) * (k + 0.5)) / SUB, g, a);
                }
                const expected = N * integral * ((hi - lo) / SUB) * 2 * PI;
                expect(hist[b] / expected, `g=${g} α=${a} bin ${b}`).toBeCloseTo(1, 1);
            }
        }
    });

    // The declared deviation in draine.glsl: T4 is computed by the conjugate form when T4a < 0.
    // Pinned as a deviation — algebraically identical, numerically better — not a divergence.
    it('the stable T4 form equals the reference form in float64', () => {
        const referenceT4 = (xi: number, g: number, a: number) => {
            const g2 = g * g, g3 = g * g2, g4 = g2 * g2, g6 = g2 * g4;
            const pgp1_2 = (1 + g2) * (1 + g2);
            const T1a = -a + a * g4;
            const T2 = -1296 * (-1 + g2) * (a - a * g2) * T1a * (4 * g2 + a * pgp1_2);
            const T3 = 3 * g2 * (1 + g * (-1 + 2 * xi)) + a * (2 + g2 + g3 * (1 + 2 * g2) * (-1 + 2 * xi));
            const T4a = 432 * T1a * T1a * T1a + T2 + 432 * (a - a * g2) * T3 * T3;
            const T4b = -144 * a * g2 + 288 * a * g4 - 144 * a * g6;
            return T4a + Math.sqrt(-4 * T4b * T4b * T4b + T4a * T4a);
        };
        const stableT4 = (xi: number, g: number, a: number) => {
            const g2 = g * g, g3 = g * g2, g4 = g2 * g2, g6 = g2 * g4;
            const pgp1_2 = (1 + g2) * (1 + g2);
            const T1a = -a + a * g4;
            const T2 = -1296 * (-1 + g2) * (a - a * g2) * T1a * (4 * g2 + a * pgp1_2);
            const T3 = 3 * g2 * (1 + g * (-1 + 2 * xi)) + a * (2 + g2 + g3 * (1 + 2 * g2) * (-1 + 2 * xi));
            const T4a = 432 * T1a * T1a * T1a + T2 + 432 * (a - a * g2) * T3 * T3;
            const T4b = -144 * a * g2 + 288 * a * g4 - 144 * a * g6;
            const T4b3 = T4b * T4b * T4b;
            const root = Math.sqrt(-4 * T4b3 + T4a * T4a);
            return T4a > 0 ? T4a + root : (-4 * T4b3) / (root - T4a);
        };
        let sawNegativeT4a = false;
        for (const [g, a] of [[0.5, 3], [0.8, 12], [-0.4, 1], [0.95, 0.5]] as const) {
            for (let i = 0; i <= 50; i++) {
                const xi = i / 50;
                const r = referenceT4(xi, g, a);
                const s = stableT4(xi, g, a);
                expect(s / r, `g=${g} α=${a} ξ=${xi}`).toBeCloseTo(1, 9);
                if (s !== r) sawNegativeT4a = true;
            }
        }
        // If the branch never fired, the test proved nothing about it.
        expect(sawNegativeT4a).toBe(true);
    });
});
