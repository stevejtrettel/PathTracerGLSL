// grin.glsl — the gradient-index (variable-IOR) region walker (fable-variable-ior.md).
//
// A DEFLECTING medium: instead of the straight scatter/absorb walk, integrate the ray ODE of the
// optical metric n²(x)·δ and hand back the BENT exit ray. NORMATIVE SOURCE (transcribe, don't
// re-derive): Sharma, Kumar & Ghatak 1982, "Tracing rays through graded-index media" (Appl. Opt.
// 21(6)) — state (r, T) with T = n·(unit tangent): dr/dt = T, dT/dt = n·∇n.
//
// INTEGRATOR — velocity Verlet (leapfrog), symplectic. The force n·∇n = ∇(n²/2) depends only on
// POSITION, so the ODE is the Hamiltonian system r'' = ∇Φ with potential Φ = n²/2 (conserved
// energy ½(|T|²−n²) = 0 ⇒ the |T| = n invariant). Verlet is the natural integrator for it: ONE
// force evaluation per step (vs four for RK4), and it PRESERVES the phase-space measure — |T|=n
// stays bounded (RK4 drifts) and etendue/brightness stay honest over long paths.
//
// n(x) is read through `ior_at` (NOT MediumProperties — ior is consumed by its GRADIENT, sampled
// at many nearby points; the value-bundle struct is for σ_a/σ_s/ε). ∇n is central finite
// differences of ior_at (the SDF-normal trick). Marches until the ray leaves the medium,
// then returns the bent ray from just INSIDE the wall — the wall's MATERIAL owns the interface
// (impl-plan-grin-interface): 'none' = continuous-n pass-through, dielectric = Snell/Fresnel/TIR
// with the local n(exit_p) via ior_of(region, p). Per-step Beer–Lambert absorption (σ_a, colored,
// value-consumed via scene_medium_properties) + per-step EMISSION collection (impl-plan-grin-media
// batch 1: the E1.5 closed form per step × the (n₀/n)² basic-radiance source factor) + the
// interior L/n² factor. The absorbing walker's path is DETERMINISTIC (xi unused there — only
// Verlet truncation bounded by the adaptive step) up to the long-traversal roulette, which draws
// from the stream only past GRIN_ROUND_STEPS steps; the SCATTERING arm below (batch 2) consumes
// xi for the analytic channel-MIS draw in arc length. t_max IS respected (the near-wall
// straight-transmit guard). Geometry-free interior (§7).
//
// Depends on: ior_at (generated — n(x)), scene_medium_properties (generated — σ_a/σ_s/ε fields),
// random (sampler — the long-traversal roulette),
// medium_emission (generated — the zero-folding ε accessor), ambient_geodesic (core),
// scene_region_at + material_of (generated — the exit test, grin_inside), MediumSample (structs_media), spectrum_exp (core
// math). The step is ADAPTIVE
// (the DS_MAX/DTOL limiters below — strong fields, e.g. black holes) with GRIN_STEP as its smooth-
// field ceiling; analytic ∇n (autodiff the ior formula) is the remaining declared polish.

// LONG TRAVERSALS — Russian roulette in rounds. A traversal of the region is ONE event for
// measurement.maxBounces however many steps it takes (step counts belong to the integrator, not
// the path: taxonomy §4.1). Long and trapped traversals (a Maxwell fisheye orbit, rays circling a
// black hole's photon sphere) are ended by roulette instead: every GRIN_ROUND_STEPS steps the ray
// survives with probability GRIN_ROUND_SURVIVAL and a survivor's weight is divided by it. That is
// unbiased — E[weight] is unchanged — and it may depend on step counts because it only changes
// the noise. Radiance already collected stays on a kill: it belongs to the traversal's prefix,
// which is counted with probability 1. Smooth lenses leave within ~100 steps and never draw.
// GRIN_MAX_ROUNDS is the loop's hard stop, and it is a step limit that CAN decide the picture:
// a traversal reaches it with probability 0.9^199 ≈ 8e-10, but a survivor then carries weight
// 0.9^-199, so the stop drops exactly the contribution of traversals longer than
// GRIN_MAX_ROUNDS·GRIN_ROUND_STEPS steps — the roulette changes the cost of long traversals, not
// what a fixed stop cuts off (taxonomy §4.1, known step limits). How large that contribution is
// for a given lens is not measured.
#ifndef GRIN_ROUND_STEPS
#define GRIN_ROUND_STEPS 512
#endif
#ifndef GRIN_ROUND_SURVIVAL
#define GRIN_ROUND_SURVIVAL 0.9
#endif
#ifndef GRIN_MAX_ROUNDS
#define GRIN_MAX_ROUNDS 200
#endif
#ifndef GRIN_STEP
#define GRIN_STEP 0.02          // Verlet parameter step ceiling (coordinate length ≈ n·h)
#endif
#define GRIN_GRAD_EPS 0.001     // central-difference radius for ∇n (grin_grad_n: the formula contract)
#ifndef GRIN_BISECT_ITERS
#define GRIN_BISECT_ITERS 8     // exit refinement: crossing bracketed to n·h/2^8 before the pull-back
#endif
// GRIN_EXIT_PULLBACK — how far INSIDE the wall the handoff point lands. Keyed to the
// walker's own residuals, never to fp: the bisection brackets the crossing only to
// ds/2^GRIN_BISECT_ITERS ≤ GRIN_DS_MAX·(1+GRIN_DTOL/2)/256 ≈ 2.0e-4, and a marched wall
// additionally has its acceptance band (march_epsilon ≤ 5e-4) — the handoff must land
// strictly inside `med` so the next iteration's scene_intersect locates the boundary hit.
// The walk's grin_handoff flag skips medium_sample on that handoff hop, so the walker
// charges the exact full arc to the wall once and the pullback introduces no overlap.
// Coupling pinned by tests/components/epsilonCoupling.test.ts.
#ifndef GRIN_EXIT_PULLBACK
#define GRIN_EXIT_PULLBACK 0.002
#endif
// Strong-field limiters + capture (transcribed from the reference odeMarch — PathTracer
// docs/curved-light-blackhole.md; pulled by the Majumdar–Papapetrou demo). With |T| = n a FIXED
// parameter step makes the coordinate jump h·n blow up near a black-hole point (n → ∞ there):
// the ray leaps over the strong field, samples ∇n at garbage points, and diverges — rendering
// as concentric black rings. The per-step h is bounded by two limiters (far from mass neither
// binds and h = GRIN_STEP, so smooth/weak media are unchanged):
#ifndef GRIN_DS_MAX
#define GRIN_DS_MAX 0.05        // max COORDINATE step h·n — caps the |T| = n blow-up near a hole
#endif
#ifndef GRIN_DTOL
#define GRIN_DTOL 0.05          // max change of n per step: h·|∇n| ≤ DTOL (strong-field accuracy)
#endif
#ifndef GRIN_CAPTURE
#define GRIN_CAPTURE 50.0       // n above this = captured (the horizon): for a single MP hole this
#endif                          // is r < M/(√50−1) ≈ M/6 — well inside the photon sphere at r = M,
                                // so terminating there is EXACT for the rendered image. The shadow
                                // is pure dynamics, not drawn geometry. Inert for weak fields
                                // (Luneburg peaks at √2).

float grin_n(int med, vec3 p, Wavelengths wl) {
    return max(ior_at(med, p, wl), 1e-3);   // fp-safety floor (physical n ≥ 1)
}

// ∇n by central differences of radius GRIN_GRAD_EPS. THE FORMULA CONTRACT: a deflecting
// medium's ior formula must be finite and smooth within about GRIN_GRAD_EPS outside its region.
// The stencil reaches there whenever the walker evaluates the force near a wall — at every
// traversal's entry point (a spawn margin inside: fp-scale on analytic and mesh walls), and at
// interior steps that land near the exit — and ior_at evaluates the formula there, not the
// neighboring region's index.
// A kink or clamp at the wall itself would bias the first half-kick of every traversal.
vec3 grin_grad_n(int med, vec3 p, Wavelengths wl) {
    vec2 e = vec2(GRIN_GRAD_EPS, 0.0);
    return vec3(
        grin_n(med, p + e.xyy, wl) - grin_n(med, p - e.xyy, wl),
        grin_n(med, p + e.yxy, wl) - grin_n(med, p - e.yxy, wl),
        grin_n(med, p + e.yyx, wl) - grin_n(med, p - e.yyx, wl)
    ) / (2.0 * GRIN_GRAD_EPS);
}

// Is p still inside this walker's medium? `med` is a MATERIAL id — the dispatcher passes the
// material, and ior_at / scene_medium_properties take the same id — so the exit test asks
// the material at p, via material_of. Leaving the MEDIUM rather than the region is also the
// physically right exit: a wall between two regions of the same material has the same n(p) on
// both sides, so walking through it changes nothing; and an ambient GRIN medium (region −1)
// is handled by the same test.
bool grin_inside(int med, vec3 p) {
    return material_of(scene_region_at(p)) == med;
}

// The conservative force F(r) = n·∇n = ∇(n²/2) — position-only (the Verlet enabler).
vec3 grin_force(int med, vec3 r, Wavelengths wl) {
    return grin_n(med, r, wl) * grin_grad_n(med, r, wl);
}

// Interior basic-radiance factor: along a curved ray in varying n, L/n² is invariant, so
// camera-path throughput over the interior carries (n_in/n_out)² — the continuous twin of the
// dielectric's η² factor. |T| = n is carried by the symplectic integrator, so ratios of |T|
// stay consistent with the shadow Hamiltonian of the ray actually traced. Mirrored into
// ms.eta_scale so Russian roulette divides the compression back out.
void grin_finish(inout MediumSample ms, float n_in, float n_out, Spectrum absorb) {
    float er = n_out / n_in;              // n_in floored by grin_n; n_out = |T| > 0
    ms.weight    = absorb / (er * er);
    ms.eta_scale = er * er;
}

// The long-traversal roulette (header): at each round boundary, survive with probability
// GRIN_ROUND_SURVIVAL; a survivor's weight is divided by it, accumulated in `comp`. Step 0 is
// not a boundary.
bool grin_round_survives(int step_index, inout float comp) {
    if (step_index == 0 || step_index % GRIN_ROUND_STEPS != 0) return true;
    if (random() >= GRIN_ROUND_SURVIVAL) return false;
    comp /= GRIN_ROUND_SURVIVAL;
    return true;
}

// A traversal that ends inside the region with nothing coming back: captured by a black-hole
// point (nothing returns from beyond it), stopped by the long-traversal roulette, or at the hard
// stop. Zero weight, not deflected; ms.radiance keeps what the traversal collected before it
// ended (glowing gas in front of a hole stays visible). The walk's throughput goes to zero.
MediumSample grin_no_return(MediumSample ms, float t_max) {
    ms.scattered = false;
    ms.deflected = false;
    ms.eta_scale = 1.0;
    ms.t = t_max;
    ms.weight = SPECTRUM_ZERO;
    return ms;
}

// Seam-1 GRIN arm: integrate the ray ODE from ray.origin/direction until the ray leaves region
// `med`; return the bent ray parked just INSIDE the wall (deflected outcome). The walk marks
// grin_handoff so the next iteration skips medium_sample and lets the wall's surface material
// decide the boundary ('none' pass-through or dielectric Snell/Fresnel/TIR with local n(p)).
// Absorption and emission are charged over the full arc to the wall crossing once, here.
MediumSample medium_sample_grin(int med, Ray ray, float t_max, vec2 xi) {
    MediumSample ms;
    ms.scattered = false;
    ms.radiance = SPECTRUM_ZERO;
    ms.deflected = true;
    ms.t = 0.0;

    float n0 = grin_n(med, ray.origin, ray.wl);
    vec3 r = ray.origin;
    vec3 T = n0 * ray.direction;               // T = n·(unit tangent) at the actual entry index
    vec3 F = grin_force(med, r, ray.wl);       // carried across steps — velocity Verlet reuses it
    Spectrum absorb = SPECTRUM_ONE;            // transmittance so far along the bent path
    float round_comp = 1.0;                    // the roulette's survivor compensation

    for (int i = 0; i < GRIN_MAX_ROUNDS * GRIN_ROUND_STEPS; i++) {
        if (!grin_round_survives(i, round_comp)) return grin_no_return(ms, t_max);

        // n from the carried |T| = n invariant (exact at entry, symplectically bounded after) —
        // the limiters and the capture test need no extra field evaluation.
        float n = length(T);

        // Capture (black-hole horizon): nothing returns from beyond it; keep radiance already
        // collected along the sightline and zero the path throughput.
        if (n > GRIN_CAPTURE) return grin_no_return(ms, t_max);

        // The adaptive step: h·n ≤ DS_MAX (coordinate cap) and h·|∇n| ≤ DTOL (field-change
        // cap, |∇n| = |F|/n). Far from mass neither binds and h = GRIN_STEP.
        float h = min(GRIN_STEP, GRIN_DS_MAX / n);
        h = min(h, GRIN_DTOL * n / max(length(F), 1e-6));

        // Velocity Verlet for r'' = F(r): half-kick → drift → half-kick.
        vec3 T_half = T + 0.5 * h * F;
        vec3 r_next = r + h * T_half;

        // Exit: the drift crossed out of `med`. Bisect the drift segment for the wall crossing,
        // charge absorption and emission over the exact remaining arc t_cross, then park exit_p
        // GRIN_EXIT_PULLBACK inside the wall along the drift tangent T_half (deliberately not
        // the second half-kick, which would evaluate ∇n outside the region). If pulling back
        // past r would leave a thin region or cross behind the entry wall, fall back to r
        // (guaranteed inside `med` by loop invariant).
        if (!grin_inside(med, r_next)) {
            float lo = 0.0, hi = 1.0;
            for (int j = 0; j < GRIN_BISECT_ITERS; j++) {
                float mid = 0.5 * (lo + hi);
                if (grin_inside(med, r + (mid * h) * T_half)) lo = mid; else hi = mid;
            }
            float n_exit  = length(T_half);
            float t_cross = hi * h * n_exit;
            MediumProperties me = scene_medium_properties(med, r, ray.wl);
            Spectrum tre = spectrum_exp(-me.sigma_a * t_cross);
            ms.radiance += round_comp * absorb * ((n0 * n0) / (n * n)) * medium_emission(me) * medium_absorption_integral(me.sigma_a, t_cross);
            absorb *= tre;
            ms.exit_dir = normalize(T_half);
            ms.exit_p   = r + (t_cross - GRIN_EXIT_PULLBACK) * ms.exit_dir;
            if (!grin_inside(med, ms.exit_p)) ms.exit_p = r;
            grin_finish(ms, n0, n_exit, round_comp * absorb);
            return ms;
        }

        // Source and attenuation over ds = |T_half|·h, including exact vacuum.
        // The source integral telescopes for constant coefficients at constant n.
        // Radiance emitted at index n reaches the segment start scaled by (n₀/n)².
        MediumProperties mp = scene_medium_properties(med, r, ray.wl);
        float ds = length(T_half) * h;
        Spectrum step_tr = spectrum_exp(-mp.sigma_a * ds);
        ms.radiance += round_comp * absorb * ((n0 * n0) / (n * n)) * medium_emission(mp) * medium_absorption_integral(mp.sigma_a, ds);
        absorb *= step_tr;

        vec3 F_next = grin_force(med, r_next, ray.wl);   // THE one force evaluation per step (reused next)
        T = T_half + 0.5 * h * F_next;
        r = r_next;
        F = F_next;
    }

    // The hard stop: drops traversals longer than GRIN_MAX_ROUNDS rounds (header).
    return grin_no_return(ms, t_max);
}

// Seam-1 GRIN SCATTERING arm: the analytic arm's uniform-channel-MIS estimator transcribed to
// arc length. For constant σ_t (Validator-guaranteed on a scattering deflecting medium), free
// flight along the bent path obeys the same exponential law in arc length, so the target arc s*
// is drawn up front and the Verlet walk checks whether s* lands before the wall crossing.
// On survival to the wall, the exact full-arc weight T(s_wall) / average(T(s_wall)) is charged
// here; the next iteration's grin_handoff skips medium_sample so the pullback band is never
// double-sampled. Every outcome carries the interior (n₀/n)² factor with its eta_scale mirror.
MediumSample medium_sample_grin_scatter(int med, Ray ray, float t_max, vec2 xi) {
    MediumSample ms;
    ms.scattered = false;
    ms.radiance = SPECTRUM_ZERO;
    ms.deflected = true;
    ms.t = 0.0;

    MediumProperties m0 = scene_medium_properties(med, ray.origin, ray.wl);
    Spectrum sigma_t = m0.sigma_a + m0.sigma_s;       // constant over the region (Validator)
    float n0 = grin_n(med, ray.origin, ray.wl);

    // Channel-MIS draw, up front: uniform channel, exponential target arc s*.
    int   c  = spectrum_sample_channel(xi.x);
    float sc = sigma_t[c];
    // A zero-rate channel has no finite collision. Its placeholder arc is never
    // consumed by either event branch, including when xi.y is exactly zero.
    float s_star = sc > 0.0 ? -log(1.0 - xi.y) / sc : 0.0;

    vec3 r = ray.origin;
    vec3 T = n0 * ray.direction;
    vec3 F = grin_force(med, r, ray.wl);
    float s_acc = 0.0;                                 // accumulated arc length
    float round_comp = 1.0;                            // the roulette's survivor compensation

    for (int i = 0; i < GRIN_MAX_ROUNDS * GRIN_ROUND_STEPS; i++) {
        if (!grin_round_survives(i, round_comp)) return grin_no_return(ms, t_max);
        float n = length(T);
        if (n > GRIN_CAPTURE) return grin_no_return(ms, t_max);   // horizon: nothing returns, event or not
        float h = min(GRIN_STEP, GRIN_DS_MAX / n);
        h = min(h, GRIN_DTOL * n / max(length(F), 1e-6));

        vec3 T_half = T + 0.5 * h * F;
        vec3 r_next = r + h * T_half;
        float n_half = length(T_half);
        float ds = n_half * h;                         // this step's coordinate arc length

        // Does the wall cross this drift? (Needed to order event-vs-wall along the step.)
        float ds_wall = ds + 1.0;                      // sentinel: no crossing in this step
        float hi = 1.0;
        if (!grin_inside(med, r_next)) {
            float lo = 0.0;
            for (int j = 0; j < GRIN_BISECT_ITERS; j++) {
                float mid = 0.5 * (lo + hi);
                if (grin_inside(med, r + (mid * h) * T_half)) lo = mid; else hi = mid;
            }
            ds_wall = hi * ds;
        }

        // The tentative event lands in this step AND before the wall → scatter.
        float ds_event = s_star - s_acc;
        if (sc > 0.0 && ds_event <= ds && ds_event <= ds_wall) {
            Spectrum tr  = spectrum_exp(-sigma_t * s_star);
            float    pdf = spectrum_average(sigma_t * tr);
            float er = n_half / n0;
            ms.scattered = true;
            ms.deflected = false;
            ms.t         = s_star;
            ms.exit_dir  = normalize(T_half);
            ms.exit_p    = r + ds_event * ms.exit_dir;
            ms.weight    = round_comp * m0.sigma_s * tr / (max(pdf, 1e-20) * er * er);
            ms.eta_scale = er * er;
            return ms;
        }

        // The wall comes first → survive-to-boundary handoff over the exact full arc s_wall.
        // The walk's grin_handoff skips medium_sample on the next iteration, so the geometric
        // pullback band is never re-sampled or double-attenuated.
        if (ds_wall <= ds) {
            float s_wall = s_acc + ds_wall;
            float er = n_half / n0;
            Spectrum tr  = spectrum_exp(-sigma_t * s_wall);
            float    pdf = spectrum_average(tr);
            ms.exit_dir  = normalize(T_half);
            ms.exit_p    = r + (ds_wall - GRIN_EXIT_PULLBACK) * ms.exit_dir;
            if (!grin_inside(med, ms.exit_p)) ms.exit_p = r;
            ms.weight    = round_comp * tr / (max(pdf, 1e-20) * er * er);
            ms.eta_scale = er * er;
            return ms;
        }

        s_acc += ds;
        vec3 F_next = grin_force(med, r_next, ray.wl);
        T = T_half + 0.5 * h * F_next;
        r = r_next;
        F = F_next;
    }

    // The hard stop: drops traversals longer than GRIN_MAX_ROUNDS rounds (header).
    return grin_no_return(ms, t_max);
}
