# Ambient geometry

A scene specifies the space. Each renderer chooses how to measure light or shade
surfaces there. The [seven triangles demo](../../../demos/hyperbolicScene.ts)
builds two rings of the {3,7} tessellation in a totally geodesic plane in H³.
All 29 beads have the same intrinsic radius.

## Scene coordinates

In all three spaces, a position is an exponential coordinate at the origin.
For example, `[0, 0, -1.2]` means travel 1.2 units from the origin in the
negative z direction. This applies to object centres, light positions and
camera positions and targets. Distances between arbitrary points depend on
the metric. In S³ the shortest distance from the origin is at most π even
when the authored vector travels farther.

For scenes using shared features, change only `ambientSpace.type`.
The [painted spheres](../../../demos/texturedPairScene.ts) use one pinhole
camera, two UV patterns and a luminous sphere in all three spaces.

## Start with one sphere

```ts
import { Compiler, fromPoincareBall, oneShot, pathTrace } from '../../compiler/index.js';
import type { CameraDescription, SceneDescription } from '../../compiler/types.js';

const center = fromPoincareBall([0.2, 0, 0]);
const camera: CameraDescription = {
    type: 'pinhole', position: [0, 0, 1.5], target: center, fov: 0.95,
};
const scene: SceneDescription = {
    id: 'my-sphere',
    ambientSpace: { type: 'hyperbolic' },
    objects: [{ type: 'sphere', parameters: { center, radius: 0.45 }, material: 'paint' }],
    materials: { paint: { model: 'lambert', albedo: [0.2, 0.6, 0.8] } },
    lights: [],
    environment: { type: 'constant', color: [1, 1, 1] },
};
const result = new Compiler().compileScene(scene, [
    oneShot({ camera, shading: 'normal' }),
    pathTrace({ camera, estimator: { directLighting: 'none' } }),
]);
```

The default sphere intersection is exact. Put `backend: 'sdf'` on the object to
march its intrinsic distance field. Both methods can appear in one scene.
Use [the shading interface](../shading/README.md) to supply a custom cartoon shader.

## Shared primitives

The [two comparison scenes](../../../demos/intrinsicShapes.ts) share object
arrays, lights, materials and cameras across all three spaces. Open
[shapes and mesh](../../../compare.html?scene=shapes) or
[solids and disk](../../../compare.html?scene=solids) to compare them.

The same constant or parameter-driven transform applies to each primitive below and to a thin
`plane`. For example, change only the ambient space to compare this capsule.

```ts
const capsule = {
    type: 'capsule', material: 'paint',
    parameters: { radius: 0.1, halfHeight: 0.3 },
    transform: {
        position: [0, 0.2, 0],
        rotation: { axis: [0, 0, 1], angle: Math.PI / 4 },
        scale: 0.8,
    },
};
```

First resize the local shape recipe. Positive uniform scale multiplies
lengths and local point coordinates, leaving angles, normals and side
counts unchanged. Then rotate the axes at the pole and parallel transport
them along the radial path to `position`. Angles are in radians. The
resulting frame moves the whole shape by an isometry. This preserves
arc length, including march steps and shadow bounds.

For live controls use the usual `{ param, default }` on position, quaternion,
axis-angle angle or scale. The CPU resolves the pose on updates. Sampled
emitters still require constant placement. For constant authoring groups use
`flattenGroups(nodes, ambientSpace.type)` so composition follows the scene's
isometries. Curved groups are rigid. Set size on the individual leaves.

Marched-only fields have canonical geometry at the local origin. Author
placement through `transform`. The compiler accepts the older standalone
`parameters.center` on the nine migrated fields with a warning. In S³ this
compatibility path preserves the old left-frame axes. For new scenes the
radially transported axes match the mesh convention. Analytic shapes
(`sphere`, `disk`, `box`, `cylinder`) still accept a local `center` that
defaults to zero. Plane normals and offsets are also local.

The planner folds plain sphere centres into world coordinates, including
for light sampling. A retained pose maps the incoming ray into object space
once before intersection. Containment uses the inverse point map, UVs use
the local hit, and normals return to the tangent frame at the world hit.
See [the placement plan](../../../docs/impl-plan-intrinsic-placement.md).

| Type | Parameters | Construction |
| --- | --- | --- |
| `sphere` | `radius` | Ball about the centre |
| `halfspace` | `normal`, `offset` | Negative side of the oriented plane, same convention as `plane`, no centre |
| `slab` | `halfWidth` | Neighbourhood of the plane through the centre perpendicular to Y |
| `shell` | `radius`, `halfWidth` | Layer from radius − halfWidth to radius + halfWidth |
| `tube` | `radius` | Complete Y geodesic thickened by radius |
| `capsule` | `radius`, `halfHeight` | Thickened Y segment, halfHeight excludes the end caps |
| `torus` | `ringRadius`, `tubeRadius` | Thickened circle in the local XZ plane |
| `disk` | `radius`, optional `normal` | Thin analytic disk, default normal +Y |
| `cylinder` | `radius`, `halfHeight` | Tube clipped by perpendicular planes at ±halfHeight |
| `cone` | `halfAngle` | Uncapped cone opening along +Y, apex at centre |
| `box` | `halfSize` (xyz) | Six planes at the specified axis distances |
| `roundedBox` | `halfSize`, `radius` | Metric neighbourhood of the inner box |
| `wedge` | `halfAngle` | Opens along +Y with edge along Z |
| `prism` | `inradius`, `halfHeight`, optional `sides` | Regular polygon at mid-height, geodesic side planes and caps |
| `pyramid` | `inradius`, `halfHeight`, optional `sides` | Regular base at −halfHeight, apex at +halfHeight, inradius measured in the base |

Polygon side counts are integers ≥ 3 and default to 4. The first side faces
+X. Curved half-space intersections can extend to infinity in H³. For a
rounded box every corner must be finite, so the sum of tanh² of the three
half sizes must be below 1. In S³ sphere and disk radii and the shell's
outer radius must be below π. Other radial and axial half extents must
stay below π/2. The torus tube radius must be smaller than its ring radius.

Disk and plane use analytic tests. Sphere offers both backends. The remaining
solids march in curved spaces. Maxima of supporting plane distances are
conservative steps at edges and corners. The [rounded box](../geometry/roundedBox/projection.glsl)
instead projects onto the closest box feature before subtracting the
rounding radius. The gradient samples four geodesic offsets in the hit
frame. A march covers at most one turn in S³ and 32 units of travel in H³
to avoid overflow. Use moderate scene dimensions for float precision.

## Inserting a triangle mesh

Try [the mesh gallery](../../../compare.html?scene=meshes) to open a local OBJ
and compare three chart radii. The displayed distances measure the farthest
vertex from the local chart centre. The linked camera orbits the model.

```ts
import { insertMesh } from '../../compiler/index.js';
import { parseOBJ } from '../../authoring/loadOBJ.js';

const model = parseOBJ(objText, { material: 'paint' });
const object = insertMesh(model, [0.3, 0, 0], 0.2);
```

The helper recentres the source bounding box and replaces its placement.
The position uses scene coordinates. The last argument is the intrinsic
distance to the farthest vertex. For a local buffer of radius R about its
pivot and scale s, the bounding ball has radius d = sR in all three spaces.
The host fits the mesh uniformly to chart radius d in E³, tanh(d) in H³
and tan(d) in S³. Interior vertex distances may change nonlinearly. Raw
buffers retain their pivot. S³ requires d < π/2. Extremely large H³ radii
eventually round to the Klein boundary in float32.

The [Klein](../intersection/mesh/hyperbolic.glsl) and
[gnomonic](../intersection/mesh/spherical.glsl) ray maps keep geodesics
straight for the existing triangle and BVH tests. In S³ only the hemisphere
facing the chart centre represents the mesh. Splitting the ray into chart
visits avoids a second copy at the antipode. The hit parameter becomes arc
length again and the chart plane normal is expressed in the hit frame.

Both charts can reject a mesh before reading its triangle data. In H³
the ball around the mesh pivot projects to a ball of radius tanh(d).
The closest point to the chart origin on `ro + s rd` occurs at
`s = clamp(-dot(ro,rd) / dot(rd,rd), 0, bound)`. The upper endpoint
corresponds to the nearest hit so far or the shadow endpoint. In S³ the
chart tests the great circle against the ball and clips each forward
visit separately. See [acceleration by space](../accel/README.md#acceleration-by-space).

A mesh transform rotates the local model, then parallel transports
its axes from the pole along the authored radial geodesic to `position`.
The [frame](index.ts) is resolved on the CPU. This agrees with the camera's
reference axes. The S³ left frame alone would introduce a roll about the
direction of travel. Try [the teapot behind the pole](../../../compare.html?scene=meshes&model=teapot&position=back&radius=0.60).
Changing the gallery position, rotation or radius updates uniforms and reuses the local BVH.
Raw meshes rotate around their local origin. To rotate a fitted model, retain
its scale and position with `transform: { ...object.transform, rotation }`.

Both curved spaces support thin meshes with live placement, smooth normals and UVs.
Solid mesh containment, instancing and direct
sampling of mesh emitters remain Euclidean.

## CPU geometry for constructing still scenes

For scene code start with the [SceneGeometry example](../../../docs/impl-plan-geometric-constructions.md#building-a-scene-today).
It keeps the embedding internal and returns plain positions and transforms.

[geodesic.ts](constructions/geodesic.ts) is internal CPU math for the three
space forms. It has no renderer dependency or public scene syntax.
`point(space, coordinates)` accepts scene coordinates once. The resulting
point contains an embedded position. A `tangent(base, vector)` always carries
its base and its coefficients in the same orthonormal basis as the shader.
Treat these construction values as immutable. Keep the base when making
a new tangent. Base checks require equal space and exact embedded coordinates.

- `distance(p, q)` uses the shortest arc. `logMap(p, q)` returns its initial
  tangent scaled by length. Coincident points give a zero logarithm.
- `expMap(step)` follows a based displacement. `parallelTransport(v, step)`
  carries v along that path, including a chosen route through the S³ antipode.
  For a ray of unit direction d, the displacement at distance s is s·d.
- `shortestSegment(p, q)` requires a unique, nonzero short arc. Its `at(s)`
  is the unit forward tangent based at the sample point. `transport(v, s)`
  starts at p and defaults to the full arc. Both take intrinsic distance
  in [0, length]. The endpoints retain the supplied bases exactly.
- `frameFromTangents(y, z)` takes two vectors at the same point. It aligns
  local +Y with y, projects z to fix +Z and completes a right-handed frame.
  A zero axis or parallel reference is an error. Use `frameCoordinates`
  to express the result as a constant pose.
- [`framePosition(frame, local)`](index.ts) maps a local scene coordinate
  to a world scene coordinate. For example, the [seven-triangle patch](../../../demos/hyperbolicScene.ts)
  locates neighbours at a fixed distance from each vertex this way.
  Use `framePoint` instead when both arguments and results are embedded.
  Use `composeFrames` to preserve the orientation of an entire child frame.

In S³, a relative sine within 32 machine epsilons of zero is treated as
coincident or antipodal according to the cosine sign. The antipodal
distance is π, but a principal logarithm or shortest segment is ambiguous.
The same angular tolerance rejects parallel frame references. This is a
CPU rounding guard independent of the shader's intersection tolerance.

The [tests](../../../tests/components/geodesic.test.ts) compare against
independent four-dimensional rotations and Lorentz boosts, check a spherical
triangle's holonomy and recover rod endpoints from a lowered midpoint frame.

## What belongs to the space

`Point` stores a chart position in E³ and H³ or a unit four-vector in S³. `Direction` stores components in an
orthonormal basis **at one point**. The three numbers in a direction have a
different meaning when the base point changes. In particular, the direction on
a ray lives at its origin. The shader argument `view` lives at the hit.

| Operation | Geometric meaning |
| --- | --- |
| `ambient_geodesic(x, d, t)` | Move length t with initial unit tangent d. |
| `ambient_distance(x, y)` | Measure geodesic distance. |
| `ambient_direction_to(x, y)` | Unit initial tangent from x to a distinct point y. |
| `ambient_aim(p, q)` | Shortest connection, with travel length and spreading. |
| `ambient_other_aim(first)` | Other first arrival, available when the descriptor sets `aim.hasOther`. |
| `relativePosition(x, y)` | CPU equivalent before normalization, used for the live camera frame. |
| `transverseScale(t)` | CPU transverse length per radian along a geodesic. The signed scales are t, sinh(t) and sin(t) in E³, H³ and S³. |
| `ambient_parallel_transport(v, x, y)` | Carry a tangent from x to y along the joining geodesic. |
| `ray_tangent_at(ray, p)` | Evaluate the ray's tangent at a point on it, before boundary classification and shading. |
| `ambient_spawn_direction(wi, p, escaped)` | Carry the scattered direction to the offset origin and enforce the ray's unit-speed convention. |
| `ambient_dot(u, v, p)`, `ambient_frame(p, n)` | Compare directions at p and build an orthonormal shading frame there. |

The last two operations in the final row share [one implementation](orthonormal.glsl).
This lets all three spaces use the same local laws of reflection, refraction and scattering.
In [Euclidean space](euclidean/euclidean.md) parallel transport is the identity.
The compiler inlines it away.

Each space also provides six small `chart_*` helpers consumed by [charts.glsl](../geometry/charts.glsl)
so primitive UV parameterizations share one implementation across E³, H³, and S³:
`chart_point(p)`, `chart_relative(c, p)`, `chart_axis(v)`, `chart_level(x, w, h)`,
`chart_plane(lateral, x, w, h)`, and `chart_radius(r)`.

### Spreading

`ambient_transverse_scale(t)` is the GLSL counterpart of
`transverseScale(t)`. In E³ and H³ the unique connection from p to q
has initial direction v and a strictly increasing transverse scale S(t).
`ambient_spread_vector(p, q)` gives S(t)v in the frame at p. Its squared
norm is the area per unit solid angle at q. The [unique connection](aim/unique.glsl)
uses the same vector to get the direction and to recover travel length
via `ambient_distance_from_spread`. In H³ the vector is the relative
position in the hyperboloid model. S³ has no single inverse of sin(t).

### Aiming between two points

```glsl
Aim a = ambient_aim(p, q);
Point end = ambient_geodesic(p, a.direction, a.distance);
Direction arrival = ambient_ray_tangent(a.direction, p, q);
```

For regular endpoints, `end` is q and `a.direction` is a unit tangent
at p. The reverse direction at q is `-arrival`. The field `a.spread2`
is the transverse area per steradian, J = S(t)². The point light divides
intensity by J. The [spot light](../lights/spot/spot.glsl) also uses the
reverse direction to evaluate its emission profile at the source.

In [S³](spherical/aim.glsl), the imaginary part of p⁻¹q gives the
direction scaled by sin(d). The two chord lengths determine d throughout
[0, π], including the far hemisphere. For distinct non-antipodal points,
`ambient_other_aim(a)` reverses the direction and changes d to 2π − d
while preserving J. Each direction stops at its first arrival at q.
The [point and spot samplers](../lights/README.md#point-and-spot-sources)
choose one of these arrivals. They exclude subsequent laps.

At zero spreading, the result carries zero direction and retains the
distance (zero at coincidence, π at the antipode). Check `spread2` before
using a direction or dividing by J. There is no clamp on small positive J.
See the [numerical checks](../../../tests/witnesses/README.md#two-point-aiming).

### Analytic hit precision

`spawn_eps_fp(p, n)` supplies the escape margin for a reconstructed analytic
or triangle hit along its unit geometric normal `n`. E³ uses `fp_uncertainty(p)`.
S³ uses the unit norm of the entire quaternion (`FP_UNCERTAINTY_REL`). At the
pole the spatial part vanishes but the angular error of evaluating the geodesic
remains. In the [`aperture-s3` test](../../../tests/witnesses/scenes/intrinsicBeam.ts)
SwiftShader placed the receiver hit 1.72 × 10⁻⁵ behind the plane at
distance 0.3. The unit-scale margin of 256 × 2⁻²³ clears the surface.

In H³, the induced metric on the hyperboloid `X = (x, w)` is
`ds² = |dx_perp|² + |dx_par|² / w²`. By Lagrange's identity, a coordinate
rounding error `|dx| ≤ e` perturbs intrinsic distance along unit normal `n`
by at most `e · √(1 + |x × n|²) / w`, which `spawn_eps_fp` maps back to
intrinsic arc length via `asinh` (floored at `FP_UNCERTAINTY_ABS`). Radial
normals therefore stay near `FP_UNCERTAINTY_REL` at any radius instead of
growing as `sinh(r)`, while transverse normals reflect the true float32
transverse grid spacing `ulp(sinh r)` without overflowing `cosh(eps)`. Even
with cancellation-free boosts, single-chart float32 hyperboloid coordinates
reach their practical transverse resolution ceiling around `r ≈ 10–12`;
`marchLimit = 32.0` is only an upper cap on escaping marches.
Marched hits retain their own intrinsic `MARCH_CLEARANCE`.

### Finite geodesic segments

A `Ray` specifies initial conditions. A `GeodesicSegment` adds the length
of a particular flight. Visibility reads only `segment.ray` and
`segment.distance`. It never reconstructs the length from two endpoints.

| Operation | Responsibility |
| --- | --- |
| `ambient_shadow_segment(hit, wi, travel)` | Escape the surface, aim at the sampled point and preserve the selected path. |
| `ambient_medium_segment(ray, travel)` | Start exactly at a volume event with the sampled direction. |
| `ambient_resume_segment(segment, hit)` | Continue the same connection after a null boundary. Required only where such crossings are supported. |

The [single flight](segments/single.glsl) has two fields. The
[E³](euclidean/segment.glsl) and [H³](hyperbolic/segment.glsl) constructors
use the unique path from the escaped origin to the sampled point. The
[S³ constructor](spherical/segment.glsl) retains the choice of short or
long arc, including the limiting case at a focus. The compiler can inline a
straight-line constructor directly into the occlusion test.

The [resumable implementation](segments/endpoint.glsl) also carries the
original target. E³ and H³ select it only for a walk through null interfaces.
The [S³ walk](spherical/crossing.glsl) also keeps the target. At each
crossing it subtracts the travel to the hit to select the remaining branch,
then recomputes the distance from the escaped point. Near a focus the
transported tangent is better conditioned than the direction to the target.
The [Euclidean equiangular sampler](euclidean/equiangular.glsl) can start a
connection at a medium event with a known target via
`ambient_target_segment`. All of these operations are absent from a
program without direct lighting.

## Absorbing glass

Use a solid primitive with a dielectric surface and a uniform interior in
any of the three spaces. This is the glass in the [shared Cornell room](../../../demos/cornellComparison.ts).

```ts
glass: { model: 'dielectric', ior: 1.51, medium: { sigma_a: [0.22, 1.75, 7.6] } }
```

The coefficients are per unit of intrinsic length. In each channel the
fraction transmitted through length L is exp(−σₐ L). Only the distance
inside the glass contributes. An interface tint would instead multiply
the throughput at each transmission. See the [path contract](../../../docs/trace-loop-contract.md#absorbing-glass)
and the [numerical checks](../../../tests/witnesses/README.md#absorption-in-three-geometries).

### Fog and emitting regions

The [shared fog room](../../../demos/cornellComparison.ts) surrounds both
balls and the lamp with a sphere. Its boundary has no optical surface.

```ts
fog: { model: 'none', medium: { sigma_s: 0.52, sigma_a: 0.055, phase_g: 0.2 } }
```

H³ and S³ support homogeneous interiors behind null or transmissive
boundaries. Uniform scattering and emission use the [same transport
contract](../../../docs/trace-loop-contract.md#homogeneous-interior-media)
as E³. Spatially varying coefficients, gradient indices, ambient media
and equiangular light sampling still require E³.

## Where the compiler uses the space

The [trace-loop contract](../../../docs/trace-loop-contract.md) defines a ray
by its initial conditions. Each intersection backend compares intrinsic travel
lengths against the same `hit.t`. Search bounds belong to the query.

- The [registry](index.ts) pairs a handwritten GLSL library with CPU
  `relativePosition` for [camera aiming](../../compiler/generate/features/camera.ts).
  The descriptor declares GLSL `pointType` separately from its CPU
  `embedPoint` conversion. The planner converts static point rows once, before
  generating geometry or light samplers. Live camera parameters stay in scene
  coordinates and the CPU computes the shader origin and frame from them.
- [Primitive descriptors](../descriptors.ts) declare the available analytic
  and SDF backends. An `intrinsicSdfOnly` shape uses a geodesic march
  and generated gradient in curved spaces. Each curved implementation declares
  its [own bound](../accel/README.md#intrinsic-per-object-bounds). The space
  supplies the travel cap for field searches. The [intersection generator](../../compiler/generate/features/intersection.ts)
  selects the implementation. Its `analyticFacts` function limits linear ray
  shortcuts and constant normals to Euclidean geometry.
- [Light descriptors](../lights/index.ts) supply samplers and matching PDFs.
  [Emitter registration](../../compiler/plan/dataTenants.ts), validation and
  shader generation use the same sampler lookup. The active estimator determines
  whether the sampler survives in the shader.

[Point and Direction](../../glsl/core/structs.glsl) are independent types.
The compiler chooses the point width. The [ray helpers](../../glsl/core/ray.glsl)
ask the space for the tangent along the actual ray. In E³ and H³ the endpoints
determine a unique geodesic segment. In S³ the ray supplies the missing information.

## Spherical coordinates and rays

Set `ambientSpace: { type: 'spherical' }` for the unit 3-sphere. In the
[examples](../../../demos/sphericalScene.ts) a position v is an exponential
coordinate at the north pole. For r = |v| the embedded point is
(sin(r) v/r, cos(r)), with v = 0 mapping to (0,0,0,1). All directions at
radius π represent the south pole. The [CPU conversion](spherical/spherical.ts)
runs once for a static centre and on pose updates for the camera. The camera uses a reference up axis parallel transported
from the pole along the authored radial path. The [CPU frame](spherical/spherical.ts)
rotates its coefficients by −r around the travel direction so the view stays
level as the eye moves along z. The existing orbit controls move in these
authoring coordinates. A look-at target selects
the short arc and must be distinct from the eye and its antipode.

The [shader](spherical/spherical.glsl) represents a point p by its unit
quaternion (xyz,w) and a tangent d by the three coefficients of p(d,0).
This is the left-invariant frame used by Thurston WebGPU. The ray is

```text
q(t) = p (sin(t) d, cos(t))
q'(t) = q(t) (d, 0).
```

Its coefficients stay equal to d even at the antipode. For an arbitrary
vector the short-arc parallel transport rotates its coefficients about d
by −t. Endpoint-only transport and aiming require non-antipodal endpoints.
The distance between two points is always at most π. A hit can occur later
than π because the ray has an orientation. Looking in the opposite direction
can reach the same object by the complementary arc.

A [great 2-sphere](../geometry/plane/spherical.glsl) uses the plane rows
(normal n, offset h) with unit R⁴ normal (cos(h)n, sin(h)). Its equation
along the ray is A cos(t) + B sin(t) = 0. For a [metric sphere](../geometry/sphere/spherical.glsl)
of radius 0 < r < π the right side is cos(r), with A and B the centre's
projections on the eye and initial tangent. The first forward interval
bounds the SDF march and supplies the analytic roots. Each great circle
repeats after 2π, so there is no new geometry to search on later turns.

S³ supports pinhole RGB illustration, surface and volume path tracing, glass,
mirrors and emissive objects. Use point, spot, sphere, disk or soft beam lights for `directLighting: 'nee'`
or `'mis'`. Analytic spheres and disks with constant placement and constant
nonzero emission also register by default. Marched emitters and materials with
`sampleAsLight: false` contribute on hits only. Omit the environment.
A closed ray missing all surfaces contributes zero radiance. S³ supports [absorbing glass](#absorbing-glass)
and [fog](#fog-and-emitting-regions) and requires unrolled dispatch.
In [surface expressions](../../../docs/claude-surface-coordinates.md),
`p` and `worldP` are intrinsic log vectors. The signed fourth component
distinguishes hemispheres when computing the logarithm. Custom illustration
shaders can read the full `hit.p`, including w.

Run `npm run witness -- s3-arcs s3-marched s3-pole s3-glass` to test both
routes, holonomy, antipodal incidence and transmission.

### Spherical area lighting

From an exterior point at distance d from the centre, a lamp of radius r
subtends two antipodal caps when d + r < π. Their angular radius α satisfies
sin α = sin r / sin d. The [sampler](../lights/sphere/spherical.glsl) draws
uniformly on their union, with density 1 / (4π (1 − cos α)). It shares the
oriented roots with the sphere primitive. When the lamp contains the antipode
every direction reaches it and the density is 1 / (4π). An emitting surface
that also scatters can see itself around the great circle.

The [shadow segment](spherical/segment.glsl) keeps the sampled arc after
offsetting the origin. It re-aims at the sampled point along the same branch.
A transverse origin offset ε changes the aim by roughly ε / |sin(t)| for
travel length t. Near a focus, where sin²(t) ≤ ε in unit curvature coordinates,
the query keeps the transported tangent and sampled travel length to avoid
magnifying the offset. Only the visibility query uses the adjusted segment. BSDF values and MIS densities use the original
direction at the shading point.

Run `npm run witness -- s3-lamp-short s3-lamp-long s3-lamp-blocked s3-lamp-antipode s3-lamp-rim s3-lamp-self`
to compare NEE, MIS and BSDF sampling against the one-bounce analytic values.

### Spherical disk lights

The [Cornell comparison](../../../compare.html?scene=disk) uses the same
one-sided disk with intrinsic radius r in all three rooms. In S³ it is a cap
of a great 2-sphere. Its intrinsic area is 2π(1 − cos r) = 4π sin²(r/2).
The light-selection weight uses this area even when some of the surface is
hidden from a particular observer.

**Which arc reaches the emitting face?** Let N be the unit R⁴ pole of the
supporting plane, pointing out of the front face. At the receiver p let
a = ⟨p,N⟩ and b = ⟨V,N⟩ for an initial unit tangent V. Along the ray the
signed plane level is

    f(t) = a cos(t) + b sin(t).

At an emitting hit y, f(t) = 0 and f′(t) < 0. Since a = −sin(t) f′(t),
the sign of a fixes the arc. A positive value requires t < π. A negative
value requires t > π, so the ray first crosses the plane at −y. If that
point belongs to the disk, its back blocks the light. The [intersection
routine](../geometry/disk/spherical.glsl) tests the crossings in order.
For a long arc the visible part of a disk wider than a hemisphere therefore
has radius π − r, since the distances of y and −y from the centre sum to π.

**How is the probability measured?** The [light](../lights/aperture/spherical.glsl)
draws a uniform direction in a cone enclosing the visible part of the disk.
Let R be r on the short arc and min(r, π − r) on the long arc. When
R < π/2 and both p and −p lie outside the enclosing ball, the tangent
right triangle gives sin α = sin R / sin d, where d is the distance to the
centre. Aim towards the centre for short arcs and in the opposite direction
for long arcs. The density per solid angle is 1 / (2π (1 − cos α)).
Use the full sky at density 1 / (4π) when the cone bound is unavailable.

A miss or a first hit on the back contributes zero without another draw.
Consequently the MIS density for a known emitting hit is the original draw
density. At grazing angles the cone can include many misses. This costs
samples but keeps the density explicit and finite at a focus. The existing
oriented shadow segment handles occlusion along the accepted path.

**At a focus**, a ray starting in the plane first crosses at −p after π,
then returns to p after 2π. The sign of b distinguishes the two faces.
A ray lying entirely in the plane has no isolated crossing. The sampler
uses the analytic hit margin `spawn_eps_fp(p, d.normal)` for the residual plane level when p or −p belongs
to the disk. This prevents a computed hit on a scattering lamp from seeing
itself at nearly zero travel. The offset intersection ray keeps its actual
level. The [blocked return test](../../../tests/witnesses/README.md#spherical-geometry)
puts an occluder at the antipode to distinguish the two path lengths.

## Hyperbolic coordinates

Curvature is −1. For a scene position v = r u with unit direction u, the
[CPU conversion](hyperbolic/hyperbolic.ts) produces x = sinh(r) u.
The shader stores x as a vec3. The corresponding hyperboloid point is
X = (x, √(1 + x·x)), with negative sign on the time coordinate in the
Lorentz product. Radii, plane offsets and ray parameters are intrinsic lengths.

To migrate a scene that supplied hyperboloid spatial coordinates x directly,
use `fromHyperboloid(x)` at the boundary of that construction. For instance,
replace `[0, 0, Math.sinh(d)]` with `[0, 0, d]`. The compiler also exports
`fromPoincareBall(p)` and `fromKleinBall(p)` for points inside the open unit
ball. All three helpers return scene coordinates. Existing calls to
`fromPoincareBall` need no additional conversion.

The boost B(x) taking the pole to X sends a spatial vector d to

```text
B(x)(d, 0) = (d + x (x·d)/(1+w), x·d).
```

This is the orthonormal frame used in Thurston's H³ implementation. The
[GLSL](hyperbolic/hyperbolic.glsl) advances a ray by taking the spatial part of
cosh(t) X + sinh(t) B(x)(d, 0). For aiming, the spatial part of B(x)⁻¹ Y points
along the geodesic and has length sinh(distance). Both the
[CPU boost](hyperbolic/hyperbolic.ts) and GLSL `h3_relative` rationalize the
longitudinal component on inward steps (`w − r = 1/(w + r)` and
`t − y_par = (1 + |perp|²)/(t + y_par)`) so O(e²ʳ) terms never cancel far from
the pole. Parallel transport between the two boost frames is a rotation whose
axis times the tangent of half its angle is
`((y − x) × x) / (1 + wₓ + wᵧ + cosh d)`, keeping the denominator strictly
positive even when `wₓwᵧ` rounds to `x·y`. Similarly, the
[Klein mesh chart](../intersection/mesh/hyperbolic.glsl) uses the polar
decomposition `B(c)⁻¹ B(P) = B(X) R_{P→c}` so the chart ray derivative
`rd = w u_perp + u_par`, far bound denominator, and pulled-back plane normal
avoid O(e²ʳ) cancellation at large radius.

The [sphere](../geometry/sphere/hyperbolic.glsl) transforms its centre into
the ray origin's frame and splits it into a longitudinal component a and a
perpendicular component of length b. For radius r the two intersection times are

```text
m = √(1 + b²)
t = asinh(a/m) ± asinh(√(sinh²(r) − b²)/m).
```

A negative radicand means a miss. These same roots bound the marched interval.
The signed distance is distance(p, centre) − r. Its outward unit normal points
away from the centre in the tangent space at p. The UV chart uses the direction
from the centre to p in the centre's frame.

## Geodesic planes and lighting

The [Cornell room](../../../demos/hyperbolicCornellScene.ts) uses five thin,
totally geodesic planes. With a unit normal n and offset h, the plane satisfies
cosh(h) n·x + sinh(h) w = 0. Its signed distance at the pole is h.
In the ray frame the unit Lorentz normal is (v, −A). With B = v·d, the
plane equation along the ray becomes A cosh(t) + B sinh(t) = 0.
A forward hit requires opposite signs and B² > A². The
[intersector](../geometry/plane/hyperbolic.glsl) evaluates B² − A² as
1 − |v − Bd|² using the unit normal identity. Then
t = asinh(|A| / √(B² − A²)), avoiding the loss of distant roots when
tanh(t) rounds to one. Shading uses the normal in the hit frame. The compiler reserves linear axis intersections and constant
normals for Euclidean geometry.

For a lamp at distance d, the length of h3_relative is sinh(d). A point source
of intensity I contributes I/sinh²(d) before the surface cosine and BSDF.
A [spherical source](../lights/sphere/hyperbolic.glsl) of radius r subtends
a cone with sin(θ) = sinh(r)/sinh(d) outside the sphere. The sampler and MIS
density use the same solid angle 2π(1 − cos θ). The source radiance is constant
across this cone. Visibility ends at the near intersection along the sampled ray.

### Hyperbolic disk lights

[Compare the same lamp in H³, E³ and S³](../../../compare.html?scene=disk).
The `normal` is a direction in the orthonormal frame at the disk centre.
The disk emits from its positive side. The position uses ordinary scene
coordinates and the radius measures geodesic distance along the plane.

```ts
lights: [{
    kind: 'disk', position: [0, 0.48, 0], normal: [0, -1, 0],
    radius: 0.22, emission: [11, 10.5, 9.75],
}]
```

The polar area element in the plane is sinh(ρ) dρ dφ, so a disk of radius
r has area A = 4π sinh²(r/2). In coordinates u = sinh(ρ/2) (cos φ, sin φ)
the area element is simply four times planar area. The [sampler](../lights/aperture/hyperbolic.glsl)
draws u uniformly in the Euclidean disk of radius sinh(r/2). The
[shape](../geometry/disk/hyperbolic.glsl) uses the double-angle identities
to construct the point in its centre frame, then applies the ambient boost.
This also works at u = 0 without normalizing a zero vector.

Let p be the receiver and y a sampled point on the disk. For the unit
Lorentz normal N of the supporting plane, let h = ⟨N,p⟩. Intersection
and sampling share this signed plane level. Only h > 0 sees the front.
Writing p = cosh(d) y + sinh(d) v for the unit tangent v at y toward p
gives h = sinh(d) ⟨N,v⟩ since ⟨N,y⟩ = 0. Thus

    emitter cosine = h / sinh(d)
    density per solid angle at p = sinh²(d) / (A · emitter cosine)

Both direct sampling and the MIS density use these formulas, with sinh²(d)
from the squared length of `h3_relative(p, y)`. On a BSDF hit the density
uses the original shading point and the actual hit. The direction stored
at the numerically offset ray origin is unnecessary. The lamp returns
unchanged radiance. Light selection weights use π A times mean radiance.

## Hyperbolic support

- H³ supports RGB pinhole views, analytic planes, analytic or marched spheres,
  deterministic illustration probes, dielectric crossings and volume path tracing.
  Put point, spot, sphere, disk or soft beam sources in `lights` for NEE or MIS. Analytic spheres
  and disks with constant placement and constant nonzero emission also enter
  the light registry by default. Set
  `sampleAsLight: false` to score them on hits only. Marched emitters always
  contribute on hits only. A constant sky contributes on misses.
  With `directLighting: 'none'`, a path can hit a sphere, disk or beam aperture but cannot
  sample a point source.
- The validator rejects other curvatures,
  instance acceleration, table dispatch, light trees and directional skies
  in H³. [Absorbing glass](#absorbing-glass) and [fog](#fog-and-emitting-regions)
  use the intrinsic region query.
- Use moderate coordinates. Hyperboloid coordinates grow exponentially with
  distance. Single-precision arithmetic loses fine detail far from the pole and
  for nearly coincident points. The current camera controls move exponential coordinates.
  Large scenes will need local frames or recentering.

## Check the hyperbolic geometry

Run `npm run witness -- h3-exact h3-marched h3-glass h3-point h3-sphere h3-far`. The
[GPU checks](../../../tests/witnesses/scenes/hyperbolic.ts) measure distance,
normal incidence, the signed holonomy of a right triangle, a diffuse bounce
under a unit sky, two dielectric crossings and a finite shadow with a reflected
target beyond the eye. Two calibrated lamps check Lambertian albedo under NEE and MIS.
The far scene checks a plane and an emissive sphere at distance ten.
The [disk checks](../../../tests/witnesses/README.md#hyperbolic-geometry)
compare three estimators against the projected solid angle of the source.
The [compiler tests](../../../tests/compiler/hyperbolic.test.ts)
check the live look-at frame against the four-dimensional tangent projection
and verify which operations survive specialization.
