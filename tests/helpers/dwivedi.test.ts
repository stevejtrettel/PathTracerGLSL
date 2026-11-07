// tests/helpers/dwivedi.test.ts — gates for the Dwivedi reference math and the guided walk.
//
// A REFERENCE MUST ITSELF BE GATED — the rule `halfspace.test.ts` established. This file does the
// same job for the guiding math: the eigenvalue solver against its own defining equation and its
// asymptotic limit, the fit against the solver, the samplers against their densities, and — the
// one that matters most — the guided WALK against the exact closed-form albedo, since an
// unbiasedness claim is the whole reason this technique may live in `estimator`.
//
// Sample counts are chosen so the whole file runs in a couple of seconds. The PROBE
// (`npm run probe:dwivedi`) is where the expensive, high-albedo rows live.

import { describe, it, expect } from 'vitest';
import {
    diffusionLength, diffusionLengthMinusOne, diffusionLengthFit, guidedCosinePdf,
    sampleGuidedCosine, guidedSigma, similarityReducedAlbedo, hgPdf,
} from './dwivedi.js';
import { dwivediWalk } from './dwivediWalk.js';
import { planeAlbedo } from './halfspace.js';

const ALPHAS = [0.2, 0.4, 0.6, 0.8, 0.9, 0.95, 0.99, 0.998, 0.9999];

describe('diffusionLength — the classical eigenvalue', () => {
    it('satisfies its defining equation (α·v₀/2)·ln((v₀+1)/(v₀−1)) = 1', () => {
        for (const a of ALPHAS) {
            // Evaluated in u = v₀ − 1, so the residual measures the SOLVER rather than the
            // cancellation in `v − 1` that a v₀-form check would measure at low albedo.
            const u = diffusionLengthMinusOne(a);
            expect(u).toBeGreaterThan(0);
            const residual = (a * (1 + u) * 0.5) * Math.log((2 + u) / u) - 1;
            expect(Math.abs(residual), `α = ${a}`).toBeLessThan(1e-12);
        }
    });

    it('approaches the diffusion limit 1/√(3(1−α)) as α → 1', () => {
        // The asymptotic is itself approximate; it tightens as α → 1, which is what is asserted.
        for (const [a, tol] of [[0.99, 5e-3], [0.999, 5e-4], [0.9999, 5e-5]] as const) {
            const rel = Math.abs(diffusionLength(a) / (1 / Math.sqrt(3 * (1 - a))) - 1);
            expect(rel).toBeLessThan(tol);
        }
    });

    it('is monotonically increasing in α — more scattering, deeper diffusion', () => {
        for (let i = 1; i < ALPHAS.length; i++) {
            expect(diffusionLength(ALPHAS[i])).toBeGreaterThan(diffusionLength(ALPHAS[i - 1]));
        }
    });

    it('refuses the singular endpoints by name rather than returning a plausible number', () => {
        expect(() => diffusionLength(1)).toThrow(/conservative medium/);
        expect(() => diffusionLength(0)).toThrow(/no scattering/);
    });

    // MEASURED, not assumed: v₀ − 1 ≈ 2e^(−2/α), so at α = 0.05 the root is 8.5e-18 — below
    // double epsilon near 1 (2.2e-16). v₀ is then not representable as distinct from 1 and every
    // downstream `v₀ − µ` loses all its digits. Refused rather than silently degenerate.
    it('refuses the low-albedo regime where v₀ is not representable', () => {
        expect(() => diffusionLength(0.05)).toThrow(/too close to 1/);
        expect(diffusionLengthMinusOne(0.1)).toBeGreaterThan(1e-12);   // still fine at α = 0.1
    });
});

describe("diffusionLengthFit — Cycles' fit, and the transcription ambiguity it resolves", () => {
    it('matches the exact solver across the whole albedo range', () => {
        for (const a of ALPHAS) {
            const rel = Math.abs(diffusionLengthFit(a) / diffusionLength(a) - 1);
            expect(rel, `α = ${a}`).toBeLessThan(2e-3);
        }
    });

    // THE POINT OF THIS FILE. `fable-subsurface.md` §8 Step 5 records the fit in a form that
    // parses with only 2.44294 in the exponent. That reading is a different function, it is wrong
    // by 4× at high albedo, and — because Dwivedi is unbiased for ANY v₀ — it would have produced
    // correct images while delivering almost no variance reduction. Pinned here so the wrong
    // reading can never be adopted silently.
    it('the flattened-exponent reading is WRONG, and provably so', () => {
        const flattened = (a: number) =>
            1 / Math.sqrt(1 - Math.pow(a, 2.44294) - 0.0215813 * a + 0.578637 / a);
        // Measured: 1.084 where the truth is 1.903 (1.8× low), and 1.340 where it is 5.797
        // (4.3× low) — and the error GROWS with albedo, so it is worst exactly where subsurface
        // media live. Both readings return a plausible v₀ > 1, which is why nothing but this test
        // would ever have caught it: Dwivedi is unbiased for any v₀, so the images stay correct.
        for (const [a, expected, ratio] of [[0.9, 1.9033, 1.7], [0.99, 5.797, 4.0]] as const) {
            expect(diffusionLength(a)).toBeCloseTo(expected, 3);
            expect(diffusionLengthFit(a)).toBeCloseTo(expected, 2);
            expect(expected / flattened(a)).toBeGreaterThan(ratio);
            expect(flattened(a)).toBeGreaterThan(1);
        }
        // The error grows with albedo — the property that makes it worst where it matters most.
        expect(diffusionLength(0.99) / flattened(0.99))
            .toBeGreaterThan(diffusionLength(0.9) / flattened(0.9));
    });
});

describe('the guided densities', () => {
    it('the cosine density integrates to 1 over [−1, 1]', () => {
        // Only well-conditioned albedos are integrated numerically: at α = 0.4 the density has a
        // 1/(v₀−µ) pole 0.0135 from the domain edge, and quadrature error there would be testing
        // the midpoint rule rather than the density. The CDF endpoint check below covers that end.
        for (const a of [0.8, 0.95, 0.998]) {
            const v0 = diffusionLength(a);
            const N = 200_000;
            let sum = 0;
            for (let i = 0; i < N; i++) sum += guidedCosinePdf(v0, -1 + (2 * (i + 0.5)) / N);
            expect((sum * 2) / N, `α = ${a}`).toBeCloseTo(1, 5);
        }
    });

    it('the CDF spans exactly [−1, 1] at every albedo, including the peaked end', () => {
        for (const a of [0.1, 0.4, 0.8, 0.9999]) {
            const v0 = diffusionLength(a);
            expect(sampleGuidedCosine(v0, 0)).toBeCloseTo(-1, 12);
            expect(sampleGuidedCosine(v0, 1)).toBeCloseTo(1, 12);
        }
    });

    // N kept modest on purpose: this is a STRATIFIED CDF check, not a sampler-quality test, so
    // it converges fast — and at 400k it ran ~4s alone but tipped past vitest's 5s default under
    // full-suite parallel load. Same trap the equiangular χ² hit.
    it('the inverse CDF reproduces its own density (histogram)', () => {
        const v0 = diffusionLength(0.8);
        const BINS = 20;
        const N = 120_000;
        const hist = new Array(BINS).fill(0);
        for (let i = 0; i < N; i++) {
            const mu = sampleGuidedCosine(v0, (i + 0.5) / N);   // stratified: this is a CDF check
            expect(mu).toBeGreaterThanOrEqual(-1 - 1e-9);
            expect(mu).toBeLessThanOrEqual(1 + 1e-9);
            hist[Math.min(BINS - 1, Math.floor(((mu + 1) / 2) * BINS))]++;
        }
        for (let b = 0; b < BINS; b++) {
            const lo = -1 + (2 * b) / BINS;
            const mid = lo + 1 / BINS;
            const expected = guidedCosinePdf(v0, mid) * (2 / BINS) * N;
            expect(hist[b] / expected, `bin ${b}`).toBeCloseTo(1, 1);
        }
    });

    it('prefers the boundary, and more so at low albedo', () => {
        const strong = diffusionLength(0.4);
        const weak = diffusionLength(0.998);
        const ratio = (v0: number) => guidedCosinePdf(v0, 1) / guidedCosinePdf(v0, -1);
        expect(ratio(strong)).toBeGreaterThan(ratio(weak));
        // The degeneracy that motivates the probe: at α = 0.998 the tilt is nearly gone.
        expect(ratio(weak)).toBeLessThan(1.25);
        expect(ratio(strong)).toBeGreaterThan(3);
    });

    it('the guided extinction stays positive for every direction', () => {
        for (const a of ALPHAS) {
            const v0 = diffusionLength(a);
            for (const mu of [-1, -0.5, 0, 0.5, 1]) {
                expect(guidedSigma(1, mu, v0)).toBeGreaterThan(0);
            }
        }
    });
});

describe('similarityReducedAlbedo', () => {
    it('is the identity at g = 0 and reduces the albedo for forward scattering', () => {
        expect(similarityReducedAlbedo(0.9, 0)).toBeCloseTo(0.9, 12);
        expect(similarityReducedAlbedo(0.9906, 0.8)).toBeLessThan(0.9906);
        expect(similarityReducedAlbedo(0.9, -0.5)).toBeGreaterThan(0.9);
    });
});

describe('hgPdf', () => {
    it('integrates to 1 over the sphere', () => {
        for (const g of [0, 0.4, 0.8, -0.5]) {
            const N = 100_000;
            let sum = 0;
            for (let i = 0; i < N; i++) sum += hgPdf(-1 + (2 * (i + 0.5)) / N, g);
            // 3 digits: enough to catch a wrong normalization constant, loose enough that the
            // g = 0.8 forward peak's quadrature error is not what is being measured.
            expect((sum * 2 * 2 * Math.PI) / N, `g = ${g}`).toBeCloseTo(1, 3);
        }
    });

    it('peaks forward for g > 0 — the convention hg.glsl pins', () => {
        expect(hgPdf(1, 0.8)).toBeGreaterThan(hgPdf(-1, 0.8));
    });
});

// ── The claim that matters: guiding does not change the answer ────────────────────────────────
describe('dwivediWalk — unbiasedness against the exact closed form', () => {
    // Isotropic, where planeAlbedo is EXACT mathematics (Chandrasekhar's H), not a cross-check.
    // Every arm must reproduce it; a guided arm that misses it is a broken estimator, which is the
    // one failure mode that would disqualify this technique from living in `estimator`.
    const CASES = [
        { alpha: 0.6, mu: 1.0 },
        { alpha: 0.8, mu: 0.6 },
        { alpha: 0.95, mu: 1.0 },
    ] as const;

    for (const { alpha, mu } of CASES) {
        for (const guidedFraction of [0, 0.5, 1]) {
            it(`α = ${alpha}, µ = ${mu}, guided ${guidedFraction} reproduces the exact albedo`, () => {
                const exact = planeAlbedo(alpha, mu);
                const r = dwivediWalk({ alpha, mu, guidedFraction, samples: 120_000, seed: 0xd117 });
                expect(r.truncated).toBe(0);
                // Four standard errors: tight enough that a real bias in the weights fails it,
                // loose enough that a fixed-seed run cannot flicker.
                expect(Math.abs(r.value - exact)).toBeLessThan(4 * r.stderr + 1e-4);
            });
        }
    }

    it('the classical arm carries weight exactly 1 (it is the analog control)', () => {
        const r = dwivediWalk({ alpha: 0.8, mu: 1, guidedFraction: 0, samples: 20_000 });
        expect(r.maxWeight).toBe(1);
        expect(r.v0).toBeNull();
    });

    it('anisotropic guiding is unbiased too — both v₀ choices agree', () => {
        // No closed form at g ≠ 0, so the claim here is that the three arms agree with EACH OTHER:
        // guiding cannot move the answer, however v₀ is chosen (see similarityReducedAlbedo).
        const base = { alpha: 0.95, g: 0.8, mu: 1.0, samples: 150_000, seed: 0xbeef } as const;
        const control = dwivediWalk({ ...base, guidedFraction: 0 });
        const trueA = dwivediWalk({ ...base, guidedFraction: 0.75, guideAlbedo: 'true' });
        const reduced = dwivediWalk({ ...base, guidedFraction: 0.75, guideAlbedo: 'similarity-reduced' });
        for (const arm of [trueA, reduced]) {
            expect(arm.truncated).toBe(0);
            const sigma = Math.hypot(arm.stderr, control.stderr);
            expect(Math.abs(arm.value - control.value)).toBeLessThan(4 * sigma + 1e-4);
        }
    });
});
