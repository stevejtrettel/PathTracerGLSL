# volume_scattering/ — medium phase functions

**Taxonomy:** scene (the RTE's angular scattering kernel). **Kind:** mix-many by
design. **Three occupants:** `hg`, `rayleigh`, `draine`.

**`draine` contains the other two as parameter points** (Draine 2003; α = 0 → HG,
α = 1 → Cornette–Shanks, and g = 0, α = 1 → Rayleigh), which is what makes its gates
sharp: `draine/draine.test.ts` asserts both equivalences EXACTLY against the older
occupants' own expressions rather than against fresh arithmetic. `hg` and `rayleigh`
stay as separate occupants regardless — they are the cheap exact-sampler paths, and
every witness in the suite is built on them.

That file is also the family's first **§11.3 pdf-histogram harness** (χ² of the
sampler against the density, ggx.test.ts's shape transposed to a phase function: no
cosine Jacobian, full sphere). HG's own instance is still unbuilt.

**Unification (see also `materials/README.md`):** a phase function and a surface BRDF are
the SAME mathematical object — the angular scattering kernel — with two differences that
are real and load-bearing, which is why they stay separate families rather than merging:
the surface instance carries the cosine **Jacobian** (transport multiplies `|cosθ|`, §2.2)
and a `Hit` (hemisphere, two-sided); the volume instance carries **neither** (a phase
function already integrates to 1 over the full sphere). The `eval`/`sample`/`pdf` triple
and the §11.3 pdf-histogram obligation are shared.

## What an occupant supplies

**GLSL** (`<id>.glsl`):

```glsl
Spectrum          <id>_eval  (Direction wi, Direction wo, MediumProperties mp);
InteractionSample <id>_sample(Direction wo, MediumProperties mp, vec2 xi);
float             <id>_pdf   (Direction wi, Direction wo, MediumProperties mp);
```

Conventions:
- NO cosine anywhere — the cosine is a *surface* Jacobian (§2.2); phase functions are
  already densities over the sphere (eval integrates to 1).
- Exact samplers return `weight = SPECTRUM_ONE` (HG does — the §2.1 cancellation is
  total). `sample.pdf` must equal `<id>_pdf` (the §11.3 triple; HG's twin harness is
  the unbuilt first customer — GGX's `ggx.test.ts` is the pattern).
- **HG sign convention (do NOT consult pbrt for this line):** `1 + g² − 2gc` with
  `c = dot(wi, −wo)` — forward convention. pbrt's `+2gc` pairs with the opposite dot;
  mixing them desyncs eval from sample. The haze witness's g-drag catches it.

**Descriptor** (`<id>.ts`): `id`, `glsl`, `properties` (fields declared into
`MediumProperties` — same §3.4 schema machinery as materials, second family; e.g.
`phase_g`). **Registry line** in `index.ts`.

## How the compiler consumes it

Included when scattering arms are live; medium events call the GENERATED
`interaction_medium_sample`/`_pdf` dispatch over the models present in the plan.
`MediumProperties` = RTE extinction fields (σ_a, σ_s — every medium has them) + the
union of the present models' phase schemas — so a scene with no `draine` medium never
sees `phase_alpha`, and its emitted GLSL is byte-unchanged by that occupant existing.

**Rows are shared when the quantity is the same.** `hg` and `draine` both declare
`phase_g` with the same name, source and default, so the union carries ONE field
rather than two spellings of one parameter (the §3.4 dedupe, as mirror/ggx share
`f0`). A second name would be the drift, not the sharing.

## Invariants & witnesses

haze (g-drag: positive g must brighten the glow toward the light), X-FOG three-way
convergence (hg_eval/sample/pdf consistency — the audit's +2gc bug makes exactly
pt and pt-nee disagree), F-BOX-M (0.4/channel through chromatic scattering).
