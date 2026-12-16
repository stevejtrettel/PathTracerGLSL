# Geometry and light transport in E³, H³ and S³

Audit of the working tree through 2026-12-16, including
[H³ disk lighting](../src/components/ambient/README.md#hyperbolic-disk-lights),
[S³ disk lighting](../src/components/ambient/README.md#spherical-disk-lights)
and the [shared segment interface](trace-loop-contract.md#finite-light-paths).
The point-only MIS optimization remains a proposal.

**Keep the shared path tracer.** At a surface the integrator works in an
orthonormal tangent frame. Curvature changes where a ray goes, how it arrives
and how large the source looks from here. A light can sample that apparent
size directly or sample its surface and convert the probability density.
Either way the integrator consumes the same local answer.

## Where the geometry lives

Follow one disk through the compiler. A scene supplies its centre, normal,
radius and emission. The [disk light descriptor](../src/components/lights/disk/disk.ts)
also supplies a disk surface. The [light registry](../src/components/lights/index.ts)
selects the sampler for the scene's space. The [disk primitive](../src/components/geometry/disk/disk.ts)
selects the intersection for that space. Both selections happen before GLSL
execution. A renderer with direct lighting disabled still intersects the
surface and omits the sampler.

* In H³ the [disk geometry](../src/components/geometry/disk/hyperbolic.glsl)
  exposes its signed plane level and an equal-area chart. The
  [disk light](../src/components/lights/aperture/hyperbolic.glsl) uses that chart
  to propose a point, converts area density to solid angle and evaluates
  the same proposal for MIS.
* In S³ the [disk geometry](../src/components/geometry/disk/spherical.glsl)
  finds the first finite crossing. The [disk light](../src/components/lights/aperture/spherical.glsl)
  chooses an enclosing cone or full sky, samples one direction and rejects
  misses and back faces. The cone is a choice of proposal. Its density
  would change if we chose another proposal for the very same disk.

The two samplers agree on the output contract. Each gives the integrator a
unit initial tangent, travel length, radiance and solid-angle density.
Neither sampler needs to know how a participating medium attenuates the
connection. No disk or quad methods are required of a space without those
shapes. A missing explicit light sampler is a validation error. An ordinary
emissive surface can still contribute on a path hit.

## The boundary

| Owner | Responsibility |
| --- | --- |
| [Ambient space](../src/components/ambient/README.md) | Geodesic flow, directions at each endpoint, metric products, distance, spreading along a selected path and re-aiming after numerical escape |
| [Shape](../src/components/geometry/README.md) | Surface, intersection, geometric normal, intrinsic area and coordinates on that surface |
| [Light](../src/components/lights/README.md) | Emission, sidedness, which paths to propose, how to draw a sample and how to evaluate that same distribution on a hit |
| [Lighting dispatcher](../src/compiler/generate/features/lighting.ts) | Select a light and include its probability exactly once in both sampling and density evaluation |
| [Transport](../src/components/transport/techniques/light/light.glsl) | Test visibility on the selected path, evaluate local scattering and receiver cosine, combine estimates and advance the path |

The [trace-loop contract](trace-loop-contract.md)
governs ray and shadow semantics. The solid-angle convention in
[§6.1](fable-compiler-contracts.md#61-lightsample) still applies.
The examples involving distance squared there are Euclidean special cases.

### Audit of the transport code, 2026-12-15

| Question | What the code does | Disposition |
| --- | --- | --- |
| Where is a volume event and which direction arrives there? | [Homogeneous](../src/components/transport/volume/analytic/analytic.glsl) and [tracked](../src/components/transport/volume/delta_tracking/delta_tracking.glsl) events query the point and the tangent there. The straight part of the GRIN walk does the same. The bent part computes its own event tangent. | Updated. E³ folds the tangent operation to identity. |
| Which side of a null boundary should the ray enter? | Both the [main walk](../src/components/transport/integrators/pt/pt.ts) and [shadow walk](../src/components/transport/shadow/media/media.glsl) use the tangent at the crossing before escaping the surface. | Updated. This is independent of how the next shadow segment aims at its target. |
| What determines absorption? | The [generated medium code](../src/compiler/generate/features/materials.ts) uses the distance along the ray. The [planner](../src/compiler/plan/Planner.ts) selects intrinsic containment for curved solids. | Keep. A constant absorber needs no curvature formula. |
| Who chooses a shadow representation? | [Core assembly](../src/compiler/generate/features/core.ts) links the space's segment constructor. [Visibility](../src/compiler/generate/features/lighting.ts) selects the medium treatment independently. | Updated. All consumers use the same signature. |
| How does an equiangular sample find the point of closest approach? | [E³](../src/components/ambient/euclidean/equiangular.glsl) supplies the angle-to-distance map and density. The [technique](../src/components/transport/techniques/equiangular/equiangular.glsl) owns the random draw and the transport weight. | Updated. The distribution remains restricted to E³. |
| Where is the previous tangent used for MIS? | The [combiner](../src/components/transport/combiner.ts) has a query at the original vertex and a continuation direction at its offset origin. | Existing curved samplers avoid this direction. See the frame check below before adding a sampler that reads it. |

The [compiler tests](../tests/compiler/geometryLighting.test.ts) compile
the [amber glass Cornell box](../demos/cornellComparison.ts) through the
public compiler in all three spaces. Before the segment refactor S³ NEE
and MIS failed at `ambient_shadow_segment`. The [WebGL measurements](#absorption-checks)
cover absorption on camera paths and direct connections.

The [compiler tests](../tests/compiler/loweringMath.test.ts) temporarily
replace the identity tangent map with a position-dependent expression.
This catches use of the wrong direction even though E³ alone cannot
distinguish the two frames in an image. After the tangent changes, all 356
synchronous scene digests matched, and the six selected WebGL scenes
passed all 33 checks. The digest excludes seven asynchronous scenes.

## Where curvature enters a measurement

Start a ray at the shading point `x` with unit tangent `wi`. At travel length
`t` let it reach a light at `y` with unit tangent `v` based **at y**. The
transverse area swept out by a small solid angle is `J dω`. For the three
unit conventions in this project the two perpendicular directions each
spread by the same factor, so

| Space | Transverse scale S(t) | Area per solid angle J |
| --- | --- | --- |
| E³ | t | t² |
| H³ | sinh(t) | sinh²(t) |
| S³ | sin(t) | sin²(t) |

The scale solves `S″ + K S = 0` with `S(0) = 0`, `S′(0) = 1`. More generally
`J` is the absolute determinant of the transverse Jacobi map along a ray.
It can depend on position and direction. The three closed forms need no
matrix or differential equation solver in GLSL.

For a regular connection to an area element with geometric normal `ng`,
the projected area is `c dA`, with `c = |⟨ng(y), −v⟩|`. Therefore

    dω = c dA / J
    pω = pA · P(branch | y) · J / c

The branch factor applies when sampling a point first and then choosing a
path. Use the actual joint density of the proposal. Reject the back face
of a one-sided emitter before division, and sum densities if several draws
generate the same path. The dispatcher still has to apply the light
selection probability. At a focus (`J = 0`) the change of variables is
singular. In S³ a whole set of directions can reach the antipode.

* **Area sampling.** The Euclidean [disk](../src/components/lights/aperture/euclidean.glsl),
  [quad](../src/components/lights/quad/quad.glsl) and
  [mesh](../src/components/lights/mesh/mesh.glsl) use `d²/(area · c)`.
  Each returns emitted radiance unchanged in vacuum. An additional inverse
  spreading factor in transport would count the same effect twice.
* **Direction sampling.** A sphere light already samples solid angle. For
  an exterior observer with a single visible cap, `sin α = S(r)/S(d)`
  and the density is `1/(2π(1−cos α))`. The [S³ sampler](../src/components/lights/sphere/spherical.glsl)
  covers both opposite caps for `d + r < π`, or the full sky when the
  ball contains the antipode. It handles an observer on the emitter
  separately. The sphere intersection picks the first entry along the
  sampled direction. No area conversion or second branch lottery is needed.
* **Point and spot lights.** The [shared sampler](../src/components/lights/README.md#point-and-spot-sources)
  chooses one first arrival. The conditional mass is one in E³ and H³
  and ½ in S³. The contribution uses `intensity/J` and MIS weight one.
  [`ambient_aim`](../src/components/ambient/README.md#aiming-between-two-points)
  gets J from the squared norm of the relative vector. In H³ this saves
  a round trip through `asinh` and `sinh`. A spot evaluates its angular
  falloff at the source using the reversed terminal tangent of the selected
  arc. [GPU checks](../tests/witnesses/README.md#point-and-spot-connections)
  isolate the lamp frame, the two probabilities and absorption on one arc.

## Findings in the current implementation

### One visibility interface

[Direct lighting](../src/components/transport/techniques/light/light.glsl)
asks the space to form a segment from a hit and the sampled direction
and travel length. The [opaque test](../src/components/transport/shadow/opaque/opaque.glsl)
and the [medium walk](../src/components/transport/shadow/media/media.glsl)
use the same ray and intrinsic length. The [segment contract](../src/components/ambient/README.md#finite-geodesic-segments)
describes target retention across null crossings and the choice of arc.

For E³ and H³, [compiler lowering](../src/compiler/lower/inline.ts) can inline
a straight-line constructor into the visibility check. It preserves the
constructor's expressions. In the H³ Cornell shader this eliminates the
second relative-position calculation. S³ keeps its branch at the antipode.
Simple opaque visibility carries no null-crossing data. Programs with
direct lighting disabled omit segment helpers altogether.

The [validator](../src/compiler/analyze/Validator.ts) allows homogeneous
interiors behind null and dielectric boundaries. Curved spaces still exclude
ambient media, heterogeneous coefficients, gradient indices, equiangular
sampling and light BVH selection. See the [transport contract](trace-loop-contract.md#homogeneous-interior-media).

Disk lights and soft beams now share an [aperture sampler](../src/components/lights/README.md#apertures-and-soft-beams).
The cone affects the emitted radiance. The geometric sampling density is
identical for both profiles. The [WebGL checks](../tests/witnesses/README.md#media-and-soft-beams)
include short and long connections to the same spherical aperture profile.

### Keep directions at the correct base point

1. The [kernel](../src/components/transport/techniques/kernel/kernel.glsl)
   records the previous light query at the actual interaction `x`.
2. [Path continuation](../src/components/transport/integrators/pt/pt.ts)
   calls [ray_spawn](../src/glsl/core/ray.glsl), which moves the origin to
   `xε` and expresses the outgoing direction there.
3. At an emitter hit the [MIS combiner](../src/components/transport/combiner.ts)
   passes `s.prev_query` and `s.ray.direction` to `lighting_pdf`. A curved
   sampler treating these as a point and a tangent at that same point would
   silently mix frames.

E³ has a common frame. Both present curved sphere densities use only the
previous point and lamp parameters. The generated shaders even drop the
direction argument. The [H³ disk sampler](../src/components/lights/aperture/hyperbolic.glsl)
reconstructs the unique connection from the original query point to the
actual emitter hit. Its plane equation gives the arrival cosine directly.
For multiple paths recover the selected branch too. If that requires extra
state, specialize it to the programs that need it. Test with a tilted emitter
away from the origin where confusing the two tangent frames is observable.

### Reusable geometric facts and sampling policy

* [Sphere](../src/components/geometry/sphere/sphere.ts) and
  [disk](../src/components/geometry/disk/disk.ts) areas use the CPU
  [ambient transverse scale](../src/components/ambient/index.ts). Their
  areas are `4π S(r)²` and `4π S(r/2)²` respectively. The light supplies
  the radiometric factor `π` and converts radiance to a scalar selection
  weight. Selection power is a sampling heuristic, separate from path
  attenuation.
* Keep the visible-cap samplers and their density functions together.
  They already share the curved sphere chord calculation with geometry.
  When introducing a curved area sampler, share the computation of the
  connection, terminal cosine and spreading between sampling and MIS.
  Keep sidedness and the distribution over the surface with the light.
  Avoid requiring a fully populated connection record for every query.
* In point-only Cornell variants, MIS emits `interaction_surface_pdf`,
  `power_heuristic` and a delta check that always returns one. The
  [combiner](../src/components/transport/combiner.ts) explicitly defers
  this optimization. A separate compiler change could omit the competing
  density when every selectable light is delta and there is no sampled
  environment. Preserve mixed-light and sampled-environment cases.

## What the H³ disk demonstrates

The [shape](../src/components/geometry/disk/hyperbolic.glsl) provides an
equal-area chart and a signed plane level shared with intersection. The
light draws a point using that chart and evaluates one density formula for
sampling and MIS. The shared integrator and path payload remain unchanged.

At perpendicular distance `d` from the center, the hyperbolic right triangle
gives `tan α = tanh(r)/sinh(d)`. A facing Lambertian patch of albedo `a`
returns `a Le sin²(α)` for direct light alone. The [six GPU fixtures](../tests/witnesses/scenes/hyperbolic.ts)
also check the projected rim of a tilted lamp, two transformed emitters,
back faces, a blocker and small distances. All 18 checks passed across
BSDF-only, NEE and MIS.

## What changes for an S³ disk

One-sided emission selects the arc by the sign of the receiver's plane
level. The [sampler](../src/components/lights/aperture/spherical.glsl) draws
solid angle directly to keep the density regular at a focus. The shape
finds the first crossing in the finite disk. Back faces and misses contribute
zero. The [geometric derivation](../src/components/ambient/README.md#spherical-disk-lights)
also covers self-occlusion beyond a hemisphere and returns at 2π.
The same path state, MIS combiner and oriented visibility query serve both
spherical emitter kinds.

## Absorption checks

The [fixtures](../tests/witnesses/scenes/absorption.ts) measure linear RGB
before tonemapping. An index-matched ball with diameter 0.5 transmitted
(1, 0.5, 0.25) at normal incidence in all three spaces. At index 1.5 with
two bounces the expected value is (0.9216, 0.4608, 0.2304). The two η²
factors cancel and the two Fresnel transmission probabilities multiply.
All three spaces measured (0.9213, 0.4606, 0.2303) at 64 samples per
pixel over 32 × 32 pixels.

Moving the camera 0.15 sideways from the centre and transporting its
view direction gives a different length in each space. The measured
channels agree with the independent right-triangle predictions to
within 0.0001. The red channel stays at one.

| Space | Predicted exit length | Measured green | Measured blue |
| --- | ---: | ---: | ---: |
| H³ | 0.199257 | 0.7586 | 0.5755 |
| E³ | 0.200000 | 0.7579 | 0.5743 |
| S³ | 0.200757 | 0.7571 | 0.5731 |

Two measurements exposed errors before enabling curved absorbing glass.

* At the exact centre of the S³ sphere the dot product in the chord
  calculation could give negative zero. On SwiftShader, `atan(-0, 1)`
  then returned π. The ray skipped the near exit and counted the air
  up to the lamp as glass. [Spherical geometry](../src/components/ambient/spherical/spherical.glsl)
  now handles both coordinate axes exactly. Starting at the centre gives
  (1, 0.7071, 0.5) in all three spaces.
* The shadow helper applied its 0.002 blocker margin to the optical
  length as well. A 0.05 camera flight and 0.1 light connection gave
  (1, 0.5047, 0.2547) in E³ and H³. Using the whole sampled segment gives
  (1, 0.5, 0.25). The [S³ check](../tests/witnesses/README.md#absorption-in-three-geometries)
  reaches a disk at 3π/2 along the sampled arc. Reconstructing a shortest
  path from the endpoints would give π/2.

## Verification after the segment refactor

The compiler comparison found changed GLSL and source maps in 141 of
356 synchronous scenes. The remaining 215 matched byte for byte. The
comparison excludes seven asynchronous scenes. Scene data, the uniform
bindings and computed values, warnings and all other recorded outputs
matched in every compared scene.

The light-tree builder compares powers before packing float32 textures.
Computing area first and multiplying by π afterwards changed the grouping
of nearly equal lights in three instanced scenes, even though the individual
powers rounded to the same floats. The surface integrals now multiply
the constant first. The existing packed texture fingerprints match.

The WebGL checks cover short and long arrivals, antipodes, grazing angles,
small apparent sources, shadow offsets at null crossings, absorption,
scattering, and instanced sphere lights with and without a sampled sky.
They check numerical results. Source size and test timing do not measure
GPU throughput.

## Original audit verification

The [shared Cornell scene](../demos/cornellComparison.ts) with ten bounces
produced 13 statically validated fragment shaders. The sphere ran with
direct lighting off, NEE and MIS in each space. Replacing it with a point
at the same position added NEE and MIS in E³ and H³.

* Only S³ direct lighting included `GeodesicSegment`. The sphere sampler
  disappeared with direct lighting off. Only sphere MIS kept the mirror
  density, reduced to lamp and previous point.
* The two point-only MIS shaders omitted the previous light query and
  `lighting_pdf`. Each retained 843 more source characters than NEE,
  including the unreachable density calculation above. This measures
  emitted source. GPU instruction counts and timing were not measured.
* The hyperbolic, spherical and Cornell comparison compiler suites passed
  all 21 tests.
* All 33 numerical checks passed in 12 uncached WebGL scenes. The
  [H³ tests](../tests/witnesses/scenes/hyperbolic.ts) covered the point,
  sphere and distant lamp. The [S³ tests](../tests/witnesses/scenes/spherical.ts)
  covered short and long paths, occlusion beyond π, antipode, rim and
  self-illumination. The long path under MIS measured
  `(0.3993, 0.5989, 0.7985)` against `(0.4, 0.6, 0.8)`. Blocking that
  path returned zero to the test tolerance of 10⁻⁶ for all three estimators.
  Euclidean shadow checks covered a marched surface, a distant surface
  and a fog slab.

To repeat the numerical checks with the project's browser setup, run

```sh
npm run witness -- --no-cache h3-point h3-sphere h3-far \
  s3-lamp-short s3-lamp-long s3-lamp-blocked s3-lamp-antipode \
  s3-lamp-rim s3-lamp-self shadow-aim-march shadow-aim-far shadow-aim-fog
```
