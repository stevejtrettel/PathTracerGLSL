// draine.glsl — the Draine phase function (Draine 2003; sampled per Jendersie & d'Eon 2023).
// Fields read: mp.phase_g, mp.phase_alpha.
//
// A TWO-PARAMETER FAMILY THAT CONTAINS TWO OCCUPANTS WE ALREADY SHIP:
//
//                  1        1 − g²                1 + α u²
//   φ_{α,g}(u) = ───── · ──────────────────── · ─────────────────        u = cos(deflection)
//                 4π     (1 + g² − 2gu)^3/2     1 + α(1 + 2g²)/3
//
//     α = 0          → Henyey–Greenstein         (verified: |Δ| ≤ 4.4e-16 against hg_eval)
//     g = 0, α = 1   → Rayleigh                  (verified: |Δ| ≤ 1.4e-17 against rayleigh_eval)
//     α = 1          → Cornette–Shanks           (arrives free — a real fog phase function)
//
// Those are not decorative: they are the sharpest gates this file has. `draine.test.ts` asserts
// the first two as EXACT equivalences of both eval and sampling, so a transcription error in the
// general formula shows up as a mismatch against code that has been in the suite for a year.
//
// CONVENTION — and it lines up for once. The reference takes `u = dot(prev_dir, next_dir)`: the
// cosine measured from the PROPAGATION direction, which is exactly this family's forward
// convention (`dot(wi, -wo)`, hg.glsl's header). No sign flip is needed and none is applied. Do
// NOT reconcile this file against pbrt, for the reason hg.glsl gives at length.
//
// SAMPLING is exact (weight = 1) in all three branches, and the branches exist because the
// closed-form quartic inversion is singular where the family degenerates:
//
//   α → 0       the quartic's 1/(α − αg²) diverges  → fall back to HG's exact inverse
//   g → 0       the final 1/(2g) diverges           → fall back to a depressed cubic
//   otherwise   Jendersie & d'Eon's quartic root
//
// The authors' own note on their reference implementation is "these functions don't special case
// isotropic scattering and can numerically fail for certain inputs". The branches below ARE that
// special casing, and each one is gated against an independently-written sampler.
//
// Provides: draine_eval / draine_sample / draine_pdf.
//
// SOURCES (transcribe MATH, not idioms — see the deviation note on T4 below):
//   Draine, B.T. 2003. Scattering by interstellar dust grains I. ApJ 598, 1017.
//   Jendersie & d'Eon 2023. An Approximate Mie Scattering Function for Fog and Cloud Rendering.
//     SIGGRAPH Talks. Reference implementation `draine.hlsl`, MIT-licensed, is the source of
//     `draine_sample_cos`'s general branch.

Spectrum draine_eval(Direction wi, Direction wo, MediumProperties mp) {
    float g = mp.phase_g;
    float a = mp.phase_alpha;
    float u = dot(wi, -wo);                            // cos from the FORWARD (propagation) direction
    float d = 1.0 + g * g - 2.0 * g * u;
    float lobe = (1.0 - g * g) / (4.0 * PI * d * sqrt(max(d, 1e-8)));   // the HG factor, verbatim
    return Spectrum(lobe * (1.0 + a * u * u) / (1.0 + a * (1.0 + 2.0 * g * g) / 3.0));
}

// The exact deflection-cosine inverse. Returns u ∈ [−1, 1] for xi ∈ [0, 1].
float draine_sample_cos(float xi, float g, float a) {
    // ── Branch 1: α ≈ 0 — the function IS Henyey–Greenstein ──────────────────────────────────
    // Written to match hg.glsl's expression character for character, so that a draine medium with
    // α = 0 consumes the sample stream and produces the cosine BIT-IDENTICALLY to an hg medium.
    // That is what makes the equivalence gate exact rather than statistical.
    if (a < 1e-6) {
        if (abs(g) < 1e-3) return 1.0 - 2.0 * xi;      // isotropic limit
        float sq = (1.0 - g * g) / (1.0 - g + 2.0 * g * xi);
        return (1.0 + g * g - sq * sq) / (2.0 * g);
    }

    // ── Branch 2: g ≈ 0 — the lobe factor is 1 and the marginal is p(u) ∝ 1 + αu² ─────────────
    // F(u) = [(u+1) + α(u³+1)/3] / (2 + 2α/3) = ξ  ⇒  u³ + p·u + q = 0 with
    //   p = 3/α,   q = (3/α + 1) − ξ(6/α + 2)
    // p > 0 for α > 0, so the discriminant is positive and there is exactly ONE real root —
    // Cardano applies directly, no trigonometric case. At α = 1 this reduces to rayleigh.glsl's
    // `μ³ + 3μ + (4 − 8ξ) = 0`, again character for character, and again gated as exact.
    if (abs(g) < 1e-3) {
        float p = 3.0 / a;
        float q = (p + 1.0) - xi * (2.0 * p + 2.0);
        float h = -0.5 * q;
        float D = sqrt(h * h + p * p * p / 27.0);
        return clamp(pow(h + D, 1.0 / 3.0) - pow(D - h, 1.0 / 3.0), -1.0, 1.0);
    }

    // ── Branch 3: the general quartic (Jendersie & d'Eon 2023, draine.hlsl) ───────────────────
    // Their derivation: substituting u → (1 + g² − s²)/(2g) clears the 3/2 power, after which
    // the CDF equation is a quartic in s. The closed form below is their solution, transcribed.
    float g2 = g * g;
    float g3 = g * g2;
    float g4 = g2 * g2;
    float g6 = g2 * g4;
    float pgp1_2 = (1.0 + g2) * (1.0 + g2);
    float T1a = -a + a * g4;
    float T1a3 = T1a * T1a * T1a;
    float T2 = -1296.0 * (-1.0 + g2) * (a - a * g2) * T1a * (4.0 * g2 + a * pgp1_2);
    float T3 = 3.0 * g2 * (1.0 + g * (-1.0 + 2.0 * xi))
             + a * (2.0 + g2 + g3 * (1.0 + 2.0 * g2) * (-1.0 + 2.0 * xi));
    float T4a = 432.0 * T1a3 + T2 + 432.0 * (a - a * g2) * T3 * T3;
    float T4b = -144.0 * a * g2 + 288.0 * a * g4 - 144.0 * a * g6;
    float T4b3 = T4b * T4b * T4b;

    // DECLARED DEVIATION from the reference, numerics only — the value is unchanged.
    // The reference computes T4 = T4a + sqrt(T4a² − 4·T4b³). Note T4b = −144αg²(1−g²)² ≤ 0 for
    // α > 0, so −4·T4b³ ≥ 0 and the radicand is T4a² plus something non-negative: the square root
    // is real, always, and exceeds |T4a| in magnitude, so T4 > 0 and the cube root is safe. But
    // when T4a < 0 the sum is a difference of nearly equal quantities and loses most of its
    // significand — in fp32 that is the whole answer. Multiplying by the conjugate gives the
    // algebraically identical, numerically stable form used here. `draine.test.ts` asserts the
    // two agree in float64, so the deviation is pinned as a deviation and not a divergence.
    float radicand = -4.0 * T4b3 + T4a * T4a;
    float root = sqrt(max(radicand, 0.0));
    float T4 = T4a > 0.0 ? T4a + root : -4.0 * T4b3 / (root - T4a);

    float T4p3 = pow(max(T4, 1e-30), 1.0 / 3.0);
    const float CBRT2 = 1.2599210498948732;            // 2^(1/3), hoisted out of the reference
    float T6 = (2.0 * T1a + (48.0 * CBRT2 * (-(a * g2) + 2.0 * a * g4 - a * g6)) / T4p3
                + T4p3 / (3.0 * CBRT2)) / (a - a * g2);
    float T5 = 6.0 * (1.0 + g2) + T6;
    float sqrtT5 = sqrt(max(T5, 1e-30));
    float inner = 6.0 * (1.0 + g2) - (8.0 * T3) / (a * (-1.0 + g2) * sqrtT5) - T6;
    float s = -0.5 * sqrtT5 + 0.5 * sqrt(max(inner, 0.0));
    return clamp((1.0 + g2 - s * s) / (2.0 * g), -1.0, 1.0);
}

InteractionSample draine_sample(Direction wo, MediumProperties mp, vec2 xi) {
    float cos_theta = draine_sample_cos(xi.x, mp.phase_g, mp.phase_alpha);
    float sin_theta = sqrt(max(0.0, 1.0 - cos_theta * cos_theta));
    float phi = TWO_PI * xi.y;
    vec3 t, b;
    build_basis(-wo, t, b);                            // frame around the propagation direction

    InteractionSample s;
    s.wi     = normalize(t * (sin_theta * cos(phi)) + b * (sin_theta * sin(phi)) + (-wo) * cos_theta);
    s.weight = SPECTRUM_ONE;                           // exact inverse in every branch (§2.1)
    s.pdf    = spectrum_average(draine_eval(s.wi, wo, mp));   // = phase value; grayscale
    s.flags  = LOBE_MEDIUM;
    return s;
}

float draine_pdf(Direction wi, Direction wo, MediumProperties mp) {
    return spectrum_average(draine_eval(wi, wo, mp));
}
