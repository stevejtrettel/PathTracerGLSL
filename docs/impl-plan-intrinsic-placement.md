# Intrinsic placement in E³, H³ and S³

Implemented 2026-12-15 for static groups and for constant and driven leaves. Builds on
[fable-transforms §§1–3, 6.1](fable-transforms.md),
[placement folding](impl-plan-placement-fold.md),
[canonical fields](fable-sdf-contract.md) and the
[ambient contract](../src/components/ambient/README.md).

## What the scene means

Give each object a local origin and right-handed orthonormal axes. An omitted
transform means identity. In these three simply connected space forms an
oriented frame at a point uniquely determines an orientation-preserving
isometry from the standard frame at the pole. This is the object's pose.
The same isometry moves the entire object. Independently transporting each
vertex along its own path would generally deform it.

Keep the existing scene spelling. For example, given a centred mesh in
local chart coordinates,

```ts
const placed = {
    ...mesh,
    transform: {
        position: [0.6, 0, 0],
        rotation: { axis: [0, 1, 0], angle: Math.PI / 4 },
        scale: 0.35,
    },
};
```

The pivot is the mesh's local origin. Raw buffers keep their authored pivot.
The current insertMesh helper instead centres the bounding box, replaces
the original transform and sets a fit scale. Preserve this distinction.
When rotating a fitted mesh preserve its fit scale. An optional rotation
on the helper can lower to the very same transform.

A pose is distinct from the ambient basis used to store a tangent vector,
the shading frame at a hit, and the proposed shared live frame parameter
in §6.1. Keep SceneDescription flat. A pose need not survive compilation
when all observable effects fold into shape parameters.

## Orientation convention

For position vector v follow the authored radial geodesic exp₀(t v), 0 ≤ t ≤ 1.
Apply the authored rotation R in the reference tangent space, then parallel
transport those axes along this path. At p = exp₀(v) the axes in shader
coordinates are the columns of B = P(v) R. P expresses transported pole
axes in the ambient basis at p. Use the same convention as the reference
axes in [cameraBasis](../src/components/camera/basis.ts).

| Space | P(v) in the current basis |
| --- | --- |
| E³ | Identity |
| H³ | Identity, since the boost frame already transports along the radius |
| S³ | Rotation through −length(v) around v, identity for v = 0 |

In S³ retain the authored path even at the antipode. Endpoint coordinates
alone cannot recover its axis. For v = (π/2,0,0) and R = I, local +Y has
components −Z in the left frame. Its ambient four-vector is still +Y.
This is a useful test for both sign and multiplication order.

This convention defines an absolute pose. Parallel transport along an
animated path is a separate operation with history and holonomy. For a
future look-at helper, resolve forward and an up hint in the tangent
space at p, orthonormalize, and convert the resulting basis F back to an
authored rotation R = P(v)ᵀ F. Aiming alone leaves roll unspecified.

## Size and insertion

Measure R as the largest local vertex norm about the pivot. The authored
scale s sets the **intrinsic bounding radius** d = sR. The compiler chooses
a single chart multiplier k for the entire buffer. For z = k x the local
insertion is

| Space | k | Embedded point | Distance at the farthest vertex |
| --- | --- | --- | --- |
| E³ | s | z | d |
| H³ | tanh(d)/R | (z,1) / √(1 − ‖z‖²) | atanh(tanh(d)) = d |
| S³ | tan(d)/R | (z,1) / √(1 + ‖z‖²) | atan(tan(d)) = d for d < π/2 |

For example resizing a fitted H³ mesh of radius 0.6 by two yields radius
1.2. A single multiplier preserves projective triangles and reuses the BLAS.
Only the bounding radius scales linearly in general. Distances to interior
vertices depend on curvature. The pose acts after insertion.

## Implementation order

1. **Static mesh poses.** Resolve the anchor and B once on the CPU in the
   planner using the ambient descriptor's embedPoint and transportFromOrigin.
   Keep the current Euclidean specialization. The
   [chart mesh generator](../src/compiler/generate/features/chartMesh.ts)
   consumes the resolved frame, preserving the existing projection and BLAS. Apply Bᵀ/k to the chart ray and B to local normals before the
   chart normal pullback at the hit. Share this lowering between closest
   and shadow queries. Emit no transport GLSL for static poses.
2. **Primitive poses.** Use the same isometry for the local ray, hit normal,
   UVs, containment and any sampled emitter. Fold only when all consumers
   agree. A plain sphere may lose its rotation, a textured sphere may need
   it. Existing analytic centre rows are local points under a transform.
   Marched-only fields use canonical parameters. The compiler migrates
   legacy standalone centres before analysis and compensates for the old
   left-frame orientation in S³. Scale folds into local dimensions and
   exponential coordinates before embedding. Only the rigid pose remains
   in the ray and tangent maps. See [H³](../src/components/ambient/hyperbolic/placement.glsl)
   and [S³](../src/components/ambient/spherical/placement.glsl).
3. **Composition and live controls.** The [frame algebra](../src/components/ambient/index.ts)
   acts on embedded points and based tangents. Compose by moving the child
   origin and pushing its axes through the parent differential there.
   `flattenGroups(nodes, ambientSpace.type)` lowers constant groups to flat
   leaves. Curved groups are rigid. Driven groups and named shared frames
   remain future authoring work under fable-transforms §§4 and 6.1.
4. **Driven leaves.** The existing two vec4 slots hold the forward basis
   quaternion and anchor. H³ uses the anchor's fourth component for size.
   S³ needs the anchor's sign and all four components, so a live size is
   the positive length of the basis quaternion, normalized before rotation.
   Fixed sizes fold on the host. Mesh size here is k, primitive size is s.
   Static scenes omit the decoder. Invalid initial sizes fail validation.
   The host caps live sizes inside each open domain and warns once. The
   finite H³ mesh limit comes from float32 rounding at the Klein boundary.

## Next design review

[Geometric constructions for still scenes](impl-plan-geometric-constructions.md) applies these frames at scene construction time. Its proposed authoring interface remains open.

## Verification

- Use an asymmetric labelled triad at the pole and off-axis. Test noncommuting
  rotations, an S³ quarter turn, two paths to the antipode, and inverse round
  trips. Compare with independent ambient 4D rotations or Lorentz boosts.
- Move camera, mesh and lights by the same isometry. Check hit distance,
  barycentrics, UVs, normal/view dot products and occlusion. Test brute and
  BVH traversal, including S³ rays entering the chart from outside.
- Hold pose fixed and change scale. Check the three radius laws and the H³
  boundary rejection. Keep triangle and BLAS data unchanged.
- Check generated source for unrelated scenes and compare Euclidean renders.
  Use the gallery’s Back preset to expose roll about the viewing axis.
