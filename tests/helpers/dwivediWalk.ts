// tests/helpers/dwivediWalk.ts — THE INSTRUMENTED HALFSPACE WALK, classical and Dwivedi-guided.
//
// WHY THIS IS A SEPARATE FILE FROM `halfspace.ts`, which already has a halfspace random walk.
// `mcHalfspaceAlbedo` is deliberately ANALOG: absorption is a genuine coin flip and every sample
// carries weight exactly 1. Its own header names that as the property that makes it a valid
// cross-check — it "shares no estimator machinery with the renderer". Dwivedi guiding is a
// weighted estimator by construction (the pdf ratios ARE the method), so bolting it onto that
// loop would compromise the one thing that file is for. This walk is therefore its own
// implementation, and it is gated against `planeAlbedo` — the exact closed form — rather than
// against the other walk.
//
// WHAT IT MEASURES. Three numbers per configuration, because the case for building this rests on
// a different one than people assume:
//
//   value ± stderr   the albedo. Must match the exact answer for BOTH arms — this is the
//                    unbiasedness gate, and it is the only correctness claim here.
//   meanCollisions   the COST claim. `docs/opus-subsurface-models.md` §1.2: the paper's own
//                    variance win vanishes at α → 1, and what survives is that guided walks are
//                    shorter. Our materials live at α ≈ 0.99–0.998.
//   variance         the VARIANCE claim, at albedos nobody has published (the paper measures
//                    0.4 / 0.8 / 0.95 and stops).
//
// Efficiency is `1/(variance × meanCollisions)`. Collisions are a PROXY for time, not time: a
// guided step costs one extra uniform, a `pow`, and two pdf evaluations, so a measured GPU speedup
// would be somewhat below what this ratio suggests. Stated so nobody reads it as a timing.

import {
    diffusionLength, guidedSigma, guidedCosinePdf, sampleGuidedCosine, hgPdf, guidingTilt,
    similarityReducedAlbedo,
} from './dwivedi.js';

/** The walk-length backstop, matching `halfspace.ts`'s reasoning: at α = 1 every walk escapes but
 *  the mean length diverges, and a test suite may not contain an unbounded loop. */
const MAX_WALK_STEPS = 200_000;

/** Deterministic LCG — a fixed stream, so a probe row is reproducible run to run.
 *  Same generator as `halfspace.ts` uses, duplicated rather than exported across files because
 *  sharing a stream between two independent estimators is exactly what must not happen. */
function lcg(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return (s >>> 8) / 16777216;
    };
}

/** Orthonormal frame about `w`, branch chosen to keep the cross product well-conditioned. */
function frame(w: readonly number[]): { u: number[]; v: number[] } {
    const a = Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    let u = [w[1] * a[2] - w[2] * a[1], w[2] * a[0] - w[0] * a[2], w[0] * a[1] - w[1] * a[0]];
    const ul = Math.hypot(u[0], u[1], u[2]);
    u = [u[0] / ul, u[1] / ul, u[2] / ul];
    const v = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
    return { u, v };
}

/** Sample a Henyey–Greenstein deflection about `w`. Forward convention, matching hg.glsl. */
function sampleHG(w: readonly number[], g: number, rnd: () => number): number[] {
    let cos: number;
    if (Math.abs(g) < 1e-3) {
        cos = 1 - 2 * rnd();
    } else {
        const t = (1 - g * g) / (1 + g - 2 * g * rnd());
        cos = (1 + g * g - t * t) / (2 * g);
    }
    const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
    const phi = 2 * Math.PI * rnd();
    const { u, v } = frame(w);
    return [0, 1, 2].map((k) => cos * w[k] + sin * (Math.cos(phi) * u[k] + Math.sin(phi) * v[k]));
}

/** Which single-scattering albedo the guiding parameter `v₀` is derived from, when g ≠ 0.
 *  Both are legal — see `similarityReducedAlbedo`'s note on why this cannot bias. */
export type GuideAlbedo = 'true' | 'similarity-reduced';

export interface WalkSpec {
    /** Single-scattering albedo α = σ_s/σ_t. */
    alpha: number;
    /** Phase anisotropy g. 0 is the case with an exact closed form, and is how this is gated. */
    g?: number;
    /** Exit cosine to measure, or `'diffuse'` for the spherical albedo. */
    mu: number | 'diffuse';
    /**
     * Fraction of vertices proposed from the guided densities, MIS-combined with classical via
     * the one-sample balance heuristic. 0 = the classical control (weights are identically 1).
     * 1 = pure guiding, which is included in the probe precisely because it is the fragile case.
     */
    guidedFraction: number;
    guideAlbedo?: GuideAlbedo;
    /**
     * Slab thickness in THIS medium's mean free paths (σ_t = 1 here), or `Infinity` for the
     * semi-infinite half-space. A walk that exits the far side is TRANSMITTED, not reflected.
     *
     * This exists for the similarity probe, and the reason is the whole point: a half-space is the
     * best case for similarity theory — it is an asymptotic statement, valid after many scattering
     * events, and a semi-infinite medium supplies them. A thin wall does not. `porcelain`'s vessel
     * is 0.6–5 free paths thick, so the regime that decides whether the substitution is usable is
     * exactly the one a half-space cannot see. Callers comparing two media must convert GEOMETRIC
     * thickness through `similarityReducedMedium`'s `sigmaTScale` — see its warning.
     */
    thickness?: number;
    samples?: number;
    seed?: number;
}

export interface WalkResult {
    /** Reflectance — the fraction returning through the entry face. */
    value: number;
    stderr: number;
    /** Transmittance — the fraction leaving the far face. 0 for a half-space. */
    transmittance: number;
    transmittanceStderr: number;
    /** Variance of the per-sample score. The classical arm is Bernoulli, so this is p(1−p). */
    variance: number;
    /** Mean scattering collisions per sample — the cost proxy. */
    meanCollisions: number;
    /** Largest single-sample weight seen. Blows up as guidedFraction → 1; that is the point. */
    maxWeight: number;
    /** `1/(variance × meanCollisions)`. Compare as a RATIO against the control, never absolutely. */
    efficiency: number;
    /** The diffusion length the guiding used, and `1/v₀` — how much guiding was available at all. */
    v0: number | null;
    tilt: number | null;
    samples: number;
    /** Walks that hit MAX_WALK_STEPS. Must be 0; asserted rather than trusted. */
    truncated: number;
}

/**
 * THE WALK. Enter the halfspace (z < 0) at the surface with cosine µ; step; escape through z = 0
 * or absorb with probability 1 − α; deflect; repeat. The escape probability IS the plane albedo at
 * µ by reciprocity, and with a cosine-distributed entry it is the spherical albedo.
 *
 * Guiding modifies only the two PROPOSALS and reweights by the exact mixture ratio:
 *
 *     distance    propose s ~ σ′e^(−σ′s) with prob c, else σe^(−σs);
 *                 w *= σe^(−σs) / [(1−c)·σe^(−σs) + c·σ′e^(−σ′s)]
 *     direction   propose µ′ from the guided cosine density about the OUTWARD NORMAL with prob c,
 *                 else HG about the incoming direction;
 *                 w *= p_HG / [(1−c)·p_HG + c·p_guided/2π]
 *
 * NOTE THE ESCAPE BRANCH NEEDS NO SPECIAL CASE. Escaping is just "the sampled s exceeded the
 * distance to the boundary", so reweighting the sampled `s` by the density ratio already accounts
 * for the changed escape probability. Writing a separate transmittance ratio for it — the shape
 * the literature usually presents — is the same number.
 *
 * The channel dimension is deliberately ABSENT: this is monochrome. `v₀` is per channel in a
 * chromatic medium and only one direction gets sampled, which is a real open policy question
 * (`opus-subsurface-models.md` §6) — but it is a question about which variant to build, not about
 * whether there is anything to win, and it is the second that this probe exists to answer.
 */
export function dwivediWalk(spec: WalkSpec): WalkResult {
    const {
        alpha, g = 0, mu, guidedFraction: c, guideAlbedo = 'true', thickness = Infinity,
        samples = 200_000, seed = 0x5eed_1234,
    } = spec;
    if (!(c >= 0 && c <= 1)) throw new Error(`dwivediWalk: guidedFraction ${c} must lie in [0, 1]`);

    const guiding = c > 0;
    const guideAlpha = guideAlbedo === 'similarity-reduced' ? similarityReducedAlbedo(alpha, g) : alpha;
    const v0 = guiding ? diffusionLength(guideAlpha) : null;

    const rnd = lcg(seed);
    let sum = 0;
    let sum2 = 0;
    let tSum = 0;
    let tSum2 = 0;
    let collisions = 0;
    let maxWeight = 0;
    let truncated = 0;

    for (let n = 0; n < samples; n++) {
        const m = mu === 'diffuse' ? Math.sqrt(rnd()) : mu;
        let d = [Math.sqrt(Math.max(0, 1 - m * m)), 0, -m];
        let z = 0;
        let w = 1;
        let score = 0;
        let tScore = 0;

        let step = 0;
        for (; step < MAX_WALK_STEPS; step++) {
            // ── distance ──────────────────────────────────────────────────────────────────────
            const muOut = d[2];                                  // cosine against the OUTWARD normal
            let s: number;
            if (guiding) {
                const sg = guidedSigma(1, muOut, v0!);
                s = rnd() < c ? -Math.log(1 - rnd()) / sg : -Math.log(1 - rnd());
                const pTrue = Math.exp(-s);                      // σ = 1 ⇒ σe^(−σs) = e^(−s)
                const pGuided = sg * Math.exp(-sg * s);
                w *= pTrue / ((1 - c) * pTrue + c * pGuided);
            } else {
                s = -Math.log(1 - rnd());
            }

            z += muOut * s;
            if (z > 0) { score = w; break; }                     // escaped through the entry face
            if (z < -thickness) { tScore = w; break; }           // transmitted through the far face
            if (rnd() > alpha) break;                            // absorbed — both scores stay 0
            collisions++;

            // ── direction ─────────────────────────────────────────────────────────────────────
            let dNew: number[];
            if (guiding && rnd() < c) {
                const muNew = sampleGuidedCosine(v0!, rnd());
                const sin = Math.sqrt(Math.max(0, 1 - muNew * muNew));
                const phi = 2 * Math.PI * rnd();
                dNew = [sin * Math.cos(phi), sin * Math.sin(phi), muNew];
            } else {
                dNew = sampleHG(d, g, rnd);
            }
            if (guiding) {
                const pPhase = hgPdf(d[0] * dNew[0] + d[1] * dNew[1] + d[2] * dNew[2], g);
                const pGuided = guidedCosinePdf(v0!, dNew[2]) / (2 * Math.PI);
                w *= pPhase / ((1 - c) * pPhase + c * pGuided);
            }
            d = dNew;
        }
        if (step === MAX_WALK_STEPS) truncated++;

        sum += score;
        sum2 += score * score;
        tSum += tScore;
        tSum2 += tScore * tScore;
        if (score > maxWeight) maxWeight = score;
        if (tScore > maxWeight) maxWeight = tScore;
    }

    const value = sum / samples;
    const variance = Math.max(sum2 / samples - value * value, 0);
    const transmittance = tSum / samples;
    const tVariance = Math.max(tSum2 / samples - transmittance * transmittance, 0);
    const meanCollisions = collisions / samples;
    return {
        value,
        stderr: Math.sqrt(variance / samples),
        transmittance,
        transmittanceStderr: Math.sqrt(tVariance / samples),
        variance,
        meanCollisions,
        maxWeight,
        efficiency: 1 / Math.max(variance * meanCollisions, 1e-30),
        v0,
        tilt: v0 === null ? null : guidingTilt(v0),
        samples,
        truncated,
    };
}
