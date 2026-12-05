# lights/ — samplable emitters

**What it defines:** part of the scene: the source term Le. **How occupants combine:** several
kinds coexist in one program. The compiler generates each kind's struct, one accessor per light,
the light-selection code and the `lighting_sample` dispatcher.

## What an occupant supplies

**GLSL** (`<kind>.glsl`): functions only. The `<Kind>Light` struct is generated from the
descriptor's rows. The `_light_` infix in the names is deliberate.

- `LightSample <kind>_light_sample(<Kind>Light l, Point p, vec2 xi)` fills `wi` (unit, toward
  the light), `distance`, `radiance` (incident, without visibility), `pdf` in **solid-angle
  measure at the shading point** (for this light alone; the dispatcher multiplies in the
  selection probability), and `flags`.
- Hittable (non-delta) kinds also define
  `float <kind>_light_pdf(<Kind>Light l, Point p, Point light_p, Direction wi)`: the density with
  which the sampler produces `wi`, used for the MIS weight when a BSDF ray hits the light. It
  must reproduce the sampler's density exactly, or the MIS weights stop summing to 1. The two
  functions sit side by side in one file, over one struct.

Conventions by class:

- **Delta in position** (point, spot): the 1/d² falloff and any angular falloff fold into
  `radiance`; `flags = LIGHT_DELTA`; pdf 1. A BSDF ray can never hit them, so they have no pdf
  function and MIS gives their samples weight 1.
- **Delta in direction** (directional, beam): the same delta contract, with nothing folded:
  collimated light has no 1/d², so `radiance` is the authored irradiance E, and transmittance is
  the shadow walker's job. The directional light's `distance` is `MAX_DIST` (the far clip, as for
  the environment); the beam's is the axial distance to its aperture, and outside the beam's
  forward cylinder its sampler returns pdf 0, which the NEE techniques treat as an invalid sample.
- **Area** (quad, sphere, disk, softbeam, mesh): the sampler converts area to solid angle itself,
  and `radiance` carries no 1/d² (the falloff is the measure conversion). Samples behind the
  emitter have pdf 0.
- **One-sided:** quads, disks, softbeams and meshes emit from one side only. The emitting normal
  is computed by the same function the backing geometry uses (`quadNormal` for quads, `unitVec3`
  for disks through the primitive's `canonicalize`), so the side the light samples and the side a
  ray hits agree exactly.
- The equiangular medium sampler needs each light's position and a single intensity. Kinds whose
  intensity is the same in every direction declare a `deltaQuery` fact naming those rows (point).
  The others (spot, directional, beam) declare none, and the Validator rejects them under
  `'equiangular'`, since a single on-axis intensity would bias the estimate.

**Descriptor** (`<kind>.ts`):

- `kind`, `glsl`, `delta`.
- `authoredParams`: the authored fields besides `kind` and `emission`. The Validator derives its
  unknown-key, required and shape checks from them, and calls `validateAuthored` only on
  well-shaped input; a contract test checks them against the descriptor's own functions.
- `params`: the rows, which are the generated struct's fields in constructor order. Radiometric
  rows are `Spectrum`; geometric rows carry a `kind` (point, direction, length, angle, area).
- `derivedFields` and `derivedCtorFields`: fields computed on the CPU from the rows (the quad's
  normal and area), declared and computed side by side.
- `power(values, ctx?)`: total emitted power, the light-selection weight (pbrt's
  PowerLightSampler). It must account for area: a big dim panel can emit more than a tiny bright
  one. `ctx.worldRadius`, supplied for every light, is read only by `directional`
  (Φ = E·π·R²).
- `toValues`: the authored light to row values, with the radiometric products computed once.
- `region`: for hittable kinds, the primitive that backs the light. Each primitive backs at most
  one kind that declares `valuesFromRegion`, which builds the light from an emissive *object* of
  that primitive; a registry test enforces it.
- `validateAuthored`: checks that relate several fields; single-field checks are on the rows.
- `treeBounds`: the box the light tree uses for the light (or `'data'` when the App supplies it,
  as for meshes).

Adding a kind is one folder and one line in `index.ts`. The Planner, Validator and Analyzer have
no per-kind branches; `tests/compiler/lightsDoor.test.ts` checks that a kind added to the
registry alone compiles end to end. (A new kind's authored-input interface still has to extend
`LightDescription`, which is part of the authoring language.)

**`emission`** is the one radiometric word, as for materials: Le for area kinds, radiant intensity
(W/sr) for delta-in-position kinds, irradiance (W/m², perpendicular to the propagation direction)
for delta-in-direction kinds. A scalar broadcasts to all channels.

## How the compiler consumes it

`compiler/generate/features/lighting.ts` owns everything that spans kinds:

- the generated structs, and one accessor `light_get_<id>(wl)` per light: the single place the
  light's struct is built, read by the sampler dispatcher, the MIS pdf query and the equiangular
  query;
- the light-selection CDF, by power or uniform, computed at compile time (and recomputed on the
  CPU when an emission slider moves), with the selection random rescaled before the light
  sampler reuses it;
- the two-stage choice between the environment and the finite lights;
- `light_of` (region → light id; a light's identity belongs to its region, so two panels sharing
  one emissive material are two lights), `lighting_pdf` (under MIS only), and
  `lighting_query_delta` (under equiangular only).

Authored area lights are turned by the Planner into emissive regions (`__light_n`) through the
descriptor's `region` fact, so every hittable light is real geometry.

**Light selection** is chosen per strategy (`LIGHT_SELECTIONS` in `index.ts`). `power` and
`uniform` use the compile-time CDF above. `bvh` puts every light in a table in the data textures
(`table.ts` decides the row layout; `accel/light_tree` builds the tree) and replaces the CDF with
a generated pair of tree walks: one that picks a light, and one that replays a light's stored
path through the tree to give its selection probability. Kinds take part through the
`treeBounds` fact; kinds without it (directional, beam) are rejected by the Validator under
`'bvh'`.

## Invariants and witnesses

pt, pt-nee and pt-mis converge to the same image on cornell-area, X-GLASS and X-FOG. A shadow ray
is aimed at the sampled point on the light and stops `SHADOW_BACKOFF` (math.glsl) short of it, so
the light's own surface does not block it (witnesses shadow-aim-march, shadow-aim-far).

Not built: solid-angle (spherical-rectangle) sampling of quads, two-sided quads, sampling from
inside a sphere light, area-light support in the equiangular sampler, and light geometry driven
by parameters.
