# Other subsurface models: the survey, and where each one lands

**Status (Aug 13 2026).** Research record + owner decisions. **Nothing here is built.** This
document is the companion to [`fable-subsurface.md`](fable-subsurface.md), which owns the
random-walk build we already have; this one surveys what *else* exists and sorts it by the only
question that turns out to matter architecturally.

**Naming.** Prefixed by author per the CLAUDE.md convention (`fable-` docs were authored by
Fable; this one by Opus 5). Rename freely if you'd rather the docs read as one voice.

**Owner decisions that shaped this document (Aug 13 2026, settled):**

1. **Once an integral is set up, we do not change it.** No approximation is allowed to
   masquerade as an estimator of an integral we can already compute exactly.
2. **The program will have room to define *other* integrals.** The cheap subsurface models are
   not rejected — they are *relocated*. They live in that future room, not in the estimator.
3. **For now we proceed with the unbiased options only.**

**This supersedes [`fable-subsurface.md`](fable-subsurface.md) §10's bullet** "Building a
diffusion / dipole / BSSRDF model at all". That bullet is now too strong: the models are
deferred to a category, not refused. **The edit to that file awaits your word** — I have not
touched it.

---

## 0. The three categories, and why the boundary between B and C is the whole document

[`fable-strategy-taxonomy.md`](fable-strategy-taxonomy.md) pins **estimator = bias-free by
contract**. Applying that rule to the subsurface literature sorts it into three piles, and the
second and third are the ones people habitually confuse.

| | category | what it is | where it lands | now? |
|---|---|---|---|---|
| **A** | **Same integral, better estimator** | changes only *how we sample*; the converged image is bit-identical | `estimator.*` | **yes** |
| **B** | **A different integral, computed exactly** | a different medium or a different transport theory, then integrated without approximation | new occupant / `measurement.*` | **yes** |
| **C** | **An approximation of an integral we can already compute exactly** | a closed-form stand-in for a random walk we are capable of running | the future "other integrals" room | **no — catalogued in §5** |

The B/C line is sharp and it is not about accuracy:

- **Non-exponential free flights are B.** Correlated scatterers really do produce a
  non-exponential transmittance. It is a different physical model, and we would integrate it
  exactly. It is not an approximation of anything we already compute.
- **A dipole is C.** It is a closed-form answer to the *same* transport problem our walk solves,
  obtained by assuming a flat semi-infinite slab. It is a cheap wrong answer to a question we can
  already answer correctly.

Category C models are still worth having in a research tracer — the ability to render the same
scene under diffusion and under the walk, and *see the difference*, is a genuinely valuable
instrument. That is precisely why they belong in a declared measurement room with a bias-ledger
entry, and why their gate is a **reported difference against the walk**, never a χ² equality.

---

## 1. Category A — the only unbiased sampling win on the table: Dwivedi guiding

Also called zero-variance guiding, path stretching, or the asymptotic scheme. It is the one
technique in this survey that changes nothing about what we compute.

### 1.1 What it is

Křivánek & d'Eon took Dwivedi's neutron-transport work on *deep penetration problems* (reactor
shield design, where blind MC gets one particle in a billion through) and applied it to
subsurface walks. The theory says: sample from the product of the transport kernel and the
*solution*. We don't know the solution, so we substitute an approximation — and crucially,
**the estimator is unbiased no matter how bad that approximation is.** Accuracy of the guess
affects variance only. That is the property that makes this an `estimator` axis.

The approximation used is the **discrete asymptotic mode of Case's singular-eigenfunction
expansion** for a flat half-space under white-sky illumination: `L(x,µ) ≈ φ₀(v₀,µ)·e^(−x/v₀)`,
throwing away the continuous (transient) spectrum. `v₀` is the classical diffusion eigenvalue,
a function of the single-scattering albedo alone.

Two modifications, and they must be made together:

```
distance     p(s) ∝ exp(−sσ)·exp(−x/v₀)  ∝  exp(−sσ′),   σ′ = σ(1 − µ/v₀)
                    transmittance  solution                    ← path stretching

direction    p(µ) ∝ v₀/(v₀ − µ)
```

`µ` is the direction cosine against the half-space normal. Stretching alone is not enough —
Dwivedi's own contribution was showing the direction sampling must change with it or the
variance reduction is not robust. Azimuth stays uniform. The path weight picks up the
classical/guided pdf ratio, and the whole thing is MIS-combined with classical sampling.

Cycles' shipping form is already transcribed in [`fable-subsurface.md`](fable-subsurface.md)
§8 Step 5 — their `L` is an analytic fit to `v₀`, and their direction inversion
`cos θ = L − (L+1)·exp(−ξ·ln((L+1)/(L−1)))` is exactly the closed-form inverse of `p(µ)` above.
Those two independently-sourced expressions agreeing is a good sign for the transcription.

### 1.2 MEASURED (Aug 13 2026) — the probe ran, and it changed the answer

**`npm run probe:dwivedi`** (`scripts/probe-dwivedi.ts`, on `tests/helpers/dwivedi{,Walk}.ts`,
gated by `tests/helpers/dwivedi.test.ts`) implements the scheme on the CPU against the half-space
whose exact albedo we already own. It refuted the hypothesis it was written to test and found a
different, sharper limit. **Both results below are measurements, not predictions.**

**Isotropic — a real win that does NOT decay with albedo:**

| α | classical collisions | guided (c = 0.75) | variance ratio | efficiency |
|---|---|---|---|---|
| 0.8 | 2.9 | 1.8 | 0.67× | **2.32×** |
| 0.95 | 8.8 | 5.0 | 0.59× | **2.99×** |
| 0.9906 (C = 0.8) | 25.6 | 13.4 | 0.58× | **3.31×** |
| 0.9964 (porcelain) | 44.2 | 22.6 | 0.58× | **3.38×** |
| 0.9981 (skin's α) | 62.4 | 31.6 | 0.58× | **3.38×** |

My §1.3 reasoning — that `v₀ → ∞` makes the tilt vanish and must kill the win — **was wrong**.
The tilt is *per step*, but the walk lengthens at the same rate, and a small persistent drift
compounded over 60 collisions displaces the walk a long way. The two effects nearly cancel. Every
albedo column agrees with Chandrasekhar's exact value, so the estimator is unbiased throughout.

**Anisotropic — it inverts to a loss, and immediately.** At skin's albedo, each `g` at Cycles'
own blend fraction:

| g | Cycles' c | HG peak/trough | collisions | variance ratio | efficiency |
|---|---|---|---|---|---|
| 0.0 | 0.500 | 1× | 62 → 39 | 0.62× | **2.60×** |
| 0.2 | 0.182 | 3.4× | 69 → 57 | 2.57× | **0.47×** |
| 0.4 | 0.108 | 12.7× | 79 → 69 | 4.93× | **0.23×** |
| 0.6 | 0.062 | 64× | 96 → 85 | 15.69× | **0.07×** |
| 0.8 | 0.028 | 729× | 130 → 121 | 2.86× | **0.38×** |

Not a diminished win — **worse than not guiding, from g = 0.2 onward**. The mechanism is exact
and the course notes state it themselves: the direction sampler draws from the **solution alone**,
which is justified *because* the phase function is assumed constant. HG at g = 0.8 has a
peak-to-trough ratio of 729, so a proposal blind to that lobe injects that swing at every guided
vertex and it compounds over ~100 collisions. The estimator stays unbiased (the albedo columns
agree); the variance dies. Cycles' `|g|`-dependent fade does not rescue it — those rows *are* its
fade. A 64× sample increase at g = 0.8, c = 0.5 still read 0.43 against a true 0.75, with the
maximum weight still climbing: a tail, not a bug.

**The architectural consequence, and it is the finding that matters.** Cycles can afford to guide
because it switches to **isotropic scattering after bounce 9** — precisely the substitution
[`fable-subsurface.md`](fable-subsurface.md) decision 5.2 rejects by name. Its bounce-9 switch and
its Dwivedi guiding are not two independent optimizations: **the first is the precondition for the
second.** Holding 5.2 removes that precondition, and the probe shows what is left.

**Limits of the probe, unmeasured:** monochrome (chromatic `v₀` is per channel), index-matched
(our boundary is refractive, with TIR), and it scores a *bounded* indicator — a walk escapes or it
does not — so its variance headroom is smaller by construction than an image estimator's. Read the
collision column as the solid number.

**A bug the probe caught on the way through** is recorded in §2: our transcription of Cycles'
`v₀` fit parses wrong, and because Dwivedi is unbiased for *any* `v₀`, it would have rendered
correct images while silently delivering almost nothing.

### 1.2.1 The similarity substitution, measured (Aug 13 2026)

Since Cycles' isotropic switch is what makes its guiding viable (§1.2), the owner asked whether
"assume isotropic but change the mean free path" should exist as a declared **option**, and
Dwivedi then be reconsidered on top of it. The probe measures both halves.

The substitution is `σ_s′ = σ_s(1−g)`, `σ_a′ = σ_a`, `g′ = 0`. At skin's coefficients
(α = 0.9981, g = 0.8) that is `α′ = 0.99057` and `σ_t′ = 0.20152` — **the mean free path becomes
5× longer**, which is the term it is easy to drop and which makes a fixed geometric thickness a
different optical thickness in the two media.

**Accuracy is violently thickness-dependent.** Reflectance and transmittance vs *geometric*
thickness in authored free paths:

| T | R authored | R reduced | ΔR | T̄ authored | T̄ reduced | ΔT̄ | collisions |
|---|---|---|---|---|---|---|---|
| 0.5 | 0.0280 | 0.0465 | **+66.2%** | 0.9709 | 0.9526 | −1.9% | 0.6 → 0.1 |
| 1 | 0.0585 | 0.0896 | **+53.0%** | 0.9392 | 0.9081 | −3.3% | 1.2 → 0.2 |
| 2 | 0.1252 | 0.1669 | **+33.3%** | 0.8690 | 0.8282 | −4.7% | 2.8 → 0.5 |
| 5 | 0.3011 | 0.3362 | **+11.7%** | 0.6816 | 0.6494 | −4.7% | 9.1 → 1.6 |
| 10 | 0.4875 | 0.5022 | +3.0% | 0.4739 | 0.4635 | −2.2% | 20.8 → 3.7 |
| ∞ | 0.7514 | 0.7591 | +1.0% | — | — | — | 130.5 → 25.3 |

**`porcelain`'s vessel wall is 0.6–5 free paths, so the error on the hero shot is +12% to +66%.**
The semi-infinite number everyone quotes (1%) is the best case and is the only regime a half-space
can see — which is why the walk gained a thickness parameter for this question.

**The mechanism is named by the transmittance column staying almost unchanged (−2% to −5%) while
reflectance moves by two thirds.** The substitution preserves forward transport — that is exactly
what the reduced `σ_t` encodes — and **destroys low-order backscatter**. A forward-scattering
medium sends very little straight back after one or two collisions; its isotropic twin sends a
lot. On a thin wall the return *is* low-order, so the substitution changes precisely the signal
that makes thin translucency read. It is consistent with `fable-subsurface.md` §8 Step 3's finding
that similarity is a statement about the hemispherical total and is false per-direction.

**And the speedup decomposes — only part of it is a speedup:**

```
authored + classical    129.7 collisions      the honest baseline
reduced  + classical     25.5                 5.08×  ← buying a DIFFERENT ANSWER
reduced  + dwivedi        13.3                1.92×  ← buying the SAME answer faster
                                              ─────
                                              9.75×  quoting this as "Dwivedi is 10×" is false
```

**Verdict.** §7 has the recommendation; the short form is that the substitution is worth having as
a *declared, measurable* category-C option — the 1%-to-66% spread is itself a result worth being
able to see, and `porcelain-array` is already the instrument — but it should **not** be adopted as
the enabler for guiding. That trade buys 1.92× of honest speedup by accepting up to 66% error on
exactly the shapes subsurface exists to render.

**Decision 5.2 is vindicated by these numbers rather than overturned.** It says: "If this costs us
render time, that is the price of the correct answer and we pay it." The price is now measured —
about **5×** on skin-like media — and so is what it buys: up to **66%** on a thin wall.

### 1.3 The literature's numbers (superseded by §1.2 for our operating point)

The paper's own half-space test — flat, **index-matched**, white sky, i.e. the exact conditions
the scheme was derived for, so an upper bound on what we could see:

| single-scattering albedo | variance vs classical |
|---|---|
| 0.4 | **1.0× — no gain at all** |
| 0.8 | 2.7× |
| 0.95 | 5.3× |
| 1.0 | **degenerate — classical is already zero-variance** |

Both endpoints are duds, for different reasons. At low albedo the assumed exponential shape
simply doesn't match the true solution near the boundary, where the transient terms dominate.
At `α = 1` the walk's weight never changes, so in the white-sky test there is nothing to reduce.

**§1.2 supersedes what I inferred from this table.** I read the α = 1 degeneracy as implying the
win must fade toward our operating point; the measurement says it does not (isotropically), and
that the real cliff is anisotropy instead. The table remains useful as the literature's own
variance-only accounting, and as the calibration target the probe reproduces qualitatively.

### 1.3 What it assumes, and how each assumption collides with our decisions

| assumption | collision |
|---|---|
| **isotropic phase function** | The derivation samples direction from the solution's angular part alone *because* the phase function is constant. Decision 5.2 keeps true HG at every bounce, with skin at `g = 0.8`. This is why Cycles fades guiding out as `\|g\|` grows (`guided_fraction = 1 − max(0.5, \|g\|^0.125)`). d'Eon & Křivánek 2020 handles anisotropy properly — **read that before transcribing Cycles' fade.** |
| **flat half-space aligned with the entry normal** | The guiding normal is fixed at the refraction event and carried for the whole interior walk. This is an assumption about the *proposal*, not the integrand, so MIS keeps it unbiased on any geometry — the one place a semi-infinite assumption is harmless. |
| **index-matched boundary, white sky** | Ours is refractive and the illumination is whatever the scene has. Costs efficiency, never correctness. |
| **one albedo** | `α` is per channel, so `v₀` is per channel, so **which channel guides?** This is the same question `medium_survival` answered with max-component, and it deserves the same explicit argument rather than a default. |

### 1.4 Where it lands in our architecture — and it is *not* "one file, one registry line"

I want to correct my chat framing here too. Equiangular was cheap because it added a *light
sampling* technique at a site that already dispatched over techniques. Dwivedi is not that
shape. It modifies **two seams in lockstep**:

1. the **distance sampler** in [`transport/volume/analytic`](src/components/transport/volume/analytic) — `σ′ = σ(1 − µ/v₀)`;
2. the **phase direction sampler** at the kernel site ([`techniques/kernel/kernel_phase.glsl`](src/components/transport/techniques/kernel/kernel_phase.glsl));

then MIS-combines the pair against classical. Neither half is correct alone. Three consequences
worth settling before any code:

- **The axis shape.** Something like `estimator.interiorGuiding: 'none' | 'dwivedi'`, but it is
  a *paired* variant of an existing arm rather than a new registry occupant, so it does not fit
  the family pattern cleanly. This is the interface conversation to have first.
- **PathState growth.** The entry normal and `v₀` must be carried through the interior walk.
  The v1.5 `LightQuery`/`prev_query` batch established exactly this pattern — a generated
  constructor filling a PathState field with transport-emitted policy — so there is a precedent
  to follow rather than a new mechanism to invent.
- **MIS on top of MIS.** The analytic arm *already* runs chromatic channel-MIS. Layering
  Dwivedi's classical-vs-guided MIS over that is the genuinely delicate part, and it is where I
  would expect a silent bug to live. Recall §6.1's lesson: the tell for the last one was a clamp
  that shouldn't have been needed.

### 1.5 Gate

The good news: this is the one item in the survey your existing machinery gates perfectly.
Bias-free ⇒ **χ² equality against the unguided arm** (identical stream, same integrand — the
equiangular pattern exactly), plus **σ/µ** for the variance claim and **`--perf`** for the cost
claim, which §1.2 says is the real claim. `sss-lab` and `slab-albedo` are the natural scenes;
`slab-albedo` is especially apt because it is a genuine half-space, i.e. the scheme's best case,
so a *failure* there would be unambiguous.

### 1.6 The follow-ups, not for now

- **Meng et al. 2016** — fixes the back-lit and thin-geometry cases the original handles badly.
- **d'Eon & Křivánek 2020** — the anisotropic-scattering treatment. Given decision 5.2 this is
  arguably not optional, only later.
- **Gouder et al., CGF 2025 — data-driven Dwivedi.** Current SOTA: learns a radiance field
  **only at the volume boundary**, so it skips the 3D caching that volume path guiding needs,
  and reports parity-or-better against it on production light rigs. The right shape for us
  eventually — boundary-only data is cheap and our rail already carries scene-scale tables.

---

## 2. Category B — phase functions (`volume_scattering/`)

Genuinely one folder + one registry line: the dispatch is generated over present models
([`materials.ts:618`](src/compiler/generate/features/materials.ts#L618)) and `rayleigh` already
proved the second occupant. *(The family README still says "one occupant today" — stale.)*

### 2.1 Draine, and the fact that makes it the obvious next occupant

Jendersie & d'Eon 2023. The Draine phase function is a **two-parameter family** that contains
three of the functions we care about as special cases:

```
                1        1 − g²              1 + α cos²θ
φ_{α,g}(θ) = ───── · ──────────────────── · ─────────────────
              4π     (1 + g² − 2g cosθ)^3/2   1 + α(1 + 2g²)/3
```

- `α = 0`  →  **Henyey–Greenstein**
- `α = 1`  →  **Cornette–Shanks**
- `g = 0, α = 1`  →  **Rayleigh**

We currently ship `hg` and `rayleigh` as separate occupants. Draine is the one-parameter bridge
between them, and it hands us Cornette–Shanks for free. For a renderer whose whole thesis is
swappable components, a family that *contains* two existing occupants is an unusually good fit.

Their actual contribution is the **HG+Draine blend** for water droplets:

```
φ_fog(θ) = (1 − w_D)·φ_{0,g_HG}(θ)  +  w_D·φ_{α,g_D}(θ)
```

fitted against tabulated Mie (η = 1.333, log-normal diameters σ = 0.25, averaged 400–700 nm), with
a second fit reducing all four parameters to a single intuitive dial — droplet diameter `d` in
µm, valid `5 < d < 50`:

```
g_HG(d) = exp(−0.0990567/(d − 1.67154))
g_D (d) = exp(−2.20679/(d + 3.91029) − 0.428934)
α   (d) = exp(3.62489 − 8.29288/(d + 5.52825))
w_D (d) = exp(−0.599085/(d − 0.641583) − 0.665888)
```

It matches **95% of the Mie phase function's energy** (the forward half) across that range, and
beats 2×HG and 3×HG mixtures decisively (their Fig. 3). It misses the weak backscatter peaks —
fogbow and glory — which they state outright and which is the honest limitation.

**The one real implementation cost, and it is not trivial.** Draine's CDF is analytic, but
inverting it requires the substitution `u → (1 + g² − u²)/(2g)` to kill the square root, after
which the sample is a root of a **quartic**. A closed-form quartic solve in fp32 GLSL is doable
but delicate, and it is exactly the kind of thing that is fine on desktop ANGLE and wrong on
SwiftShader. Budget for it; transcribe from the supplemental, not from memory. `hg` stays as the
occupant with the trivially exact sampler.

### 2.2 The rest of the phase shelf

| occupant | what it adds | cost |
|---|---|---|
| **two-term HG (TTHG)** | a real backscatter lobe, which single HG structurally cannot produce; used for skin and milk | ~40 lines, sampling is 2-lobe discrete selection + summed pdf |
| **tabulated Mie** | true Mie for a stated droplet distribution, no fit | needs an inverse-CDF table → a `records` rail tenant. The substrate exists; this is the first phase-function tenant |
| **blur-lerp** | the look from your own `~/Code/PathTracer`: `normalize(mix(d, random, blur²))`, "0 = forward, 1 = isotropic" | already flagged in memory as a genuinely different function, not an HG reparameterization. **The work is deriving its pdf** — `sss-presets` currently declares a mean-cosine substitution instead, exact only at `blur = 1` |
| **SGGX microflake** (Heitz 2015) | anisotropic media — fur, fabric, fibers | **not a phase-only change.** σ_t becomes direction-dependent, so it is a new medium kind, not a new occupant |

---

## 3. Category B — different transport theories

### 3.1 Non-exponential free flights

Correlated scatterers — the kind cloud condensation and fractal aggregation actually produce —
do not give exponential transmittance. The line of work:

- **Davis & Xu 2014** — the physics.
- **Wrenninge, Villemin & Hery 2017 (Pixar)** — applied it to path-traced SSS as an *artistic*
  control. RenderMan ships it.
- **d'Eon 2018; Jarabo et al. 2018** — generalized transfer equations for correlated particles.
- **Bitterli et al. 2018** — the generalized path integral that keeps **reciprocity**, which is
  what makes it safe to use with the full range of MC algorithms rather than a special-case hack.

This reaches appearance no `(σ_s, σ_a, g)` triple can: it changes the *shape* of the exit
profile, not its parameters. Under §0 it is squarely B — a different integral we would compute
exactly — so it takes a `measurement.*` declaration and its own bias-ledger line, in the same
spirit as `measurement.scattering`.

Note the tension with existing machinery, which is real and should be scoped before committing:
non-exponential transmittance breaks the memoryless property that both the analytic channel-MIS
sampler and the delta-tracking lottery rest on. Bitterli's framework is the thing that tells you
what replaces them. This is a bigger batch than it looks.

### 3.2 Granular and aggregate media

- **Meng et al. 2015** — multi-scale modeling of granular materials.
- **Müller, Papas, Gross, Jarosz & Novák 2016** — grain scattering distribution functions (GSDF)
  for intra-grain transport, extended **shell transport functions** (STF) for high-order
  scattering across heterogeneous mixtures of grain sizes; 2.5–5× over path-traced reference.

**This one straddles the line and I want to be exact about it.** Path-tracing an explicit cloud
of grains is B — a different, exactly-computed integral. The GSDF/STF *acceleration* is C — an
approximation of that integral. Both halves are interesting, and they are separable: the
explicit version is the reference the aggregate version is measured against.

The reason to care here specifically: **you already render 194k–1.4M instanced spheres.** A
granular medium *is* a cloud of instanced scatterers, and this literature is the theory of when
you may stop tracing them individually. The reference half is nearly free for you — it is a
`.inst` cloud with the right material — and no other WebGL2 tracer is positioned to run that
experiment.

---

## 4. The near-term plan (unbiased only)

Ordered by value per unit of risk, not by interest.

**1. Draine phase occupant.** Category B, additive, touches nothing that exists, and its gate is
the family's standing χ² pdf-histogram obligation (the `ggx.test.ts` pattern) plus an
`hg`-equivalence witness at `α = 0`, which is an *exact* twin — the strongest kind of gate we
have. The quartic sampler is the only real risk and it is contained inside one file.

**2. Dwivedi guiding — PROBED Aug 13, and the probe says NOT AS PUBLISHED.** §1.2 measures a real
2.5–3.5× for isotropic media that holds to α = 0.998, and a *loss* from g = 0.2 onward. Our
flagship subsurface materials are forward-scattering by design and decision 5.2 guarantees they
stay that way, so the published scheme does not earn its cross-cutting seam churn.

**On enabling it via the similarity substitution (owner's question, Aug 13).** Build the
substitution — but not for this reason, and not wired to this. Two separate recommendations:

- **YES to `measurement.scattering: 'similarity'` as a declared category-C option**, for its
  research value. It is cheap (a medium-to-medium map in the authoring/planner layer; no GLSL, no
  seam), it goes in the "other integrals" room with a bias-ledger entry, and the 1%-to-66%
  thickness spread §1.2.1 measured is a genuinely interesting thing to be able to *see* — the
  `porcelain-array` wedge already exists to show it. **Pin one distinction when building it:** a
  user authoring reduced coefficients directly is category B and always legal; the renderer
  silently substituting them is category C. The option must be an explicit declaration, never an
  automatic reduction, or we reproduce the Cycles two-modes-forever problem
  ([`fable-subsurface.md`](fable-subsurface.md) §4).
- **NO to treating it as the enabler for guiding.** The decomposition in §1.2.1 is the argument:
  of the 9.75×, only **1.92×** is honest speedup; the other 5.08× is a different picture. Paying
  up to 66% error on thin walls — the shapes subsurface exists to render — to unlock 1.92× is a
  bad trade, and it would weld an `estimator` axis to a `measurement` approximation, which is the
  category confusion §0 exists to prevent.

Three ways forward for guiding itself, in the order I'd take them:

- **Re-probe against d'Eon & Křivánek 2020**, which treats anisotropic scattering properly rather
  than assuming it away. That is the paper the measurement points at, it extends the same CPU
  file, and it costs no renderer change to evaluate. **This is the actual next step if we want
  this technique.**
- **Build it gated to near-isotropic media** (`|g|` below some measured threshold — the sweep puts
  break-even between g = 0 and g = 0.2). Honest and cheap, but the media it would serve are
  mostly our lossless fog and haze scenes, not the dense subsurface materials that motivated it.
- **Drop it.** Defensible on this evidence, and cheap to revisit — the probe is committed.

**3. TTHG or tabulated Mie**, whichever a scene actually wants. Both are B, both are cheap, and
tabulated Mie would be the phase family's first rail tenant.

Deliberately *not* in the plan: non-exponential flights (real, but a substantial batch that
disturbs both distance samplers), granular aggregates (wait for a scene that wants it), and
everything in §5.

---

## 5. Category C catalogue — the future "other integrals" room

Not now. Recorded so the decision is informed when the room exists.

### 5.1 The cost is shared, and it is the whole decision

Every model below needs the same three pieces of machinery, which is the argument for building
the *family* rather than any one model:

1. **Probe rays** that resample an exit point on the same object — in our terms, an intersection
   query restricted to one region. We have `Hit.region_owner`, generated `scene_region_at`,
   region-keyed queries and `intersection.anyQuery`, so this is cheaper for us than for most
   renderers.
2. **Axis + radius MIS** — pbrt samples 3 probe axes × channels and MIS-weights.
3. The **`S_w` Fresnel transmission term** at both boundary crossings.

Plus two production constraints: geometry must be closed (our Validator already checks
watertightness — Pixar reports single-sided meshes make the walk "march and march and never
exit"), and cross-object bleeding needs an explicit group id (Arnold's "SSS Set Name"), which we
have no concept of.

### 5.2 The models

| model | source | one line |
|---|---|---|
| **Christensen–Burley normalized diffusion** | Pixar 2015 | The one to build **first** if the room opens. Sum of two exponentials, analytic profile, **analytic importance sampling**, no tabulation, three published parameterizations (searchlight / diffuse transmission / alt. scattering distance). Empirical, and it beats physically-derived dipoles against MC for many common materials. Cycles' and appleseed's fallback, so our numbers become comparable |
| **Photon beam diffusion** | Habel, Christensen & Jarosz 2013 | Best accuracy-per-complexity among physical models: diffusion integrated along the refracted beam, **5 samples** where quantized diffusion needs 66 Gaussians, doesn't diverge at the source, and with the κ correction exceeds quantized diffusion's fidelity. Fills pbrt's tabulated profile |
| **Directional dipole** | Frisvad, Hachisuka & Kjeldsen 2014 | First analytic BSSRDF taking the **incident direction** into account (ray sources, not point sources); reduces to the classical dipole at normal incidence, so it is a strict superset and a clean A/B |
| classical dipole | Jensen et al. 2001 | The historical baseline. Build it as the *control*, not as a feature |
| quantized diffusion | d'Eon & Irving 2011 | Fixes the dipole's over-blurring with 64 Gaussians. Superseded by PBD in practice |
| tabulated BSSRDF | pbrt-v4 | PBD's profile tabulated with exact importance sampling. Note pbrt assumes perpendicular incidence to cut the table to 2D — a real accuracy statement the directional dipole doesn't need |
| dual-beam / searchlight | d'Eon 2013 | More reference than production model — see §6 |
| **learned shape-adaptive** | Vicini, Koltun & Jakob 2019 | A CVAE sampling the exit point directly, conditioned on material *and* a low-order polynomial fit of local geometry (curvature, thickness, corners, cylinders, tori). The principled answer to "the dipole assumes a plane." Public code |
| learned, sphere-traced | Leonard et al. 2021 | CVAEs for **sphere-tracing** SSS — unusually relevant given `LEAF_SDF` and `defineSDF` |
| neural BSSRDF | Thomson et al. 2023 | Heterogeneous interiors |

Blocker on all three learned models: NN inference in a WebGL2 fragment shader. Not impossible —
weights in the rail, unrolled matmuls — but that is a project, not an occupant.

### 5.3 One idea worth stealing without the rest

NVIDIA's SIGGRAPH 2025 hybrid **path-traces single scattering and uses a diffusion profile only
for multiple scattering** (with ReSTIR accelerating the single-scattering half). The
decomposition is the insight and it is independent of the real-time machinery: diffusion's
worst artifacts in thin and curved regions — nostrils, ears — are largely a *single*-scattering
failure, and that is the cheap term to path-trace exactly.

---

## 6. Free reference material for the witness suite

d'Eon's **[Hitchhiker's Guide to Multiple Scattering](https://eugenedeon.com/hitchhikers)** is a
book of exact transport solutions with C++ Monte Carlo reference code and cross-checked
Mathematica worksheets — including **the albedo problem with Fresnel reflection**, which is
exactly the configuration `sss-furnace` and `slab-albedo` live in.

[`tests/helpers/halfspace.ts`](tests/helpers/halfspace.ts) currently covers the index-matched
isotropic halfspace via Chandrasekhar's `H`. The Fresnel-bounded case is the natural extension,
and it would promote the bounded slab from a `cross-check` gate to an **`exact`** one under the
tiering introduced in the plane-albedo batch. That is the cheapest accuracy win available in
this entire document and it requires no renderer change at all.

---

## 7. Sources

- Jendersie & d'Eon, *An Approximate Mie Scattering Function for Fog and Cloud Rendering*,
  SIGGRAPH 2023 Talks — <https://research.nvidia.com/publication/2023-08_approximate-mie-scattering-function-fog-and-cloud-rendering>
  (Eqs. 2–7 quoted in §2.1; supplemental carries the quartic sampling derivation)
- Draine, *Scattering by interstellar dust grains I*, ApJ 598 (2003)
- Cornette & Shanks, *Physically reasonable analytic expression for the single-scattering phase
  function*, Applied Optics 31 (1992)
- Křivánek & d'Eon, *A Zero-variance-based Sampling Scheme for Monte Carlo Subsurface
  Scattering*, SIGGRAPH 2014 course — <https://cgg.mff.cuni.cz/~jaroslav/papers/2014-zerovar/>
  (§1.1's two equations and §1.2's variance table are from these notes)
- Meng et al., *Improving the Dwivedi Sampling Scheme*, EGSR 2016
- d'Eon & Křivánek, *Zero-Variance Theory for Efficient Subsurface Scattering* —
  <https://eugenedeon.com/pdfs/zv2020.pdf>
- Gouder et al., *A Data-Driven Approach to Analytical Dwivedi Guiding*, CGF 2025 —
  <https://cgg.mff.cuni.cz/publications/a-data-driven-approach-to-dwivedi-guiding/>
- Dwivedi, *A new importance biasing scheme for deep-penetration Monte Carlo* (1982)
- Case, *Elementary solutions of the transport equation* (1960) — the singular-eigenfunction
  expansion §1.1's approximation truncates
- Bitterli et al., *A radiative transfer framework for non-exponential media*, SIGGRAPH Asia 2018
  — <https://benedikt-bitterli.me/nec/>
- Wrenninge, Villemin & Hery, *Path Traced Subsurface Scattering using Anisotropic Phase
  Functions and Non-Exponential Free Flights*, Pixar 2017
- d'Eon 2018; Jarabo et al. 2018 — generalized transfer for correlated particles
- Müller, Papas, Gross, Jarosz & Novák, *Efficient rendering of heterogeneous polydisperse
  granular media*, SIGGRAPH Asia 2016 — <https://cs.dartmouth.edu/~wjarosz/publications/muller16efficient.html>
- Meng et al., *Multi-Scale Modeling and Rendering of Granular Materials*, SIGGRAPH 2015
- Heitz et al., *The SGGX Microflake Distribution*, SIGGRAPH 2015
- Christensen & Burley, *Approximate Reflectance Profiles for Efficient Subsurface Scattering* —
  <https://graphics.pixar.com/library/ApproxBSSRDF/paper.pdf>
- Habel, Christensen & Jarosz, *Photon Beam Diffusion*, EGSR 2013 —
  <https://graphics.pixar.com/library/PhotonBeamDiffusion/paper.pdf>
- Frisvad, Hachisuka & Kjeldsen, *Directional Dipole Model for Subsurface Scattering*, TOG 2014 —
  <https://people.compute.dtu.dk/jerf/papers/dirsss.pdf>
- d'Eon & Irving, *A Quantized-Diffusion Model for Rendering Translucent Materials*, SIGGRAPH 2011
- d'Eon, *A Dual-Beam 3D Searchlight BSSRDF* — <https://arxiv.org/pdf/1311.0955>
- Jensen, Marschner, Levoy & Hanrahan, *A Practical Model for Subsurface Light Transport*,
  SIGGRAPH 2001
- Vicini, Koltun & Jakob, *A Learned Shape-Adaptive Subsurface Scattering Model*, SIGGRAPH 2019 —
  <https://dvicini.github.io/learned-subsurface-scattering/>
- Leonard et al., *Learning Multiple-Scattering Solutions for Sphere-Tracing of Volumetric
  Subsurface Effects*, EG 2021 — <https://arxiv.org/pdf/2011.03082>
- Thomson et al., *Neural BSSRDF*, 2023 — <https://arxiv.org/pdf/2312.15711>
- Liang et al., *State of the Art in Efficient Translucent Material Rendering with BSSRDF*,
  CGF 43(1) 2024 — <https://onlinelibrary.wiley.com/doi/10.1111/cgf.14998>
- *Advances in Real-Time Rendering in Games*, SIGGRAPH 2025 (NVIDIA hybrid SSS) —
  <https://advances.realtimerendering.com/s2025/index.html>
- d'Eon, *A Hitchhiker's Guide to Multiple Scattering* — <https://eugenedeon.com/hitchhikers>
- pbrt-v4, *Light Transport II: Volume Rendering — Further Reading* —
  <https://pbr-book.org/4ed/Light_Transport_II_Volume_Rendering/Further_Reading>
