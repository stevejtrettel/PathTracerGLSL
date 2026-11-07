// tests/helpers/dwivedi.ts — DWIVEDI (zero-variance) GUIDING, as CPU reference math.
//
// WHY THIS FILE EXISTS. `docs/opus-subsurface-models.md` §1 proposes Dwivedi guiding as the one
// unbiased sampling win available to the interior walk, and §7 says to MEASURE the win before
// paying for it — the seam churn it needs (`medium_sample`'s signature) is cross-cutting. This
// file is the math a future GLSL occupant would transcribe, in the form the repo already uses for
// `src/engine/loaders/octahedral.ts` and `src/authoring/subsurface.ts`: a TS twin that is the
// tested ground truth.
//
// NOTHING IN THE RENDERER USES THIS. It exists to answer one question on the CPU.
//
// THE SCHEME, in the two lines it actually is. Zero-variance theory says to sample from
// (transport kernel × solution). The solution is unknown, so Dwivedi substitutes the discrete
// asymptotic mode of Case's singular-eigenfunction expansion for a flat half-space under
// white-sky illumination, `L(x,µ) ≈ φ₀(v₀,µ)·e^(−σx/v₀)`, and drops the transient spectrum.
// Substituting that into the two sampling decisions gives
//
//     distance     p(s) ∝ e^(−sσ)·e^(−σ(x − sµ)/v₀)  ∝  e^(−sσ′),   σ′ = σ(1 − µ/v₀)
//     direction    p(µ) ∝ v₀/(v₀ − µ)                                azimuth uniform
//
// where `µ` is the direction cosine against the OUTWARD normal and `v₀ > 1` is the classical
// diffusion eigenvalue. µ > 0 (heading out) ⇒ σ′ < σ ⇒ longer steps: "path stretching".
//
// THE ESTIMATOR IS UNBIASED FOR ANY v₀ WHATSOEVER. The guess enters only the proposal density,
// and every sample is reweighted by the exact pdf ratio. A wrong v₀ costs variance reduction and
// nothing else — which is precisely why this needs a probe and not a correctness test: a broken
// implementation of it renders the right picture.
//
// THE HYPOTHESIS THIS FILE WAS WRITTEN TO TEST — AND THE PROBE REFUTED IT. As α → 1, v₀ → ∞ and
// both lines above collapse to classical sampling: σ′ → σ and p(µ) → uniform. The available
// guiding is governed by the TILT, `1/v₀`, which shrinks from 0.71 at α = 0.8 to 0.075 at skin's
// α = 0.9981. It looked like the win must vanish where subsurface walks are longest.
//
// It does not. `npm run probe:dwivedi` measures a STEADY 2.5–3.5× efficiency gain across
// α ∈ [0.8, 0.998] for ISOTROPIC scattering. The tilt is per-step, but the walk grows longer at
// the same time, and a small persistent drift compounded over ~60 collisions displaces the walk a
// long way. The two effects very nearly cancel. Recorded because the reasoning was plausible,
// stated confidently, and wrong.
//
// ⚠ WHAT THE PROBE FOUND INSTEAD, and it is the real limit: the scheme collapses in ANISOTROPY,
// not in albedo. The direction sampler above draws from the SOLUTION ALONE, which the 2014 course
// notes justify explicitly by assuming a constant phase function ("we assume isotropic media with
// a constant phase function, so we only need to sample from a pdf proportional to the angular part
// of the solution"). Henyey–Greenstein at g = 0.8 has a peak-to-trough ratio of 729, so a proposal
// blind to that lobe injects a 729× weight swing at every guided vertex, compounding over ~100
// collisions. Measured at skin's albedo: efficiency 2.58× at g = 0, then 0.48× at g = 0.2 and
// 0.26× at g = 0.4 — WORSE than not guiding, and already at g = 0.2. Cycles' own |g|-dependent
// fade does not rescue it. The estimator stays unbiased throughout; it is the variance that dies.
//
// SOURCES (transcribe MATH, not idioms):
//   Křivánek & d'Eon, A Zero-variance-based Sampling Scheme for MC Subsurface Scattering,
//     SIGGRAPH 2014 course — the two sampling equations above are its slides 27 and 28.
//   Dwivedi, A new importance biasing scheme for deep-penetration Monte Carlo (1982).
//   Case, Elementary solutions of the transport equation (1960) — the expansion truncated here.

/** Henyey–Greenstein density in the DEFLECTION cosine, per unit solid angle.
 *  Forward convention matching `components/volume_scattering/hg/hg.glsl`: the peak sits at
 *  `mu_s = +1` for g > 0, where `mu_s = dot(incoming propagation, outgoing propagation)`. */
export function hgPdf(muScatter: number, g: number): number {
    if (Math.abs(g) < 1e-6) return 1 / (4 * Math.PI);
    const d = 1 + g * g - 2 * g * muScatter;
    return ((1 - g * g) / (4 * Math.PI)) * Math.pow(Math.max(d, 1e-12), -1.5);
}

/**
 * THE CLASSICAL DIFFUSION EIGENVALUE, solved exactly — returned as `u = v₀ − 1`.
 *
 * For isotropic scattering with single-scattering albedo α, `v₀ > 1` is the unique root of
 *
 *     (α·v₀/2)·ln((v₀ + 1)/(v₀ − 1)) = 1
 *
 * The root exists and is unique for every α ∈ (0, 1): the left side diverges as v₀ → 1⁺ and
 * decreases monotonically to α < 1 as v₀ → ∞.
 *
 * WHY THIS RETURNS `u` AND NOT `v₀`, which is not a style choice. As α → 0 the root approaches 1
 * exponentially fast — `u ≈ 2e^(−2/α)` — so at α = 0.05 it is 8.5e-18, which is BELOW double
 * epsilon near 1 (2.2e-16). `v₀` there is not representable as a number distinct from 1, and
 * every quantity the scheme actually needs (`v₀ − µ` at µ → 1, and the normalization
 * `ln((v₀+1)/(v₀−1))`) is a difference against 1 that would lose all its digits to cancellation.
 * Solving in `u` and letting callers who need precision have it is the honest shape. It is also
 * why the bisection runs in LOG u: near α → 0 the root spans hundreds of decades, and a linear
 * bracket cannot resolve it at all.
 *
 * Physically the same limit says something real: at low albedo the zero-variance walk degenerates
 * to "leave immediately", `p(µ) ∝ 1/(1−µ)` collapsing toward a delta at the surface normal. That
 * regime is refused by name below rather than returned as a silently-degenerate 1.
 *
 * α = 1 EXACTLY IS SINGULAR at the other end — the root is at infinity (a conservative medium is
 * never steered toward the boundary because it always escapes). Refused in the same spirit as
 * `isotropicHalfspace`'s refusal of ω = 1.
 *
 * Asymptotically `v₀ → 1/√(3(1−α))` as α → 1 — the familiar diffusion length, and the check the
 * unit test pins the solver against.
 */
export function diffusionLengthMinusOne(alpha: number): number {
    if (!(alpha > 0 && alpha < 1)) {
        throw new Error(
            `diffusionLength: α = ${alpha} must lie in (0, 1). α = 1 exactly puts the root at `
            + `infinity — a conservative medium has no boundary to be steered toward, and both `
            + `Dwivedi samplers degenerate to classical sampling there. α = 0 has no scattering.`);
    }
    // f in terms of u = v₀ − 1: strictly decreasing, +∞ at u → 0, α − 1 < 0 at u → ∞.
    const f = (u: number) => (alpha * (1 + u) * 0.5) * Math.log((2 + u) / u) - 1;

    // The low-α asymptotic is an excellent starting scale; six decades either side brackets the
    // root across the whole range (it is exact as α → 0 and ~18× low at α = 0.99).
    const scale = 2 * Math.exp(-2 / alpha);
    let lo = Math.max(scale * 1e-6, Number.MIN_VALUE);
    let hi = Math.max(scale * 1e6, 10);
    while (f(lo) <= 0 && lo > Number.MIN_VALUE) lo *= 1e-3;      // guards, not expected to fire
    while (f(hi) >= 0) hi *= 1e3;

    // Bisect in log space — the only way to resolve a root that may sit 300 decades below 1.
    let a = Math.log(lo);
    let b = Math.log(hi);
    for (let i = 0; i < 200; i++) {
        const mid = 0.5 * (a + b);
        if (f(Math.exp(mid)) > 0) a = mid; else b = mid;
        if (b - a < 1e-15) break;
    }
    const u = Math.exp(0.5 * (a + b));

    // The representability floor. Below this, `1 + u` rounds to 1 and every downstream expression
    // silently becomes a no-op or a division by zero rather than a wrong-but-visible number.
    if (u < 1e-12) {
        throw new Error(
            `diffusionLength: at α = ${alpha} the eigenvalue is v₀ = 1 + ${u.toExponential(2)}, `
            + `too close to 1 to represent in double precision (v₀ − µ loses every digit to `
            + `cancellation at µ → 1). At such low albedo the zero-variance walk degenerates to `
            + `"exit immediately" and guiding has nothing to offer. Subsurface media live at `
            + `α > 0.9, where u > 0.1.`);
    }
    return u;
}

/** The classical diffusion eigenvalue `v₀` itself. Prefer `diffusionLengthMinusOne` wherever the
 *  quantity you need is a difference against 1 — see its note on cancellation. */
export function diffusionLength(alpha: number): number {
    return 1 + diffusionLengthMinusOne(alpha);
}

/**
 * Cycles' analytic fit to `v₀`, transcribed from `subsurface_random_walk.h`.
 *
 *     L(α) = 1 / √(1 − α^(2.44294 − 0.0215813·α + 0.578637/α))
 *
 * ⚠ NOTE THE PARENTHESES. `docs/fable-subsurface.md` §8 Step 5 records this as
 * `1/sqrt(1 − α^2.44294 − 0.0215813 α + 0.578637/α)`, which parses with only `2.44294` in the
 * exponent and is a DIFFERENT, WRONG function — it returns 1.084 where the true v₀ is 1.903
 * (α = 0.9), and 1.34 where the truth is 5.80 (α = 0.99). It is wrong by 4× at high albedo and
 * still returns a plausible value > 1, so it would have compiled, rendered correctly, and
 * silently delivered almost no variance reduction. `dwivedi.test.ts` gates the reading here
 * against `diffusionLength`, so the ambiguity cannot survive a second time.
 */
export function diffusionLengthFit(alpha: number): number {
    const exponent = 2.44294 - 0.0215813 * alpha + 0.578637 / alpha;
    return 1 / Math.sqrt(1 - Math.pow(alpha, exponent));
}

/** The guided extinction along a ray whose cosine against the OUTWARD normal is `mu`.
 *  Strictly positive for every `mu ∈ [−1,1]` since `v₀ > 1`. */
export function guidedSigma(sigmaT: number, mu: number, v0: number): number {
    return sigmaT * (1 - mu / v0);
}

/** Normalization of the guided directional density: `∫₋₁¹ dµ/(v₀−µ) = ln((v₀+1)/(v₀−1))`. */
function guidedNorm(v0: number): number {
    return Math.log((v0 + 1) / (v0 - 1));
}

/** The guided density in the cosine against the outward normal, normalized on [−1, 1].
 *  Multiply by 1/(2π) for the solid-angle density (azimuth is uniform). */
export function guidedCosinePdf(v0: number, mu: number): number {
    return 1 / ((v0 - mu) * guidedNorm(v0));
}

/**
 * Inverse CDF of `guidedCosinePdf`: `µ = v₀ − (v₀+1)·((v₀−1)/(v₀+1))^ξ`.
 *
 * Algebraically identical to the form Cycles ships,
 * `cos θ = L − (L+1)·exp(−ξ·ln((L+1)/(L−1)))`, which `docs/fable-subsurface.md` §8 Step 5
 * records — two independent transcriptions of one function agreeing is the check worth having.
 */
export function sampleGuidedCosine(v0: number, xi: number): number {
    return v0 - (v0 + 1) * Math.pow((v0 - 1) / (v0 + 1), xi);
}

/**
 * THE SIMILARITY-REDUCED ALBEDO, `α′ = α(1−g)/(1−αg)`, for choosing `v₀` in an anisotropic medium.
 *
 * ⚠ THIS IS NOT A VIOLATION OF `fable-subsurface.md` DECISION 5.2, and the distinction is exactly
 * the one that document draws. 5.2 rejects replacing the PHASE FUNCTION with a cheaper stand-in —
 * a change to the integrand, and therefore to the answer. Choosing `v₀` from a reduced albedo
 * changes only which PROPOSAL DENSITY we sample from; every sample is still reweighted by the
 * exact ratio, the true HG phase function is still evaluated at every bounce, and the converged
 * image is unchanged. A guiding parameter cannot bias an MIS-weighted estimator no matter how it
 * is chosen. The probe reports both choices because which one reduces variance more is an
 * empirical question, not a correctness one.
 */
export function similarityReducedAlbedo(alpha: number, g: number): number {
    return (alpha * (1 - g)) / (1 - alpha * g);
}

/**
 * THE FULL SIMILARITY SUBSTITUTION — the "assume isotropic but change the mean free path" idea,
 * as a medium-to-medium map rather than just an albedo.
 *
 * Reduced coefficients: `σ_s′ = σ_s(1−g)`, `σ_a′ = σ_a`, `g′ = 0`. With `σ_t = 1` (lengths in
 * authored mean free paths, `σ_s = α`, `σ_a = 1−α`) that gives
 *
 *     σ_t′ = (1−α) + α(1−g) = 1 − αg          α′ = α(1−g)/(1 − αg)
 *
 * ⚠ `sigmaTScale` IS LOAD-BEARING AND IS THE PART THAT IS EASY TO DROP. The substitution changes
 * the extinction, so a fixed GEOMETRIC length is a different number of mean free paths in the two
 * media. At α = 0.9981, g = 0.8 the scale is 0.2015 — the reduced medium's free path is five times
 * longer, so a wall five paths thick becomes one path thick. Any comparison that holds "thickness"
 * fixed in mean-free-path units instead of geometric units is comparing two different objects, and
 * will make the substitution look far better than it is. `fable-subsurface.md` §4 records Cycles
 * shipping two incompatible modes forever because of exactly this class of confusion.
 *
 * ⚠ THIS IS AN APPROXIMATION OF AN INTEGRAL WE CAN COMPUTE EXACTLY — category C in
 * `docs/opus-subsurface-models.md` §0, and rejected by `fable-subsurface.md` decision 5.2 as a
 * RUNTIME substitution. Nothing in the renderer uses it. It lives here so the probe can measure
 * how wrong it is, which is the only honest basis for reconsidering that decision.
 */
export function similarityReducedMedium(alpha: number, g: number): { alpha: number; sigmaTScale: number } {
    return { alpha: similarityReducedAlbedo(alpha, g), sigmaTScale: 1 - alpha * g };
}

/** The TILT — `1/v₀`, the single number governing how much guiding is available at all.
 *  Distance stretching spans `σ(1 ± tilt)`; the directional density's extremes differ by roughly
 *  `(v₀+1)/(v₀−1)`. Both → no-op as tilt → 0. See the degeneracy note at the top of the file. */
export function guidingTilt(v0: number): number {
    return 1 / v0;
}
