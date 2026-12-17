# lights/ — samplable emitter kinds

**Taxonomy:** scene (defines the source term Le). **Kind:** mix-many — kinds coexist;
the compiler generates the light structs, the hoisted consts, the selection CDF, and
the `lighting_sample` dispatcher.

## What an occupant supplies (struct-alignment + door batches, July 17 2026)

**GLSL** (`<kind>.glsl`) — FUNCTIONS ONLY (the `<Kind>Light` struct is GENERATED from
the descriptor rows). Type-first symbols; the `_light_` infix is deliberate:

- `LightSample <kind>_light_sample(<Kind>Light l, Point p, vec2 xi)` — `wi` (unit,
  toward the light), `distance`, `radiance` (incident, before visibility), `pdf`
  and `flags`. Return the conditional solid-angle density for a hittable source
  or the discrete probability mass for a delta source. The dispatcher
  multiplies by the lamp selection probability.
- Hittable (non-delta) kinds ALSO define
  `float <kind>_light_pdf(<Kind>Light l, Point p, Point light_p, Direction wi)` —
  the MIS density, which MUST mirror the sampler (§6.1). The mirror is now two
  ADJACENT functions over one struct in one file — never TS strings.

The light owns emission, sidedness, the choice of proposal and its matching
density. A sampler can specialize to its space. The [geometry](../geometry/README.md#geometry-used-in-direct-lighting)
supplies reusable surface facts and the [ambient space](../ambient/README.md#spreading)
supplies geodesics and spreading. All samplers return a direction at the
query point and the length of the flight along that direction.

The compiler selects the sampler with `lightSamplerSource(kind, ambient)`.
The Euclidean implementation lives in `glsl`. Additional implementations live
in `intrinsic`, keyed by ambient space. An analytic emitter object must have a
matching sampler to enter the light registry. In H³, point lights fold 1/sinh²(d)
into radiance, sphere lights use the apparent cone and the backing sphere's
chord calculation, and [disk lights](aperture/hyperbolic.glsl) sample intrinsic
area. The [disk derivation](../ambient/README.md#hyperbolic-disk-lights)
explains how the plane equation gives the emitter cosine. On a placed disk
the planner transforms the normal at the local centre with the differential
of the same isometry that places the disk. In S³ both sphere and disk
lights sample solid angle directly. The [spherical disk derivation](../ambient/README.md#spherical-disk-lights)
explains how a one-sided source selects an arc and handles the antipode.

### Point and spot sources

Both [point](point/point.glsl) and [spot](spot/spot.glsl) use the same
[connection draw](connection/connection.ts) in surface and volume lighting.
The [ambient aim](../ambient/README.md#aiming-between-two-points) supplies
the direction, travel and transverse area J per steradian. The sampler
returns intensity divided by J. A spot also evaluates the cone against
the reversed terminal tangent in the lamp's frame.

* **E³ and H³** have one connection of mass 1. Lowering removes the choice
  and its random argument.
* **S³** has two first arrivals for regular endpoints. The sampler uses
  `xi.y` to select either with mass ½. The dispatcher already uses `xi.x`
  for lamp selection. Dividing by the total `ls.pdf` accounts for both
  choices exactly once. Visibility and absorption follow the selected arc.
  A blocked or unlit arc contributes zero without another draw.

The direct estimator traces at most one shadow ray. For conditional
contributions A and B it returns 2A or 2B with equal probability, giving
mean A + B. Expect extra variance where only one arc carries light.
This model excludes later revolutions. At zero spreading the ideal source
is singular and the sampler reports an invalid draw. A finite spherical
lamp is the appropriate model for resolving a focus. See the
[numerical checks](../../../tests/witnesses/README.md#point-and-spot-connections).

### Apertures and soft beams

The [aperture](aperture/aperture.ts) supplies the same sampling distribution
to a [disk](disk/disk.glsl) and a [soft beam](softbeam/softbeam.glsl).
The optional descriptor field `samplerLibrary` lists the shared sources for
each ambient space. The lighting feature emits each origin once before its
first reader. Both lights still own their emission profiles and registry
entries. A beam alone introduces no disk light to the dispatcher.

The beam's `direction` specifies the normal at the aperture centre.
Each emitting point uses its **own** normal as the cone axis. Given
half-angle δ, the radiance is `emission` if the outgoing cosine is
at least cos δ and zero otherwise. The power is the intrinsic disk area
times π sin²δ times the in-cone radiance. The sampler draws over the
whole aperture, so the MIS density is independent of δ.

* In E³ and H³ the area conversion already needs the emission cosine.
* In S³ the plane level along the ray is a cos t + b sin t. At a front
  crossing the outgoing cosine equals the magnitude of its derivative,
  √(a² + b²), including on the long arc. A plain disk has no reader for
  this field, so lowering removes the expression.
* At a traced hit the emission dispatch uses `ambient_dot(wo, hit.ng, hit.p)`.
  Both directions belong to the same tangent space. The one-sided
  boundary has already selected the emitting face.

See the [independent cutoff check](../../../tests/witnesses/README.md#media-and-soft-beams).

### Euclidean light kinds

Euclidean conventions (§6.1): **delta-position kinds** (point, spot) fold 1/d² — and any
angular falloff — into `radiance`, set `LIGHT_DELTA`, pdf 1 — never BSDF-hittable,
MIS weight 1 (§6.4). **Delta-direction kinds** (directional, beam —
impl-plan-directional-beam) are the same delta contract with NOTHING folded:
collimation has no 1/d², so `radiance` is the authored irradiance E verbatim and
transmittance is the shadow walker's job (directional's `distance` is `MAX_DIST`, the far
clip, like the environment's; beam's is the axial distance to its aperture plane, and outside the
beam's forward cylinder the sampler returns pdf 0 — the techniques' invalid-sample
guard). ISOTROPIC delta kinds declare the `deltaQuery` fact (which rows are
position/intensity — the equiangular placement query composes from it); anisotropic
ones (spot, directional, beam) deliberately don't, and the Validator rejects them
under 'equiangular' (the queried intensity feeds the estimate directly — an on-axis
value would bias it). **Area kinds**
(quad, disk, mesh) convert area to solid angle inside the sampler. Spheres
sample directions directly. Quads
and disks are **ONE-SIDED** (pinned deviation from the §6.2 two-sided aside): the
emitting-side normal is ONE compile-time formula shared with the backing geometry
(quad: `quadNormal`; disk: `unitVec3` through the primitive's `canonicalize`) — hit
side and sample side agree bit-exactly by construction.

### Descriptor

Each `<kind>.ts` supplies `kind`, `glsl`, `delta`, `authoredParams` (the kind's
AUTHORED input schema — fields besides `kind`/`emission`; the Validator's generic
loop derives unknown-key/required/shape checks from it and runs `validateAuthored`
only on well-shaped input; the desugar-totality contract test keeps it honest
against the desugar functions in both drift directions), `params` (rows = generated
struct fields = ctor order; radiometric rows are `Spectrum`; geometric rows carry a
`kind` for the typedef + future Value<T> rules), `derivedFields` +
`derivedCtorFields` (declared/computed pair), `power(values)` (pbrt
PowerLightSampler, AREA-AWARE — pitfall 6), and the **desugar facts**: `toValues`
(authored light → registry values; radiometric products computed once),
`region` (the backing emitter primitive for hittable kinds), optional
`valuesFromRegion` (the inverse for `sampleAsLight`) and `validateAuthored`
(degeneracy messages the validator emits). Several kinds can use the same
primitive. Only one may supply the inverse. For example, an emissive
disk object selects a disk light. A soft beam needs an authored divergence.
**Registry line** in `index.ts`. No Planner/Validator/Analyzer branches exist per
kind — census classifies by the `delta` fact, the backing model flows from the
desugared materials into `program.materials.models`, and the DOOR TEST
(`tests/compiler/lightsDoor.test.ts`) proves a registry-only kind addition compiles
end to end. (Residue: a new kind's authored-input interface still extends
`LightDescription` — the scene-side union is the authoring language's business.)

Authoring note (B2): lights author **`emission`** — Le for area kinds, radiant
intensity (W/sr) for delta-position kinds, irradiance (W/m², ⊥ to the propagation
direction) for delta-direction kinds — the same word materials use; scalar
broadcasts. `power(values, ctx?)` may read the Planner-stamped `ctx.worldRadius`
(directional's pbrt Φ = E·π·R² — variance-only, stamped on every light, no kind
branch anywhere).

## How the compiler consumes it

`lighting.ts` owns everything cross-kind: the generated structs + one hoisted
`const <Kind>Light light_<id>` per light (for constant lights; spectral or parameter-driven
radiometric rows are evaluated on demand in `lighting_sample` and omitted as `SPECTRUM_ZERO`
in `lighting_pdf` so MIS density queries never evaluate emission spectra), the
compile-time power/uniform selection CDF (+ `cdf_rescale` — never reuse the
selection random, pitfall 4), the two-stage env wrapper, `light_of` (region → light
id; identity lives on REGIONS), `lighting_pdf` (mis only — arms are one-line
compositions `select × <kind>_light_pdf(light_i, …)`), and `lighting_query_delta`.
Explicit area lights DESUGAR in the Planner through the descriptor's `region` fact
to synthesized emissive regions (`__light_n`), so every hittable light is real
geometry.

**Selection is a carved axis** (`LIGHT_SELECTIONS` in index.ts — fable-light-bvh):
`power`/`uniform` are the baked-CDF regime above; `bvh` makes every light
TABLE-resident (`table.ts` is the row-layout truth; rows + bit trails ride the
records channel, the tree rides nodes — `accel/light_tree` builds) and replaces the
CDF with the generated pick/trail-pmf walk pair (`lighting/lightTree.ts`). For MIS
density queries (`lighting_pdf`), `lightTree.ts` emits geometry-only
`<kind>_light_geom_row(int li)` loaders (and direct geometry constructors for sphere
batches) that skip radiance-only texels, emission headers, and spectral evaluation.
Kinds opt into the tree via the `treeBounds` descriptor fact (mesh lights use its `'data'`
form: the App supplies the box from the BLAS root); kinds without it (directional, beam)
are Validator-rejected under 'bvh'.

## Invariants & witnesses

pt / pt-nee / pt-mis converge on cornell-area, X-GLASS, X-FOG (§11.2); a shadow ray is aimed
at the sampled light point and stops `SHADOW_BACKOFF` (math.glsl) short of it, so a light's own
surface does not block it (shadow-aim-march, shadow-aim-far). Deferred: spherical-rectangle quads (Ureña), two-sided quads,
inside-sphere fallback, p-independent area arms (equiangular's area exit),
`Value<T>` light params (the generated struct + hoisted const are the ready ABI).
