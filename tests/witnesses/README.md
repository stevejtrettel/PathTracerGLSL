# witnesses/ — the GPU witness system

The durable, executable form of `docs/fable-validation-scenes.md`: every derived
number and convergence equality the project has proven, as fixtures + machine-readable
checks that `npm run witness` (tools/witness.mjs) renders headless and asserts.

**This is NOT the demo gallery.** `demos/` is the replaceable layer —
scenes made while building and testing, free to churn or be deleted. Everything a
witness needs (scene, strategies, checks, camera pose) is owned HERE, under
`scenes/`, so no demo churn can silently lose a regression test. The dependency
direction is one-way: demos may import witness fixtures (the gallery merges
`witnessSuite` into its display registry, so every witness stays viewable in the
lab), but nothing here imports from `compiler/scenes/`.

## Layout

- `index.ts` — `witnessSuite`: one entry per witness scene (entries without checks
  are fixture partners — a twin's other half, kept here so twin scene-id references
  can never dangle).
- `types.ts` — `WitnessCheck`/`WitnessSpec` (the check vocabulary) + `SceneSuiteEntry`.
- `scenes/` — the fixtures: scene + strategy definitions, with their derivations in
  comments (why 0.4, why RR is off, what a failure implicates).

## Two-point aiming

`npm run witness -- aim-h3 aim-e3 aim-s3` exercises the
[ambient connection queries](scenes/aim.ts) in an illustration shader.
The camera sees the end of a leg of length 2. The target is 0.7 units
along a perpendicular axis from the camera. The right triangle gives
the expected distance from the hit to the target. In S³ that distance
exceeds π/2, so using arcsin of the transverse scale would fail.

Red measures travel and green measures J. Blue sums nonnegative errors
in the endpoint, the length of the initial direction and reversal of the
arrival tangent. Both S³ arcs reach the same target. The singular tests
use coincident points in E³ and H³ and antipodes in S³. They check that
the direction and spreading vanish while the distance is retained.

## Point and spot connections

Run `npm run witness -- --no-cache spot-aim-h3 point-arcs-s3 point-fog-s3`.
The [three fixtures](scenes/pointConnections.ts) check both NEE and MIS.

* `spot-aim-h3` uses a right triangle with legs x and y. The direction
  from the lamp to the receiver is proportional to (sinh x, −cosh x sinh y, 0)
  in the lamp frame. The cone is narrow enough that using the reversed
  receiver tangent gives black. With intensity π the expected Lambertian
  result is sinh x cosh y / sinh³ d, where cosh d = cosh x cosh y.
* `point-arcs-s3` draws one of three sources uniformly and one of two
  incoming directions uniformly. One combination gives red on the short
  arc and another gives green on the long arc. A reversed blue spot
  should contribute nothing. With intensity π sin² d the nonzero samples
  have value 6 in the corresponding channel, so the mean is (1, 1, 0).
* `point-fog-s3` places the lamp π/2 from every point on the camera ray.
  With intensity 4π, unit J and isotropic phase, the source factor is one.
  For a collision at depth t, the distance to leave the fog of radius r
  is u = acos(cos r / cos t) in either direction. Integrate
  σ exp(−σ(t + u)) from the eye to the black stop. A crossing budget of
  one allows only the short path. Three crossings also allow the long path
  to traverse a diameter of an absorbing ball at the lamp's antipode.
  The expected RGB result then equals the integral times (2, 1.5, 1.25).

## Curved mesh queries

Run `npm run witness -- h3-mesh-pose s3-mesh-pose h3-mesh-shadow s3-mesh-shadow`.
The [mesh scenes](scenes/meshPose.ts) exercise nearest-hit and finite shadow
traversal. The tilted triangle measures distance and normal transport. In
the shadow scenes the disk at the pole is 0.2 from the camera. A triangle
0.65 from the disk blocks the lamp at 0.9 and leaves the lamp at 0.4 visible.
The returned channels are hit distance, blocked status and a hit mask.

## Spherical geometry

`npm run witness -- s3-arcs s3-marched s3-pole s3-glass` measures short and long
ray lengths separately from endpoint distance, an equatorial camera, the
holonomy of an octant, incidence at the antipode and two glass crossings.
See [the derivations and scenes](scenes/spherical.ts).

Run the one-bounce [disk checks](scenes/spherical.ts) with

```sh
npm run witness -- s3-disk-short s3-disk-long s3-disk-blocked s3-disk-back \
  s3-disk-wide s3-disk-tilted s3-disk-antipode s3-disk-self s3-disk-self-blocked
```

For an axial disk the spherical right triangle gives tan α = tan(r)/sin(d).
The Lambertian response is proportional to sin²(α). The tilted disk uses
an independent projected-rim integral. The wide disk sees only the central
cap along a long arc because the opposite part of the disk blocks the rest.
The last two fixtures view the back of a scattering emitter. Its own light
returns after a full lap unless a blocker surrounds the antipode. Both
checks are necessary since an erroneous zero-length hit can also reproduce
the unobstructed radiance.

## Spherical bounding ball

Run `npm run witness -- --no-cache s3-capsule-return`. The
[capsule](scenes/capsuleReturn.ts) has half-height 0.145 along Y and radius
0.09. On the outward Z ray the disk at 0.15 lies inside the ball of radius
0.235. From a camera at 0.16 the first surface is at 2π − 0.25. From the
disk the hit is at 2π − 0.24, between the two shadow endpoints. The light
intensities cancel the spherical spreading and Lambertian factor so the
mean should be unit red with no green.

## Absorption in three geometries

The [absorption fixtures](scenes/absorption.ts) measure linear RGB in the
accumulation buffer. Run all 34 checks with

```sh
npm run witness -- --no-cache absorb-matched-h3 absorb-matched-e3 absorb-matched-s3 \
  absorb-glass-h3 absorb-glass-e3 absorb-glass-s3 \
  absorb-light-h3 absorb-light-e3 absorb-light-s3 absorb-light-ambient absorb-light-null
```

* A unit white lamp shines through a ball of radius ¼. With matching
  indices and σₐ = (0, 2 ln 2, 4 ln 2), the diameter gives (1, ½, ¼).
  Starting at the centre gives (1, 1/√2, ½). The latter also catches
  signed-zero errors in the spherical intersection.
* Move the camera 0.15 sideways from the centre and transport its
  direction along that displacement. The length L inside the ball is
  the other leg of a right triangle with hypotenuse 0.25. In H³,
  cosh L = cosh(0.25)/cosh(0.15). In S³ replace cosh with cos. In E³,
  L = 0.2. The tolerance distinguishes the three predictions.
* At index 1.5 the normal-incidence Fresnel reflectance is 0.04.
  Only two transmissions can reach the lamp in two bounces, so the
  diameter result is multiplied by 0.96². The red channel measures
  that factor independently of absorption.
* A white receiver and a calibrated light share the absorbing region.
  In E³ and H³ the camera path measures 0.05 and the point light is
  0.1 from the receiver. In S³ the illuminated face of an equatorial
  disk is 3π/2 away along every sampled ray. The coefficients in each
  test give (1, ½, ¼) over the two legs together. The E³ controls repeat
  the measurement with a uniform exterior and with a null boundary
  enclosing the final 0.04. The 0.002 shadow backoff affects visibility
  alone. Applying it to absorption makes the short-path tests fail.

## Media and soft beams

Run the [volume fixtures](scenes/intrinsicMedia.ts) and the
[aperture fixtures](scenes/intrinsicBeam.ts) with

```sh
npm run witness -- null-crossings-h3 null-crossings-e3 null-crossings-s3 \
  backscatter-h3 backscatter-e3 backscatter-s3 glow-ball-h3 glow-ball-e3 glow-ball-s3 \
  aperture-h3 aperture-e3 aperture-s3 aperture-long
```

* **Null crossings** measure (1, ½, ¼) through a filter. The eye and
  direct connection share a crossing budget. Reducing it by one must
  produce black for all three estimators. In S³ an extra filter at the
  antipode makes the 3π/2 connection cross the branch threshold.
* **Backscatter** isolates one collision on a translated camera ray.
  Independent quadrature integrates Beer attenuation on both legs,
  the per-channel scattering coefficient and the Henyey–Greenstein
  phase function over travel and the solid angle of the rear disk.
* **Glowing balls** measure integrated emission over a diameter L.
  With no bounces the result is ε(1−exp(−σL))/σ, or εL at σ = 0.
  Ignoring scattering uses σₐ. Including it uses σₐ + σₛ and checks
  the tracking estimator against that same expression.
* **Aperture cutoff** measures a white Lambertian receiver at axial
  distance d = 0.75 from a beam of half-angle δ = 0.33. For a ray at
  the emission cutoff the right triangle gives sin δ = |C(d)| sin α,
  where α is the view angle and C is cosh, 1 or cos. The aperture
  extends beyond that cutoff. Integrating cos θ / π over the visible
  cap gives sin²α, including for the S³ long connection. Direct light
  sampling, MIS and path sampling must each agree with this value.
  The S³ camera position also tests self-intersection at the pole.

## Hyperbolic geometry

`npm run witness -- h3-exact h3-marched h3-glass h3-point h3-sphere h3-far` checks both intersection
backends against hyperbolic distance, a transported normal, the angular defect
of a right triangle and a diffuse bounce into a white sky. A single on-axis
pixel checks transmission through both surfaces of a sphere, a finite shadow
query and reflection back past the camera. Calibrated point and sphere lights
check NEE and MIS. The far scene exercises a plane ten units away and a
sphere registered through its emissive material at the same distance. See the
[geodesic construction](scenes/hyperbolic.ts).

Run `npm run witness -- h3-open-box` to test a cube whose corners extend
beyond the Klein ball. An axial ray hits its face at 0.75. A diagonal ray
escapes, testing signed plane distance at large negative levels.

Run `npm run witness -- h3-disk-front h3-disk-back h3-disk-blocked h3-disk-pair h3-disk-tilted h3-disk-small`
to compare NEE, MIS and BSDF-only paths. The [disk fixtures](scenes/hyperbolic.ts)
use the Lambertian integral over a cap for an axial disk and the projected
rim area for a tilted disk. Scaling the whole setup by 0.05 probes the local
Euclidean limit. The pair has complementary colours, unequal selection
weights and a common sideways boost. The back face and the occluded disk
must each contribute zero.

## Colour primitive checks

`npm run witness:color` runs the shipped colour GLSL directly in headless Chromium/SwiftShader,
without a dev server or scene. It uses the same Playwright installation as the scene runner.
It checks reductions and channel selection at N=2,3,4, signed/HDR RGB projection, and a
nonidentity sensor response. Three deliberately broken shaders must compile and then fail
the numerical assertions: divide by three, select only three channels, and bypass the sensor.
This is a repeatable primitive gate, separate from the scene witnesses and static Vitest checks.
It runs before the scene sweep in the existing opt-in GPU CI job.

`npm run witness:wavelengths` compiles small scene fixtures, then executes their generated GLSL
with a test-only carrier containing four distinct wavelengths. It checks all six cameras,
a wavelength-dependent camera through the accumulator, arrival/spawn/copy, placed analytic
and marched geometry, properties/defaults, light and sky reads, the RGB-before-lift medium
clamp, phase continuation, medium shadow spawning/null crossings and the GRIN gradient/handoff.
Camera and current-ray carriers differ. Camera/placement uniforms have valid inputs, skies
have nonzero intensity, and the light row reads the actual packed texture. Deliberate carrier
loss/substitution, discarded packed RGB and conversion errors must compile and fail numerical assertions.
These probes use test-only observable evaluations, not a physical spectral colour model.
They share the standalone float-framebuffer runner with `witness:color` and run in GPU CI.

## Known failing witnesses — current (Sep 25 2026 sweep)

**Read this before diagnosing a red row.** Full sweep after the Sep 25 fixes (CHANGELOG.md):
**181 exact checks — 180 passed, 1 failed; 1 cross-check, agreed.** The one failure:

- `cube-cloud` — the render does not finish in time, section D below.

Resolved Sep 25: the four GRIN furnaces (section A — lenses rendered black, a region/material
id mix-up in the walker's exit test) and `softbeam-wall` (section B — an under-sampled check,
not a bias). `slab-albedo` (section C) was resolved in August. New since Sep 24 and in that
sweep: `tiny-sphere`, `tiny-sphere-light`, `sun-haze`, `fog-area-ignored`, `instance-lights-sky`
(each fails on the code before its fix).

**Not yet in a full sweep.** The sweep ran at commit c5f3543. The transport changes after it
(`Hit.ng`, the mesh margin, `maxNullCrossings`, the GRIN roulette, the derived tracking bound,
shadow rays aimed at the light point) had targeted runs only, and these witnesses were added with
them: `mesh-light-smooth`, `mesh-slab-albedo`, `mesh-scale-twin`, `null-budget-view`,
`null-budget`, `grin-long`, `shadow-aim-march`, `shadow-aim-far`, `shadow-aim-fog`,
`emit-sat-budget`.

**`cube-cloud` (updated Sep 25).** Since the lab page stopped starting its own render loop
under the runner, the runner takes control immediately; the failure is now the RENDER not
finishing within 8 minutes — consistent with a very long SwiftShader shader compile of
cube-cloud-ref's 25-object program (sdf-table-twin's unrolled arm compiles in ~110 s).

**Runner flake.** A check can report `ERROR: page.evaluate: TypeError: Cannot read properties
of undefined (reading 'readExport')` — the page's `app` was not ready when the runner read
back. It hit a different check on each of the two Sep 24 sweeps and never on a re-run of the
same scene. Re-run that scene before treating the row as red.

**GRIN spawn floor — RESOLVED (Oct 1 2026, docs/claude-grin-spawn-floor-plan.md).** In any
program with a GRIN medium, every fp-accurate spawn was floored at 0.001, so every medium segment
after a crossing skipped its first 0.001 (a 0.015 slab read 0.01400 thick, GRIN or not, whenever a
GRIN object was in the scene). The floor is removed. `guides-grin-substep`, `-substep-scatter`
and `guides-grin-elsewhere` gate it at the exact geometric transmittance.

**Several GRIN materials with NEE are extremely slow (open item, Oct 1 2026).** A scene with
four GRIN materials rendered with NEE took over 9 minutes for ONE sample on SwiftShader (each
GRIN material alone: 4–14 s per sample; no scene in the suite has more than one GRIN material).
Cause unknown; the guides witnesses therefore use one GRIN material per scene.

**The sky through the Luneburg lens reads 0.1% dark (open item, Oct 1 2026; no witness yet).**
In `grin` (a lossless Luneburg lens, n = 1 at its 'none' wall, under a constant sky), a pixel
that sees the sky through the lens must read exactly the sky: radiance is invariant through a
lossless region whose index is 1 at both ends. Measured over 1704 deterministic pixel-channels
(256 spp, salt 1234): −0.096% mean (largest 0.133%). Before the spawn floor was removed it read
+0.293%. Expected cause, not yet measured: the interior (n_in/n_out)² factor takes n_out from |T| at
the last drift, inside the wall rather than at it (grin.glsl, grin_finish); the floor's deeper
entry point had partly cancelled that.

**Thin dielectrics are one-sided (open defect, no witness yet).** On a FRONT-face hit of a
zero-thickness surface the dispatcher reports `region_to` = the surface's own region, which
carries the material's index, so a thin glass sheet refracts as if entering glass and never
exits (bent, darkened by η²); from its back both sides are air (η = 1). The same asymmetry is
what makes quad lights one-sided. The Validator's thin-surface warning ("will refract as
η = 1") is only true from the back. `rough-sheet` deliberately views its sheet from the back.

## The Aug 12 2026 sweep (historical record)

At the time the suite was not expected to be all-green: ten checks failed, in four unrelated
groups, each a standing marker for real work rather than an oversight. The current state is
the section above.

Sweep result: **153 exact checks — 143 passed, 10 failed; 1 cross-check, agreed.**

### A. The four GRIN furnaces — RESOLVED (Sep 25 2026): GRIN regions rendered black

| witness | before | after the fix | expected |
|---|---|---|---|
| `grin-furnace` | 0.3004 / 0.3065 / 0.3179 | 0.3989 / 0.3994 / 0.3996 | 0.4 |
| `grin-furnace-emit` | 0.2960 | 0.3997 | 0.4 |
| `grin-furnace-scatter` | 0.2949 / 0.2951 / 0.2953 | 0.3997 / 0.4001 / 0.4002 | 0.4 |
| `grin-furnace-hard` | 0.3067 | 0.4000 | 0.4 |

Not an energy loss: rendering `grin-furnace-hard` showed the lens itself nearly black (pixel
mean 0.07) with the rest of the frame at ~0.38, and the lens covers about a quarter of the
view. Cause: the walker's exit test compared `scene_region_at(p)`, a REGION id, with `med`,
which the dispatcher passes as a MATERIAL id. In these furnaces the lens is region 6 (after
the six wall planes) but material 1 or 2, so the walker "left" the lens on its first step,
rewound to just outside, re-entered, and repeated until the bounce budget ran out. Every GRIN
demo and the GRIN twins happened to have the lens as region 1 AND material 1, so nothing else
saw it. The walker now asks whether the MATERIAL at the point changed (`grin_inside` in
grin.glsl). These four furnaces are the only witnesses whose GRIN region and material ids
differ, so they are the regression gate for this class.

The remaining −0.1…−0.3% on `grin-furnace` is within tolerance (its per-salt sd is 0.15%).
Tempting "fix", measured and rejected (Sep 25): evaluating n exactly at the walker's exit and
event points (and adding the (n/n_wall)² factor on the straight micro-segment to the wall)
looks exact on paper but biased `grin-furnace-scatter` to 0.40101 ± 0.00002 over salts,
against 0.4000 for the shipped form. Velocity Verlet exactly conserves a nearby "shadow"
Hamiltonian whose index along the computed ray is |T|, so the walker's |T|-ratio factor is
the one consistent with the trajectory actually traced (grin.glsl, the grin_finish comment).

### B. `softbeam-wall` core — RESOLVED (Sep 25 2026): noise, not a bias

The core read 1.0326 against 0.99917 (+3.3%) with the nee and mis arms agreeing, which was
taken as a normalization bias in the softbeam Le. It was an under-sampled check. NEE samples
the whole aperture (r = 0.5) but only the sub-disk inside the cone (radius d·tanδ ≈ 0.1)
contributes, so 4% of samples carry all the signal (per-sample relative sd ≈ 4.9); the check
averaged an 80-pixel crop at 96 spp, a 7% standard error against a 1.2% tolerance, and the
runner's pinned salt reproduced the same unlucky draw every sweep. Six salts on the old crop:
0.9985 ± 0.030. A 3600-pixel crop inside the core at 384 spp: 0.9989 ± 0.0028. The check now
uses that crop and spp (fixture comment in index.ts).

Lesson for new `mean` checks on crops: estimate the standard error first (sample the check
with a few salts), and keep the tolerance at 3σ or more.

### C. `slab-albedo` — RESOLVED (Aug 12 2026): the epsilon batch closed it, GREEN at the exact values

Kept as the worked example of the red-and-documented discipline paying off. The four exact
plane-albedo checks were low by 2.7 / 1.9 / 1.1% at µ = 1, rising toward grazing — a **real
renderer bias** in the world-space surface-proximity constants. The resolution arc, in order:

- Diagnosis: **`docs/fable-epsilon-discipline.md`** (the graded investigation), then settled by
  measurement — a CPU walk mirroring the renderer's exact algorithm reproduced **all nine** dense
  measurements to ~1σ and split the bias roughly half/half between J1 (the `ray_spawn` normal
  offset) and J2 (the primitives' `t > EPSILON` acceptance floor + the walk's unrepaired
  fictitious-medium continuation), **interacting** (J1 masks J2 ⇒ one fix, never half).
- The falsifier: `slab-albedo-sparse` confirmed tenfold density scaling on cue (and caught its own
  first-version width bug — blue leaked out the sides; lateral margins now pinned by
  `slabAlbedo.test.ts`).
- The fix: **`docs/impl-plan-epsilon-discipline.md`** (rewritten by a six-agent adversarial audit
  before build) — provenance-based offsets (`Hit.eps`), fp-relative analytic tier, `t > 0` floors;
  mesh/marched/GRIN/shadow kept their magnitudes as named derived constants; `EPSILON` deleted.
- Post-fix filtered sweep (owner, Aug 12): **all rows green at the exact Chandrasekhar values** —
  including the interior-roulette arm (step 2's gate) and the aniso cross-check.

The expected values were never loosened along the way — hiding a measured bias behind a tolerance
is how the next real defect gets missed. (The full-suite re-gate after the batch was done by the
Sep 24 and Sep 25 sweeps.)

### D. `cube-cloud` — the Aug 12 investigation

*Superseded in part:* since Sep 25 the page no longer blocks — the runner takes control
immediately and the render does not finish within 8 minutes (the update in the current section
above). claude-improvements-2026-09.md Part 7 lists a third hypothesis, a runner stall. The
Aug 12 findings follow.

`ERROR: page.waitForFunction: Timeout 120000ms exceeded`. Investigated Aug 12, headless
SwiftShader, not resolved:

- the page loads in ~1 s, then **`window.app` never appears** — 400 s budget, still nothing;
- `page.evaluate` afterwards never returns, so the **main thread is hard-blocked**, which rules
  out "slow but progressing";
- the **compiler is not the problem**: `Compiler.compile` produces the 1361-line program in 45 ms;
- the emitted GLSL contains **no unbounded loops** — only the bounce loop (its twin `cube-cloud`
  renders fine in 3.6 s and does have the TLAS `while` walks);
- `cube-cloud-ref` is the half that hangs — 24 individually transformed rotated boxes as separate
  analytic objects, from the Aug 10 stage-4 batch. It had never been swept before this run.

Remaining suspect is SwiftShader's synchronous shader JIT on a 25-object unrolled program, which
would make it environment-specific rather than a renderer defect — **unverified**.

## Tiers: where a `mean` check's expected value came from

Until Aug 2026 every expected value here was a pen-and-paper number, so provenance never
needed saying. The subsurface work introduced expectations produced by a reference
implementation, and those are not the same kind of claim — so `kind: 'mean'` now carries an
optional `source`, and the runner reports the two tiers apart.

- **`exact`** (the default; every check written before the field existed) — the value is exact
  mathematics. Evaluating it in your head (`furnace = E/(1−ρ) = 0.4`) or iterating it to
  fourteen digits (Chandrasekhar's `H`, `tests/helpers/halfspace.ts`) does not change its kind.
  **A miss is a renderer bug.** Reported `FAIL`.
- **`cross-check`** — the value comes from a second, independent implementation of the same
  physics, with a statistical error of its own: a CPU Monte-Carlo reference for a configuration
  that has no closed form (anisotropic scattering, say). **A miss means the two disagree and
  both are suspects.** Reported `DISAGREE`, counted separately, and still non-zero exit.

Rules:

- A `cross-check` row **must** state `source.refTol` — the reference's own uncertainty. The
  runner adds it to `tol` (the render's noise budget) rather than letting a fixture merge them,
  so the table shows both halves and no defect can hide inside one fat number.
- `source.from` is one line naming the derivation or the reference; it prints in the row.
- **A reference must itself be gated.** `halfspace.ts` is pinned by `halfspace.test.ts` against
  single-scattering limits derived on paper, Chandrasekhar's moment identity, and the
  conservative constants — a reference nobody checks is a second opinion, not a reference.

## The gate policy (read before adding an `equality` check)

Every equality/twin check asserts a **bias gate** — pairwise |Δ frame-mean|/mean in
LINEAR HDR (`meanTol`) — plus exactly one **structure gate**:

- **χ² (default, parameter-free)**: arms re-render with the variance accumulation
  occupant; the runner computes per pixel-channel (a−b)²/(σ²ₐ+σ²ᵦ) against the
  MEASURED variance of each mean, averaged over the frame. Same integrand ⇒ ≈1 at
  any sample count; fireflies self-normalize. **Valid only when both arms share
  event coverage** (nee≡mis, sampler/placement/chart pairs).
- **`rmse` (opt-out)**: display-space (l/(1+l)) per-pixel RMSE on plain renders,
  threshold calibrated ~1.5× the measured noise floor at the declared budget.
  Required for:
  - **chance-hit pt arms** — their empirical variance cannot see rare events never
    sampled (a pt arm that never found the small light in 192spp has v=0 there and
    a systematically different mean → χ² explodes on pure noise);
  - **cross-backend twins** — marching vs closed-form differ deterministically at
    silhouette pixels; the converged IMAGES agree, the per-sample estimators don't;
  - **identical-stream arms** (average vs variance occupant) — χ² degenerates 0/0.

  A pt tripwire is deliberately loose: it catches gross breaks; converged pt
  equality remains the owner's GPU check (say so on the card).

## The render cache

Because renders are deterministic (pinned salt, below), a frame is a pure function of
its inputs, and the runner memoizes it: `.witness-cache/` (gitignored) stores FRAMES
keyed by sha256 of (per-pair compiled-shader digest + scene/strategy/initialParameters
JSON [computed in-page by `__witnessDigest`] + a global hash of `src/**/*.ts`,
`src/glsl/shared/*.glsl`, and `public/` assets + size + spp + salt + mode).

- **Frames are cached, never verdicts** — editing a check/gate re-evaluates against
  cached pixels with no invalidation needed.
- **Granularity**: a component/core `.glsl` edit invalidates exactly the scenes whose
  EMITTED shaders change; any `.ts` edit under `src/` invalidates everything (coarse
  but sound — uniform compute closures live in TS and are invisible to shader
  sources); `glsl/shared/` is globally hashed because the env-bake template compiles
  outside the per-pair digests.
- `--no-cache` skips reads (still writes) for a paranoid full re-render.
- A no-change sweep re-renders nothing; a post-batch sweep re-renders only affected
  scenes.

## Determinism: the pinned salt

The runner pins `resetSalt` (`WITNESS_SALT` in tools/witness.mjs) for EVERY render —
§2.11 reproducible mode. Two consequences:

- **Identical-stream checks are valid.** Unpinned, each page's salt depends on how many
  accumulation clears its lifecycle happened to run (selecting the already-active
  strategy-0 renderer vs switching renderers differ), so two arms of a near-zero-rmse
  check could silently land on different salts — thinlens-zero once read 26% rmse of
  pure decorrelated noise while the pinned arms are bit-identical at 512spp.
- **Chance-hit pt frame means are ONE fixed realization.** They are heavy-tailed
  (a single firefly can move a 160×120 frame mean by ~2%; sky's pt arm ranged 2–13%
  across salts), so their `meanTol` gates are calibrated AT the pinned salt and mean
  nothing at any other salt. Changing `WITNESS_SALT` re-rolls every pt tripwire —
  recalibrate them if you touch it.

## Picture checks and `identical`

A `mean` check reads `radiance` unless it names another `picture` the renderer keeps (an AOV
listed in `measurement.aovs`, or `variance`). A render reads every picture its renderer keeps,
and each is cached under its own key, so a check of one picture never replays another; the
radiance keeps its old cache key.

`kind: 'identical'` compares one picture of two strategies at the pinned salt BIT FOR BIT. It
is for pairs that must draw the same random numbers and do the same arithmetic on that picture:
the same strategy with and without extra pictures, or estimators that differ only after the
picture is fixed. `guides` uses it for its AOVs under pt and pt-nee and under maxBounces 4 and
0, and for radiance and variance with and without the AOVs. The χ² and rmse gates do not fit an
AOV: it has no variance picture, and the rmse statistic's l/(1+l) tone map has a pole at −1,
near a normal picture's mean.

## Tiled checks

`kind: 'tiled'` checks that tiling does not change the image. In one page, the runner
renders the scene with `app.renderTiled` (HDR and PNG), then in one piece at the same
size, spp and pinned salt, saved through `app.save`. It catches the four
downloads and requires the HDR pixel bytes (everything after the resolution line) and
the PNGs' inflated image data to be identical, byte for byte. The headers are not
compared, since the stamps carry the date. `tileSize` (a multiple of 64, the blue-noise
tile) should leave partial tiles at the right and bottom edges; `cornell-area` uses 64
at 160×120, a 3×2 grid. The check reads files, not frames, so it is never cached. It can
fail: with `renderTiles` not setting the tile's pixel offset, about 70% of the bytes
differ.

## Perf checks (`--perf` mode)

`kind: 'perf'` rows measure **ms per accumulation frame** and run ONLY under
`npm run witness -- --perf` — a separate mode with a separate browser: the numeric
sweep deliberately uses SwiftShader (deterministic software rasterizer, cacheable
frames), but timing a software rasterizer misjudges bandwidth-bound work, so perf
launches the REAL GPU (ANGLE Metal on macOS; the runner prints the GL renderer string
first, and warns loudly on a SwiftShader fallback — rerun `--headed` for guaranteed
hardware). Methodology: warmup frames outside the clock, then 3 timed batches via
`extendProduction` (steady-state accumulation, no resets), each closed by an hdr
readback as the sync barrier; the row reports the MEDIAN ms/frame plus all batches.

Policy: perf rows are **report-only** (always PASS — milliseconds are machine state,
never a sweep gate) and never cached. The numbers are read across adjacent rows:
`perf-cloud` vs `perf-cloud-frame` is the placement-record-tier delta; future accel
occupants (wide/compressed BVH nodes) add arms to the same fixture. Run perf alone on
a quiet machine and compare within one run, never across machines or days.

## Adding a witness

One fixture file (or a new export in an existing family file) under `scenes/` with
the derivation in comments, plus one entry in `index.ts` with `exercises`/`expected`
prose and the `witness` block. Budgets: default 160×120; pick `spp` so mean checks
have ~10× tolerance headroom and χ² arms are past the transient. Calibrate any
`rmse` threshold by running the check and setting ~1.5× the measured value.
Witness protocol for derived-number scenes: RR off, no unrelated features.
