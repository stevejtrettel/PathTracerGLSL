# Geometric constructions for still scenes

**Implemented 2026-12-15.** The construction-time interface lives in
[authoring/geometry.ts](../src/authoring/geometry.ts). The broader
[scene language](fable-authoring-language.md) is still a draft.

## Building a scene today

Choose the space once. Give points ordinary scene coordinates. Measure
along a segment in units of arc length, and use the same path to carry
a reference direction to the point where it is needed.

```ts
import { SceneGeometry, shortestSegment, tangent } from '../src/authoring/geometry.js';

const geometry = new SceneGeometry('spherical');
const start = geometry.point([0, 0, 0]);
const end = geometry.point([0.4, 0.3, 0]);
const edge = shortestSegment(start, end);
const half = edge.length / 2;
const normal = tangent(start, [0, 0, 1]);
const frame = geometry.frame(edge.at(half), edge.transport(normal, half));

const layout = geometry.layout([{
    kind: 'group', name: 'edge', transform: frame.transform(),
    children: [
        { name: 'rod', type: 'cylinder', material: 'gold',
          parameters: { radius: 0.025, halfHeight: half } },
        { name: 'marker', type: 'sphere', material: 'coral',
          parameters: { radius: 0.032 }, transform: { position: [0.034, 0, 0] } },
    ],
}]);
```

Spread `...layout` into a scene with its own id, materials and lights.
It contains the space tag and flat objects. Paths are `edge/rod` and
`edge/marker` in that order. All construction values stay on the CPU.
Rebuild the layout when the space changes. Each strategy can reuse it.

| Need | Operation |
| --- | --- |
| A point from an authored position | `geometry.point([x, y, z])` |
| Scene coordinates of a computed point | `geometry.position(edge.at(half).base)` |
| A direction at a particular point | `tangent(start, [0, 0, 1])` |
| A frame with +Y along a tangent and projected +Z fixing roll | `geometry.frame(alongY, towardZ)` |
| A local offset expressed in the surrounding scene | `frame.position([0.034, 0, 0])` |
| The frame's rigid placement including orientation | `frame.transform()` |
| The scene's space and ordered leaves | `geometry.layout(nodes)` |

Use a local offset inside a placed group, as in the example. For an
independent bead outside that group use `frame.position(offset)` instead.
Doing both applies the frame twice. To move an already fitted mesh, put
it in the group's children. Its local placement, buffer references and
fit scale survive. The frame has no size parameter. Identity placement
returns `undefined`, just like [flattenGroups](../src/authoring/flatten.ts).

For known endpoints use `edge.transport(normal)` to arrive at the exact
end point. For a deliberately chosen displacement use
`parallelTransport(normal, step)` and continue from its returned base.
These choices can describe different paths on S³. See the
[CPU contract](../src/components/ambient/README.md#cpu-geometry-for-constructing-still-scenes)
for distances, exponential and logarithmic maps and ambiguous endpoints.

The [authoring tests](../tests/authoring/geometry.test.ts) exercise the
two frame outputs, cross-space and wrong-base errors, identity omission
and a fitted mesh under a rotated parent in all three spaces.

## First experiment · built 2026-12-15

[Compare the three triangles](../compare.html?scene=triangle) or read the
[shared scene](../demos/geodesicTriangle.ts). The factory takes the space
once. It uses [CPU constructions](../src/components/ambient/constructions/geodesic.ts)
and ordinary group literals. Each edge is a local Y cylinder. The AB group
also carries a small coral bead at x = 0.034 so an accidental half turn is
visible. A final rigid displacement recentres the entire triangle.

Both legs measure 0.55. The closing length is 0.7964 in H³, 0.7778 in E³
and 0.7571 in S³. The labels report the computed arc length between bead
centres. With the shared camera at z = 0.92 and a 56° vertical field of view
the apparent size ordering reverses. Inspect the normals to check the joins.

[Geometry tests](../tests/components/geodesic.test.ts) exercise the math.
[Scene tests](../tests/compiler/geodesicTriangle.test.ts) check all six cap
centres after group composition, the marker against the projected bisector,
and the shader and binding equivalence of AB to a literal rod with the same
resolved pose. Both MIS and normal views use constant placements.

## Second experiment · built 2026-12-15

[Seven triangles at a vertex](../lab.html?scene=h3-seven) uses
[the same frame construction](../demos/hyperbolicScene.ts) to build the
two rings of a {3,7} patch. At each first-ring vertex, aim +Y at the pole
and carry the plane normal along the radial segment for +Z. Measure the
three new neighbours in this frame, at distance one edge and angles
2, 3 and 4 times the vertex angle from +Y toward +X.

This example needs locations alone. `framePosition(frame, local)` maps a
local exponential coordinate to a scene position using the ambient
embedding and frame action. The oriented triangle rods still need the full
pose. Keep the two results distinct, especially at the S³ antipode where a
position cannot retain roll. No additional ring or prefab API was needed.

The [regression test](../tests/compiler/hyperbolic.test.ts) retains the old
Lorentz construction as an independent reference. It checks all 29 vertices
in order, including radii and materials. At 576 × 576, the ink,
normal and path-traced PNGs each matched their respective originals byte
for byte. The path-traced comparison used Metal after software rendering
timed out. Reordering floating point operations changed a few generated
coordinate literals by at most 1.8 × 10⁻¹⁵.
The patch now uses `frame.position(local)` at the authoring boundary.

## Authoring review after both experiments · 2026-12-15

### 1. Fixed S³ endpoint mismatch

In the original [triangle](../demos/geodesicTriangle.ts), changing the leg
from 0.55 to 0.20 could fail with “Tangent base points differ”. A came
from `point(type, a)` while its normal came from a separate walk with
`parallelTransport(normal, tangent(O, a))`. S³ normalizes a quaternion
product on this walk. At 0.20 rounding was enough to fail the intentional
exact check in [sameBase](../src/components/ambient/constructions/geodesic.ts).

For a construction specified by its endpoints, carry the reference to
the existing endpoint. This is what the tessellation already does.

```ts
const gold = rod('AB', AB, 'gold', OA.transport(normal));
const ivory = rod('BO', BO, 'ivory', shortestSegment(O, B).transport(normal));
```

Keep the exact base check. Nearby points may be genuinely different.
Keep displacement-based transport for a deliberately chosen path, such
as a great circle through an antipode. In that case use the returned
tangent's base as the constructed endpoint. Replacing a chosen path by
a shortest segment can change its transport.

**Reproduction.** In a temporary copy, vary the local leg length over
`i / 100` for integer i from 20 through 100. Build the three scenes at
each setting. Repeat with the two lines above, compile both strategies,
and compare AB to the three right-triangle laws in this document.

| Space | Original failures | After fix | Largest AB error after fix |
| --- | ---: | ---: | ---: |
| E³ | 0 / 81 | 0 / 81 | 0 |
| H³ | 0 / 81 | 0 / 81 | 7.3 × 10⁻¹⁶ or less |
| S³ | 19 / 81 | 0 / 81 | 4.5 × 10⁻¹⁶ or less |

Both strategies compiled in all 243 cases during the review. The
[permanent regression](../tests/compiler/geodesicTriangle.test.ts) checks
the lengths and object paths for all 243 layouts. The 0.55 scene retains
its endpoint, roll and shader checks. This sweep tests construction, and
the default camera remains composed for 0.55.

### 2. Separate embedded points and scene coordinates

The old Point.position and Transform.position were both triples in H³.
A point authored at [1,0,0] contains [1.1752011936438014,0,0] internally.
Assigning the embedded value directly would place an object 17.5% too far
from the pole. The authoring module now keeps the embedding key internal.
Use `geometry.position(p)` to obtain a fresh scene tuple. In S³ this
chooses a principal radial path. Only a complete frame retains roll at
the antipode.

### 3. The two useful outputs of a frame

| Author's task | Triangle | Seven-triangle patch |
| --- | --- | --- |
| Choose +Y | Forward at the midpoint of the directed edge | Back toward the pole at a first-ring vertex |
| Choose +Z | Transport the plane normal to the midpoint | Transport the plane normal to the vertex |
| Use the frame | Orient a rod and its off-axis child together | Locate three new neighbours at known local offsets |
| Emit | One constant group transform before flattening | Three ordinary sphere centres |

The author should control edge direction, reference normal and which
neighbours to emit. The triangle uses the sign of +X to place the coral
marker. The patch uses that sign to choose the order of the coloured
beads. An automatic choice of roll can look correct on an isolated
cylinder and fail both of these tests.

The triangle uses `frame.transform()`. Its conversion to a unit-scale
placement is isolated in [transformFromFrame](../src/authoring/flatten.ts).
The patch only needs a location, supplied by `frame.position(local)`.

The common operation is **choosing a frame from two based tangents**.
A midpoint-only operation would fit one scene. A circle helper would
hide which neighbours are shared in the other. Keep `rod` a scene
function and keep the sevenfold loop explicit.

### 4. What to carry into the authoring language

The two sketches below predate the experiments. Evaluate them against
the same tasks.

| Criterion | Explicit functions (A) | Geometry-scoped values (B) | Evidence from both scenes |
| --- | --- | --- | --- |
| Select the metric once | Passing space again at every operation risks disagreement | A scene can own the space | Pass it when making a point. Let subsequent operations infer it from their operands. Bind flattening and the scene tag to that same selection. |
| Express orientation | Two based inputs show direction and roll | A segment method can bundle sampling | Both need arbitrary frames. Keep a general operation and explicit transverse reference. |
| Control units | Names can expose the distinction | A method can still hide it | Keep arc length in scene units and half-height explicit. Avoid an ambiguous `at(0.5)` for midpoint. |
| Integrate with existing scenes | Works with literals and ordinary prefab functions | Fits the planned mutable scene classes | Retain today's literal path. Future classes can consume the same values without a parallel scene tree. |

Use the current combination of functions and segment values. If the
[language draft §§7, 11–12](fable-authoring-language.md) advances, let
its Scene own the space. Keep tuple assignment for scene positions and
class instances for nodes and matter. The draft records a class-based
authoring preference and leaves the exact syntax open. These experiments
do not require a Vector3 class, a second geometry registry, live
subscriptions or changes to the [flat compiler boundary](fable-transforms.md).

The existing `flattenGroups(nodes)` default is E³. A curved factory can
accidentally omit the second argument. The new `geometry.layout(nodes)`
binds both flattening and the space tag to the same geometry.

### 5. Verification

All 332 synchronous suite scenes preserved their compiled digests after
migration. The digest skips seven asynchronous scenes. The authoring
layer composes existing poses using groups and has no operation for
overwriting an already placed leaf.

[The triangle's compiler test](../tests/compiler/geodesicTriangle.test.ts)
copies the resolved pose into a literal. That verifies the cost of lowering
at fixed inputs. The independent cap, marker and right-triangle checks
verify the geometry. [The patch test](../tests/compiler/hyperbolic.test.ts)
checks the ordered 29-bead result against a separate Lorentz calculation.
Retain both kinds of evidence when changing the authoring surface.

## Original brief and design history

The remaining sections record the original plan and sketches. Use the
[implemented interface](#building-a-scene-today) for new scenes.

Build one still life from three points. Put a bead at each point and a
cylinder along each edge. Hold the two legs and included right angle fixed.
The closing edge should be longer in H³ and shorter in S³ than in E³.
The same scene source should produce all three images by selecting the space
once. No scene author should need a chart conversion or a shader.

## What is already decided

- [Transforms §§1, 3–4](fable-transforms.md) owns placement and the flat
  compiler boundary. [flattenGroups](../src/authoring/flatten.ts) already
  composes constant transforms in the selected space. Pass the space
  explicitly for curved scenes. Preserve document order and name paths.
- [The authoring language §§1–2, 5, 7–9, 12](fable-authoring-language.md)
  is a draft. Its geometry-first approach and build phase fit this work.
  Pure construction values can serve today's literals and later become
  inputs to its typed shapes and mutable nodes. This proposal leaves the
  staging of the language, naming, freezing and single-parent rules intact.
- [Ambient coordinates](../src/components/ambient/README.md) and
  [intrinsic placement](impl-plan-intrinsic-placement.md) describe the
  implementation today. Positions in a scene are exponential coordinates at
  the pole. A curved pose is rigid. Leaf dimensions and mesh bounding
  radius can be resized separately. Curved groups remain rigid.
- [The SDF contract](fable-sdf-contract.md) keeps shape fields local.
  A construction supplies ordinary parameters and a constant transform.
  It cannot add endpoint fields to a cylinder, select a backend, generate
  a field, or alter ray marching.
- [Camera poses](../src/authoring/strategy.ts) belong to measurement.
  [cameraBasis](../src/components/camera/basis.ts) uses forward toward
  the target, local −Z for viewing and a radially transported up reference.
  Keep camera conventions separate from a cylinder's local +Y.

**Execution boundary.** Evaluate constructions once when building the
scene, before flattening and before compiling any strategies. A change of
space rebuilds the construction from its original inputs. Changing just the
space tag on an already resolved list of lengths and rotations cannot
recompute a triangle. Keep one space selection as the source of both the
construction law and the resulting scene tag.

No animation graph, parameter subscriptions, extra uniforms, new GLSL,
compiler nodes or alternate scene format. Existing live fields elsewhere
in the scene pass through their ordinary path. Construction inputs must
be constants. Never silently use a driven field's default as a constant.

## First scene and independent answer

In the tangent plane XY at the pole O, walk a = 0.55 along +X to A and
b = 0.55 along +Y to B. In the existing scene notation those positions
are simply [a,0,0] and [0,b,0]. Construct the oriented edges OA, AB and
BO. Place the beads and three thin rods in one local group. Use a distinct
material for AB and one small asymmetric detail to show its orientation.
Move the whole group off the pole for a second test. Keep the same
materials, camera and lighting recipe in the three panels.

| Space | Expected length of AB from the right triangle law |
| --- | --- |
| E³ | hypot(a,b) |
| H³ | acosh(cosh(a) cosh(b)) |
| S³ | acos(cos(a) cos(b)) |

Use these formulae only as independent test oracles. Compare intrinsic
lengths, not screen lengths. A sphere at either endpoint conceals small
gaps, so verify cap centres analytically before judging the render.
Use the existing [comparison page](../pages/compare.ts) after the math passes.

## Minimal operations and ownership

Start at the consumer and work backwards. A rod needs just a length and
an oriented midpoint frame. A mesh, patterned box or local assembly can
reuse that exact frame without knowing anything about rods.

| Value | Meaning | Owner |
| --- | --- | --- |
| Point | A location in a particular space | CPU ambient math |
| Based tangent | A vector in the orthonormal basis at a particular point | CPU ambient math |
| Short segment | Start, initial unit tangent and positive intrinsic length | CPU ambient math |
| Oriented frame | Embedded origin and three right-handed orthonormal columns | Existing IntrinsicFrame |
| Placement and dimensions | Constant Transform and ordinary primitive parameters | Authoring |

Keep metric formulae alongside the space implementations in
[components/ambient](../src/components/ambient/index.ts). Audit the existing
CPU functions first. The descriptor's relativePosition takes **scene
coordinates** and returns a direction up to scale. framePoint takes an
**embedded local point**. H³ uses three numbers for both, so tuple length
cannot catch a mix-up. Keep conversions inside the math boundary. Use
space-specific internal types or private constructors and check tangent
base points. Do not change the serialized Vec3 format.

Put construction policy and conversion to authoring values in
[src/authoring](../src/authoring/). Reuse intrinsicFrame, framePoint,
frameTangent, composeFrames, inverseFrame and frameCoordinates. The latter
returns translation and rotation. Map translation to Transform.position
with the existing constant transform lowering. Keep the full orientation
when converting an S³ frame back to scene coordinates. An origin alone
loses the path at the antipode.

In E³, H³ and S³ an oriented frame determines an isometry. Avoid making
that a universal claim about future Thurston geometries. Transport along
a path, and the existence of a rigid motion carrying one frame to another,
are different capabilities.

## Segment and orientation semantics to review

1. **Endpoints.** Choose the unique shortest arc from P to Q. In E³ use
   the displacement. In H³ use the spatial displacement in P's inverse
   boost frame, with length asinh(norm(displacement)). In S³ use the
   imaginary part of conjugate(P) Q and atan2(its norm, dot(P,Q)).
   Normalize the displacement only after checking degeneracy. Use stable
   relative coordinates from the existing occupants. Do not subtract
   pole coordinates to find an arbitrary curved displacement.
2. **Sampling.** Distance along the oriented segment is in world units.
   Midpoint means L/2. If fractions are exposed give them a separate name.
   Evaluate the geodesic from its seed. Carry its forward tangent and the
   transverse axes along that same path by parallel transport. Independent
   absolute orientations at successive points introduce unintended roll.
3. **Roll.** For a +Y rod take Y along the path. Given a transverse
   reference at the start, project it perpendicular to Y and normalize
   as Z. Set X = Y × Z and recompute Z = X × Y. Carry the triad to the
   midpoint. For the triangle use the plane normal transported from O
   to each start. A bare positional triple is never an unlabelled tangent
   at an arbitrary point. Test the sign with a visible +X detail.
4. **Lowering.** Place a centred cylinder at that frame with halfHeight
   L/2, chosen intrinsic radius and unit placement scale. The endpoints
   are cap centres. For a capsule they are the centres of the rounded
   ends. Its outer length includes both radii. For a mesh keep the
   artist's local pivot, orientation correction and fitted size. Compose
   the frame once, in the same parent coordinates as the endpoints.
5. **Ambiguity.** Coincident points have distance zero and no directed
   segment. S³ antipodes have distance π and no unique shortest arc.
   Reject ambiguous endpoint constructions with the offending edge and
   a remedy. A future explicit initial tangent and length can select a
   path, including long arcs. Do not silently choose a meridian. Keep
   shape domain checks separate from whether a path exists. Reject
   invalid dimensions, nonfinite data and a parallel explicit reference.
   Establish numerical tolerances with near-degenerate tests in fp64.

## Two sketches for review

These are alternatives on paper. Neither syntax exists. Both examples
use the same scene-level space choice and the same local helper for the
plane normal. The helper carries +Z from the pole to the edge's start.
The labels name oriented edges and keep the original point order.

**A. Explicit functions.** The metric is passed to each construction.
This fits today's ordinary scene modules and makes dependencies visible.

```ts
function edges(space, O, A, B) {
    return [[O, A, 'OA'], [A, B, 'AB'], [B, O, 'BO']].map(([p, q, name]) => {
        const edge = shortestSegment(space, p, q)
        const z = planeNormalAt(space, p)
        const frame = midpointFrameY(edge, z)
        return {
            name, type: 'cylinder', material: name === 'AB' ? 'gold' : 'chalk',
            parameters: { radius: 0.025, halfHeight: edge.length / 2 },
            transform: toTransform(frame),
        }
    })
}
```

**B. Geometry-scoped values.** Capture the space once. A segment carries
its own sampling law. This reads closer to the draft's object style but
requires deciding how values from incompatible spaces are diagnosed.

```ts
function edges(space, O, A, B) {
    const g = geometry(space)
    return [[O, A, 'OA'], [A, B, 'AB'], [B, O, 'BO']].map(([p, q, name]) => {
        const edge = g.segment(p, q)
        const z = planeNormalAt(space, p)
        const frame = edge.midpointFrame({ along: 'Y', z })
        return {
            name, type: 'cylinder', material: name === 'AB' ? 'gold' : 'chalk',
            parameters: { radius: 0.025, halfHeight: edge.length / 2 },
            transform: frame.toTransform(),
        }
    })
}
```

**Expected AB before any parent placement, E³.** For a = b = 0.55,
the unit direction from A to B is (−1,1,0)/√2. Positive 45° rotation
about Z maps +Y to that direction and leaves +Z fixed. Equivalent unit
quaternions differing by an overall sign represent the same result.

```ts
{
    name: 'AB', type: 'cylinder', material: 'gold',
    parameters: { radius: 0.025, halfHeight: 0.55 / Math.sqrt(2) },
    transform: {
        position: [0.275, 0.275, 0],
        rotation: [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)],
    },
}
```

In H³ and S³ the same output fields carry the intrinsic midpoint, the
rotation after undoing radial transport, and half the respective closing
length. Averaging scene coordinates would give the Euclidean midpoint in
all three panels and fail the endpoint test.

## Implementation sequence and exit tests

1. **Inventory and mathematical tests.** Write the right-triangle oracles
   and endpoint fixtures, including points away from the pole. Check
   direction reversal, unit speed, midpoint symmetry, transport preserving
   dot products, handedness and the antipode cases. Compare a transported
   frame with an independent 4D rotation or Lorentz boost. Verify a rigidly
   moved construction matches constructing from moved inputs, including
   the moved transverse reference.
2. **Smallest construction.** Build one constant segment and one midpoint
   frame. Lower one rod and one asymmetric object. Recover both endpoints
   by applying the resulting frame to local points at ±L/2 on Y. Test
   short, vertical, reversed and off-axis segments. Verify a nested group
   cannot apply the parent twice. Preserve a fitted mesh's buffers and size.
3. **Compiler equivalence.** Compare with a hand-written constant scene
   using identical resolved numbers, names and order. Require identical
   generated shader source, bindings and data layout for the same strategy.
   Separately compare independent geometric results numerically. Confirm
   there is no driven placement decoder or new GLSL dependency. Existing
   constant placement code can still be required for local UVs and normals.
4. **Still image review.** Render the triangle in all spaces with normals
   and one lit strategy. Inspect the marker, cap alignment, shadows and
   material orientation. Record the scene inputs and numeric distances.
   Stop here for review before expanding the public vocabulary.
5. **Second use case.** Rebuild the second ring of
   [seven triangles](../demos/hyperbolicScene.ts) in a test using local
   frames instead of scene-level boosts. Compare all 29 bead positions,
   order and materials against the original before migrating it. Let this
   example determine whether circle or repeated-placement helpers are
   justified. Keep ordinary loops and prefab functions available.

## Original decisions to review before implementation

| Question | Recommendation for the first experiment |
| --- | --- |
| What should authors actually write? | Sketch the triangle both with ordinary functions and with a geometry-scoped builder. Compare against the draft's later class API before exporting names. |
| How should users specify roll? | Require an explicit, based transverse reference for oriented frames. Consider an automatic convention only for genuinely rotationally symmetric, unpatterned objects. |
| What belongs in the first public surface? | Start with shortest segments and frames. Keep rod assembly in the example until a second consumer demonstrates a shared convention. |
| Are arbitrary camera rolls or long arcs needed now? | Defer both. They require decisions beyond the current camera pose and endpoint contracts. |

Review the two sketches against the flat AB example before committing to exported types.
