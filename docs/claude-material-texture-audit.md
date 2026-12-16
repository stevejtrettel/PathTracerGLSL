# Materials and textures in E³, H³ and S³

**Historical findings before the coordinate implementation.** See the
[current contract and fixes](claude-surface-coordinates.md) and
[image texture proposal](claude-image-textures.md).

Audit of the working tree on 2026-12-15. Scope is still scenes with a shared
scene description. No changes to runtime behavior.

**All seven surface models work in the shared RGB pipeline. The main gap is
where a pattern lives.** Only three of the sixteen shared primitive types
have their own UV chart. On a vertical Cornell wall the current fallback
drops height entirely. On an imported mesh with no UVs it gives a UV reader
the same coordinates at every vertex. Even a charted sphere can lose its
orientation when the only reader is an illustration shader.

## Which contracts govern this?

- [Compiler GLSL contracts](fable-compiler-contracts.md) §§2.1–2.2, 3.2 and
  3.4 pin scattering conventions and the scene-specific property struct.
  V1-C4 deliberately excludes surface image textures. Environment images
  have a separate resource path.
- [Material models](../src/components/materials/README.md) and the
  [registry](../src/components/materials/index.ts) own fields, derived
  quantities, capabilities and the albedo guide. The [trace loop](trace-loop-contract.md)
  supplies the arriving tangent at the hit. World directions must share a
  base point. The [ambient implementation](../src/components/ambient/README.md)
  owns the metric.
- [Imagery P1 and P2](fable-imagery.md) specify chart selection, retained
  rotations and expressions. [Intrinsic placement](impl-plan-intrinsic-placement.md)
  defines the local frame. [Illustration](../src/components/shading/README.md)
  adds another consumer of hit coordinates, including reachable probe shaders.
- For implementation status use the current descriptors and generator.
  P2 is implemented despite the planning language. The header in
  [checker.glsl](../src/components/materials/checker/checker.glsl) still
  describes every UV as planar. The [color overview](../src/components/color/README.md)
  mentions six models, while the surface registry now has seven.

## What a shared scene can author

| Model | Spatially variable fields | Albedo guide | Behavior |
| --- | --- | --- | --- |
| `lambert` | `albedo`, `emission` | albedo | Diffuse, optionally luminous |
| `checker` | `albedo_a`, `albedo_b`, `uv_scale` | selected square | Diffuse, reads UV itself |
| `mirror` | `f0` | f0 | Delta reflection |
| `ggx` | `f0`, `roughness` | f0 | Rough reflection |
| `dielectric` | `transmittance` | tint | Smooth reflection and refraction |
| `rough_dielectric` | `transmittance`, `roughness` | tint | Rough reflection and refraction |
| `emitter` | `emission` | zero | Terminates at the light |

The [authoring types](../src/compiler/types.ts) allow constants, live
parameters and GLSL expressions with declared float controls. Scalar colors
broadcast to RGB. For both glass models the region supplies the index.
Constant and driven `ior` work. A surface formula for `ior` fails validation
even though the TypeScript union admits it. The diagnostic suggests a
medium, which is only an option in E³. `none` denotes a boundary without a
surface model.

The [generator](../src/compiler/generate/features/materials.ts) resolves the
used rows and derives microfacet alpha from roughness. Emission has a
separate hit-side evaluation path. A first-hit albedo picture and an
illustration requesting `surface_color` use the guide column. A glass tint
in that picture says nothing about how much energy reaches the camera
through glass.

The scattering code is shared. Evaluation returns bare f, sampling returns
f times the absolute cosine divided by density for continuous lobes, and
delta events use the delta flag and zero continuous density. Lambert,
checker and specular paths use the ambient direction operations. The
[microfacet helpers](../src/glsl/core/microfacet.glsl) project at the hit
before GGX and rough glass do ordinary vector math in an orthonormal frame.
The source review found no reason to fork these models by geometry.
Numerical energy and sampling agreement need separate tests.

### Where the texture coordinates come from

| Input | E³ | H³ | S³ |
| --- | --- | --- | --- |
| Scene position | Cartesian | Exponential coordinates at origin | Exponential coordinates at origin |
| Formula `p` | World xyz | Spatial part of hyperboloid point | First three components of unit 4-vector |
| Sphere `uv` | Longitude and colatitude | Same angles of center-to-hit direction | Same angles of center-to-hit direction |
| Disk `uv` | Radius fraction and polar angle | Intrinsic radius fraction and angle | Intrinsic radius fraction and angle |
| Torus `uv` | Ring and tube angles | Intrinsic ring and tube angles | Intrinsic ring and tube angles |
| Mesh with UVs | Barycentric interpolation | Barycentric in insertion chart | Barycentric in insertion chart |
| Other shared primitives | World xz × 0.1 | Embedded xz × 0.1 | Embedded xz × 0.1 |

For a point at distance r along a unit direction d from the origin, formula
`p` is r d, sinh(r) d or sin(r) d respectively. Thus `length(p)` is generally
a poor ruler. In S³, r and π−r along the same direction give the same
`p`. The full point is available as `hit.p` in an illustration shader.
The common material expression inputs are `p` and `uv`. There is no common
object-local 3D coordinate or full-point expression API across field and
emission evaluation. A world-space pattern can be intentional. Changing
the meaning of `p` would change existing scenes.

[Primitive dispatch](../src/compiler/generate/features/intersection.ts)
uses the descriptor's chart when requested. The fallback covers plane,
halfspace, slab, shell, tube, capsule, cylinder, cone, box, rounded box,
wedge, prism and pyramid. It stays fixed in world coordinates when an object
moves. E³ also has a charted quad and opt-in custom SDF charts.
The [painted spheres](../demos/texturedPairScene.ts) exercise the best
supported case. They cannot establish coverage of the other shapes.

### Lighting and scope

| Capability | E³ | H³ | S³ |
| --- | --- | --- | --- |
| Shared camera and color | Pinhole RGB plus other modes | Pinhole RGB | Pinhole RGB |
| Direct light sources | Includes sphere, point, disk, quad and mesh | Sphere and point | Sphere |
| Environment | Includes image and procedural skies | Constant on misses or none | None |
| Mesh boundaries | Thin or closed | Thin | Thin |
| Media, null interfaces, instances | Available | Rejected | Rejected |

See [validation](../src/compiler/analyze/Validator.ts) and the
[light census](../src/compiler/plan/dataTenants.ts). Curved scenes also
exclude light BVH selection and table object dispatch. A dielectric solid
primitive can refract in curved space even though volume transport is
unavailable. A curved mesh cannot represent a closed glass interior.

For a portable directly sampled lamp use a constant sphere light. A glowing
surface and a sampled light have different eligibility rules. Constant
nonzero emission on an eligible object can enter the light roster.
Procedural or live emission is found by paths, so forcing
`sampleAsLight: true` on it fails. Emissive SDFs also rely on path hits.
Image-backed surface fields, normal maps and bump maps remain future work.
The scattering basis alone does not encode UV tangent orientation or handedness.

## Findings in priority order

### 1. A shader can request UVs after the planner has discarded rotation

**Reproduced on WebGL in all three spaces.** Use a sphere of radius 0.25
at the origin, a pinhole at [0,0,0.9] aimed at the origin with FOV 0.9,
and a 17 × 17 one-shot render. Use the center pixel of the linear export.

```glsl
vec3 chart_shade(Hit h, Direction v) { return vec3(h.uv, 0.5); }
```

| Sphere | Expected u | Observed u in each space |
| --- | ---: | ---: |
| Lambert 0.6, identity | 0.750 | 0.750 |
| Lambert 0.6, static +π/4 about Y | 0.875 | **0.750** |
| Checker, same static rotation | 0.875 | 0.875 |
| Lambert 0.6, same angle as parameter default | 0.875 | 0.875 |

The front point starts on +Z. Inverse rotation adds π/4 to its chart
longitude. All four returned v = 0.5. The shader never asks for albedo.
Switching the underlying BRDF should leave this picture unchanged.

[Planner](../src/compiler/plan/Planner.ts) recognizes reachable shader UV
reads in `materialsReadUv`. Earlier, the curved sphere fold and E³
`keepsLocalFrame` consult only the material. A correct UV function then runs
in the wrong frame. The [existing shader test](../tests/compiler/illustration.test.ts)
checks that chart code exists. It cannot catch the wrong input point.

First pin this pixel comparison. Then make the reachable reader information
available before folding. Keep a single frame decision consistent with
table exclusion, instance placement and shared data layout across strategies.
Test a secondary shader, a rotated disk, an off-axis sphere, static versus
driven poses, and an ordinary untextured strategy compiled alongside the
UV reader. Avoid adding a chart matrix to every object.

### 2. A position-only formula can change which lights are sampled

**Reproduced at compile time.** On the same rotated sphere use Lambert
with `albedo: { kind: 'glsl', source: 'vec3(abs(p.x))' }`, `emission: 1`
and `sampleAsLight: true`. Include a separate sphere light to isolate this
diagnostic. E³ rejects the request. H³ and S³ accept it. With automatic
selection the E³ sphere fails the shape eligibility predicate.

`materialReadsUv` intentionally treats every expression as a possible UV
reader. The final position-only shader without emission has no `sphere_uv`
in any space, yet all three retain local ray transforms in nearest and
shadow queries. E³ excludes retained analytic shapes from the light census.
The coarse gate therefore has consequences beyond shader size.

Keep the eligibility and frame decisions consistent. Test a position-only
formula, a genuine UV formula and a constant against the same lamp.
Distinguish chart demand from the ability to sample a sphere with a known
world center and radius. Preserve the constant-emission rule. Measure final
GLSL and roster identity before changing the conservative planner policy.

### 3. Missing coordinates need an explicit authoring policy

[Mesh upload](../src/app/sceneData.ts) leaves absent UVs zero.
[Curved mesh hits](../src/compiler/generate/features/chartMesh.ts) and E³
mesh hits interpolate that channel when UVs are requested. The same shader
above returned (0,0) without UVs and (0.5,0.5) with UVs at the center of
a triangle in all three spaces. Vertices were (−0.3,−0.3,0), (0.3,−0.3,0),
(0,0.3,0), with UVs (0,0), (1,0), (0.5,1). A checker on an unwrapped
mesh can therefore silently become a solid color if the UV stream is lost.

Agree on how to report missing UVs before adding image inputs. A diagnostic
should distinguish an actual UV reader from a position-only formula or a
different object using UVs. Keep authored mesh coordinates intact. For new
primitive charts start with a vertical plane and six labeled box faces.
Specify units, orientation, seams, cap handling and the effect of intrinsic
scaling. Test translated and rotated constructions in the shared Cornell scene.

### 4. Singular points and verification gaps

The three sphere charts evaluate longitude with `atan(d.z,d.x)` at a pole.
The E³ disk has the analogous center case. Both arguments can vanish.
The curved disks already check for a zero radial vector. Choose a consistent
finite convention and test exact centers, poles and both sides of seams.
This is a source-level risk. The probe did not establish a bad pixel there.

## Verification record

- Full Vitest run with a native glslang validator, 140 files and 5,375 tests
  passed. Relevant coverage includes [primitive poses](../tests/compiler/primitivePose.test.ts),
  [mesh insertion](../tests/compiler/intrinsicShapes.test.ts), material
  reachability and [illustration](../tests/compiler/illustration.test.ts).
  The [witness catalog](../tests/witnesses/index.ts) includes curved glass,
  lights and poses plus a constant-expression twin. The full witness catalog
  was not run for this review.
- Temporary compiler probes used the same rotated analytic sphere in each
  space. Seven models × three spaces × constant, driven and formula field
  variants gave **63 passing fragment checks** with glslang. Driven index
  passed separately in all three, formula index was rejected in all three.
  Both [intrinsic shape groups](../demos/intrinsicShapes.ts) and an additional
  plane compiled with UV albedo in each space. A plain Lambert group omitted
  torus chart and mesh UV fetch code. A UV-reading plane also brought in the
  sphere lamp's chart, illustrating the program-wide gate.
- Chromium WebGL via ANGLE Metal ran **21 formula renders** at 33 × 33,
  eight samples, four bounces, MIS. Each linear export was finite with
  nonzero RGB somewhere. Fields used `vec3(uv, 0.4)` and
  `0.4 + 0.1 * sin(p.x)`, glass index 1.5, a sphere lamp at
  [0.48,0.45,0.56] of radius 0.18 and emission [10,9,8]. These are smoke
  checks. They do not measure BSDF normalization, unbiased MIS, per-field
  numerical accuracy, or statistical agreement across geometries.
- The **18 coordinate renders** above checked actual output values.
  Follow up with durable regression fixtures for the failing cases, then
  compare formula and literal twins for reflection, transmission, emission
  and the albedo guide in each geometry before broadening the texture API.
