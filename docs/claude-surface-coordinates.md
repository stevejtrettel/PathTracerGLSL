# Surface coordinates in E³, H³ and S³

Use the same scene with `ambientSpace.type` set to `euclidean`,
`hyperbolic` or `spherical`. See the [tiled Cornell box](../demos/cornellComparison.ts)
and [material gallery](../demos/materialGallery.ts).

## Choose the coordinates by what should move

| Formula input | Meaning | Good for |
| --- | --- | --- |
| `p` | Three intrinsic coordinates in the object's rigid frame | Stone, grain, stripes through a solid |
| `uv` | The shape's two surface coordinates | Wrapping a picture, tiles on a wall |
| `worldP` | Three intrinsic coordinates at the scene origin | A continuous pattern across separately placed objects |

```ts
const paint = {
    model: 'lambert',
    albedo: { kind: 'glsl', source: 'mix(vec3(0.05), vec3(0.8), step(0.0, sin(30.0 * p.y)))' },
};
```

Set the object's `transform.position` to place the origin of the stripes.
Set its rotation to turn the stripes. A shape parameter such as
`parameters.center` offsets the geometry **within** this frame. It does
not move the frame origin. Use a zero center and place the object by its
transform if you want the frame centered on it.

The coordinates have distance units. Doubling the size of the object leaves
the spacing of the stripes fixed. To fit a fixed number of stripes to a
sphere centered on its frame, divide `p.y` by the current intrinsic radius.
For one wrap around the sphere use `uv.x`.

This changes the meaning of **surface** `p` from embedded world xyz.
In E³ use `worldP` to preserve a world-aligned formula. In H³ and S³ use
`sinh(r) * worldP / r` and `sin(r) * worldP / r`, respectively, to recover
the spatial embedding when `r = length(worldP)` is nonzero. Both give zero
at the origin. Medium and custom distance field inputs keep their own meanings.

## Mathematical contract

For the rigid frame with origin c and orthonormal axes B, the local vector is
Bᵀ log_c(hit). Equivalently, move the hit back through the rigid isometry
and take the logarithm at the ambient origin. The world vector uses the
identity frame. Their lengths measure shortest geodesic distance from
their respective origins. Differences of two log vectors generally do
not measure the distance between their endpoints.

The radial inverse is the identity in E³, asinh of spatial radius in H³,
and atan2 of spatial radius and signed fourth component in S³. The latter
distinguishes hemispheres. The exact antipode has no unique shortest
direction. The implementation chooses (π,0,0) there. No chart is continuous
through that point. Procedural patterns can stretch away from the origin.

[Illustration shaders](../src/components/shading/README.md) keep the full
ambient point in `hit.p`. Use `hit.localP`, `hit.uv` and `ambient_log(hit.p)`
for the three inputs above. A material's fields, hit emission and albedo
guide share the same conventions. Insertion charts only mediate mesh
intersection. The local vector is computed from the actual hit in the
rigid frame, so it has intrinsic length even on a rescaled Klein or
gnomonic mesh.

## Surface charts

| Shape | Coordinates and cuts |
| --- | --- |
| Sphere, shell | Longitude from +X toward +Z, divided by 2π and shifted by ½. Colatitude from +Y divided by π. Both shell surfaces share angles. |
| Disk | Radius fraction followed by angle in the plane basis, in turns shifted by ½. |
| Torus | Ring and tube angles in turns shifted by ½. |
| Plane, halfspace | Logarithm in the sheet at the foot from the local origin. Axes come from `build_basis(normal)`. |
| Slab | Plane chart on each sheet. |
| Box | Plane chart at each face center. X faces use (∓Z,Y), Y faces (X,∓Z), Z faces (±X,Y). Largest signed face level wins, ties prefer X then Y. |
| Rounded box | Same face selection as the underlying box. Continues the transverse projection over the fillet with seams where the winning face changes. |
| Tube | Azimuth in turns and signed distance along the axis to the perpendicular foot. The complete S³ axis wraps at ±π. |
| Cylinder | Tube coordinates on the wall, plane coordinates on the caps. |
| Capsule | Tube coordinates continued over each cap by meridian arclength. |
| Cone | Azimuth in turns and radial distance from apex. |
| Wedge | Faces unfolded along Z. Signed distance in the transverse log plane and the Z component. |
| Prism | A chart at each wall foot and plane charts on caps. |
| Pyramid | Each triangular side unfolded in the tangent plane at the apex, plus a base plane chart. |
| Mesh | Vertex UVs interpolated with the barycentric coordinates of the intersection in the source triangle. Missing UVs give (0,0) with a compiler warning for a reader. |

Angles use a deterministic zero at the exact pole or center before the
half-turn shift. Face charts repeat coordinates across faces. They are
useful for procedural patterns and do not constitute a unique texture atlas.
Normals in the table are geometric, independent of which side the camera sees.

## Compiler and verification

- [Planning](../src/compiler/plan/Planner.ts) uses the GLSL lexer for formula
  variables and shader reachability for direct hit readers. A comment or an
  identifier containing the letters uv cannot request a chart. A position
  in a shared frame reuses the world point. Only chart consumers require
  chart evaluation. A table leaf specializes per shape type.
- A local reader keeps the required rigid frame through folding. Direct
  illustration readers can retain a frame independently of other renderers.
  A shared table excludes records that cannot encode a required frame.
  Material-driven instances select the frame tier automatically. A custom
  illustration reading coordinates on an otherwise folded primitive batch
  requires `placementRecord: 'frame'`. A folded center and radius cannot
  recover instance orientation.
- Light sampling uses world geometry even when an intersection retains its
  frame. The existing constant-emission requirement still applies.
- [Compiler tests](../tests/compiler/textureCoordinates.test.ts) check frame
  reuse, table ordering, secondary readers, mesh bindings and the lamp roster.
  With the dev server running, run `node tools/witness-coordinates.mjs` for
  [linear pixel checks](../tools/witness-coordinates.mjs) in all three
  spaces. These sample known points. They do not exhaust every seam,
  high-curvature extreme or texture frequency.
