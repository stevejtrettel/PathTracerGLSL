# transport/ — the estimator's anatomy

The [integrator registry](integrators/index.ts) contains two walks. The [one-shot
walk](integrators/oneShot/oneShot.ts) follows deterministic interfaces before calling
a [surface shader](../shading/README.md). The sections below describe the path tracer.

The [planner](../../compiler/plan/Planner.ts) records the effective direct
estimator. When every sampled light is delta, no continuation ray can
hit a sampled source. MIS then has unit weights at surfaces and in media
and compiles to NEE. The authored strategy stays intact. Selection and
connection probabilities still enter the estimate through `LightSample.pdf`.
An unsampled emitter can still contribute on a hit. A sampled sky or
sampled area emitter, including an active batch, keeps MIS enabled.

**Taxonomy:** estimator (integrators may ALSO declare measurement truncations — a
one-bounce renderer changes the integral and says so). This family is the §7
technique-centric carve (fable-components §7, owner-pinned; emitted GLSL shape per
fable-transport-glsl-target.md, owner-approved) — four kinds of parts:

| Part | Kind | What it owns |
|---|---|---|
| `techniques/` | **the one-file research axis** | one way of putting samples on a term of the integral |
| `combiner.ts` (root) | generated glue | every weighting line — the partition of unity between techniques; pt/pt-nee/pt-mis are configs of it |
| `math_mis.glsl` (root) | static shared math | the β=2 power heuristic — called only by combiner-emitted weights; included iff the estimator is `mis`, forward-declared via the `provides` seam |
| `integrators/` | pick-one | walk skeletons: path advance, state, termination; NO sampling — they compose techniques at event sites |
| `volume/`, `shadow/` | pick-one bodies | distance sampling (`medium_sample` seam) and shadow-query policies (`shadow_transmittance` seam) |

`flags.ts` (root): the decisions, read ONCE from `ProgramDescription` — no part
re-derives a decision. In particular, `deltaLights` gates `(ls.flags & LIGHT_DELTA)`
checks in the combiner when delta emitters are present, and `deltaEvents`
(`materials.deltaLobes || media.deflecting`) gates `PathState.prev_was_delta` /
`LOBE_DELTA` tracking so delta-free scenes fold the check to `bounce == 0` and let
lowering strip the unused flag fields.

## What a technique supplies

Static GLSL (the math — see any occupant) + a glue `.ts` declaring: where it samples
(surface/medium/per-segment sites), how it scores (locally, or deferred with carried
state — see `kernel/`'s record), the seams its emitted code calls, and its inclusion
condition. **The static-file rule** (target doc §1): technique GLSL may touch ONLY
`PathState`'s pinned core (`ray`, `throughput`, `radiance`); every program-dependent
field and every policy decision lives behind a generated function (`combiner_w_*`,
`kernel_record`, `roulette`). No `#ifdef`, no strategy branches — if a file wants two
shapes, that's two occupants.

Occupants: `kernel/` (T1 — the continuation draw IS a direct-light sample, scored one
vertex late; the deferred-scoring account is in fable-components §7.2-7.3),
`light/` (T2 — NEE, local scoring, surface + medium sites),
`equiangular/` (T2 placement variant, per-segment — see `equiangular/equiangular.md`).

## What an integrator supplies

An `IntegratorDescriptor` in `integrators/index.ts` pairing a generated walk emitter
(`integrators/<name>/`) with the optional compiler features it consumes (lighting, pixel
RNG, AOVs, environment). `pt/` is the recursive path-tracing walk; `oneShot/` is the
deterministic illustration walk.

## Invariants & witnesses

- Partition of unity: techniques covering the same term must have weights summing to 1
  — structural via the combiner; witnessed by §11.2 three-way convergence
  (cornell-area, X-GLASS, X-FOG, veach-mis, haze).
- Termination & record rules: the MIS record (`kernel_record`) is one generated function
  shared by surface and medium sites; Russian roulette is split into `roulette` (surface
  post-weight throughput, η²-corrected when transmission/GRIN is active) and
  `roulette_interior` (per-collision physical survival `medium_survival` on weighted
  scattering media).
- Estimator axes here: `directLighting` (combiner config), `volumeSampling`
  (volume/ bodies), `mediumLightSampling` (technique placement, haze pair).
