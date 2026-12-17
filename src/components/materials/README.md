# materials/ — surface scattering models

**Taxonomy:** scene (defines the integrand's kernel f). **Kind:** mix-many — several
occupants coexist per program, selected per hit; the compiler generates the dispatch,
the scene-scoped `MaterialProperties` struct, and the capability tables.

**Unification (see also `volume_scattering/README.md`):** a surface BRDF and a medium
phase function are the SAME mathematical object — the angular scattering kernel. The
surface instance carries the cosine **Jacobian** (this family returns bare `f`; transport
multiplies `|cosθ|`, §2.2) and a `Hit` (hemisphere, two-sided); the volume instance carries
neither. Same `eval`/`sample`/`pdf` triple and §11.3 obligation — do NOT fold them into one
family (folding would carry a meaningless `Hit` and re-introduce the cosine confusion).

## Surface formulas

Use `p` for material attached to the rigid object frame, `uv` for the
surface chart and `worldP` for a pattern shared across objects. Field rows
and hit emission use the [same coordinate contract](../../../docs/claude-surface-coordinates.md).
The index belongs to the region and cannot vary across its surface.
Image-valued rows are [proposed separately](../../../docs/claude-image-textures.md).

## What an occupant supplies

**GLSL** (`<id>.glsl`), four functions in the `(uc, u)` sampler form:

```glsl
Spectrum          <id>_eval    (Direction wi, Direction wo, Hit hit, MaterialProperties mp);
InteractionSample <id>_sample  (Direction wo, Hit hit, MaterialProperties mp, float uc, vec2 u);
float             <id>_pdf     (Direction wi, Direction wo, Hit hit, MaterialProperties mp);
Spectrum          <id>_emission(Direction wo, Hit hit, MaterialProperties mp);
```

Conventions (pinned; see contracts §2/§3 and trace-loop-contract):
- `eval` returns **bare f** — NO cosine (§2.2: the cosine is transport's surface
  Jacobian). `sample.weight` = f·|cosθᵢ|/pdf (the §2.1 cancellation — do the algebra,
  don't compute the quotient). `sample.pdf` must equal `<id>_pdf` on the same pair —
  MIS depends on it (§11.3's triple).
- Direction·normal products via `ambient_dot(v, n, p)` (metric discipline).
- Delta lobes: `pdf` field 0, `LOBE_DELTA` flag, `eval/pdf` functions return zero
  (§3.1); pure-delta models set `nonDeltaLobes: false` so NEE skips them.
- `uc` selects among lobes; `u` is the 2D draw. Single-lobe models ignore `uc`.

**Descriptor** (`<id>.ts`): `id`, `glsl` (?raw), `properties` (the §3.4 schema — the
fields this model READS; a field exists in `MaterialProperties` only because some
present model declares it), `capabilities { nonDeltaLobes, deltaLobes?, transmission, emissive }`
(`deltaLobes: true` is required whenever `<id>.glsl` emits `LOBE_DELTA`, enforced by
`tests/components/materialsContract.test.ts`), and
`albedo` — the model's color for the albedo guide (components/aov): `{ row }`, one of its own
Spectrum properties, or `{ fn }`, a function its own `.glsl` defines with the signature
`Spectrum fn(Hit hit, MaterialProperties mp)`. Diffuse color for a diffuse model, reflectance
at normal incidence for a metal, transmittance for a dielectric (OIDN's recommendations);
the compiler clamps it to [0, 1]. Required: a new model cannot forget it.

**Registry line** in `index.ts`. Registry insertion order = generated dispatch order.

## How the compiler consumes it

Planner: authored models filtered through this registry → `program.materials.models` (and
`program.materials.deltaLobes` when any present model declares `capabilities.deltaLobes`).
Generator: per-model GLSL included for models PRESENT; `generateInteractionDispatch`
emits `interaction_surface_{sample,eval,pdf}` (routing continuing models to `<id>_*`) and
`interaction_surface_emission` (resolving authored emission spectra directly without
carrying an `emission` field on `MaterialProperties`), plus `material_albedo` from the
albedo facts when AOVs or illustration shaders call it; the schema union builds
`MaterialProperties` + the resolver arms; capabilities feed `material_has_nondelta_lobes`,
`material_two_sided`, `material_terminates`, the ior table (transmission), the
emission gate (emissive ∧ authored value), and transport's delta-event pruning.

## Invariants & witnesses

Furnace closure (F-BOX = 0.4 exactly, for lambert), §11.2 cross-strategy convergence
(any two estimator strategies agree on the same scene), the §11.3 pdf-histogram triple
(TS-twin form: see `ggx/ggx.test.ts`). Occupants (7 models): `lambert/`, `dielectric/`,
`rough_dielectric/`, `ggx/`, `mirror/`, `checker/`, and `emitter/` (pure terminating
emitter/absorber).


Index-consuming models mark their region-table row with `role: 'index'`.
`modelIndexRow` exposes that declaration to the planner. Smooth and rough dielectrics
accept scalar indices, [Cauchy](../color/spectra/cauchy/README.md), or
[Sellmeier](../color/spectra/sellmeier/README.md); spectral transport
collapses once before index-dependent scattering/NEE. Radiometric rows still declare
reflectance/emission roles separately; an index is not an RGB lift.
