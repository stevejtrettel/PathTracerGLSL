# Trace-Loop Contract

**Status:** Design authority for the top-level path-tracing loop and its types. Owner-decided
(July 2026), consolidated from the original `docs/archive/START/contracts/optics/*` +
`pillars/objects.md` design and refined in discussion. **This supersedes Fable's `GeodesicState`
stepper (`fable-compiler-contracts.md` §5) — see "Supersedes" below.**

> **Where the loop lives:** the loop is GENERATED — its source of truth is the walk generator
> in `src/components/transport/integrators/pt/pt.ts`, which composes the static technique
> files under `src/components/transport/techniques/`. This contract
> still governs the loop's types and semantics; read it before touching the emitters. To READ
> a concrete loop, dump the shader for a (scene, strategy) pair — each emitted program contains
> exactly its own estimator.

---

## Wavelength carriage

`Ray` is a seed for light propagation and carries the current wavelength coordinates. `Hit` records the arriving carrier. The original camera wavelengths and sampling
PDFs remain with the estimator; throughput and accumulated radiance remain on `PathState`.
Search bounds still belong to queries. Transport ray construction must supply or inherit the
carrier; wavelength-changing propagation or scattering must be able to produce a new one.
See [spectral design §3.4](claude-spectral-design.md#34-wavelengths-belong-on-the-ray-d3--decided).
RGB uses an initialized placeholder. H³ and S³ currently support RGB only.

## The loop — five abstractions

```
Ray  →  scene_intersect  →  Hit  →  interaction (sample/eval/emission)  →  make_ray  →  repeat
```

1. **`Ray`** — a *geodesic seed*: a position, a unit direction and current wavelengths (no search interval; see below).
2. **`scene_intersect(Ray) → Hit`** — advance to the next intersection. One contract; it subsumes
   SDF marching, analytic intersection, triangle meshes with BVHs and instanced batches, taking
   the nearest hit; the backends coordinate through the running nearest distance `hit.t`.
3. **`Hit`** — the landing record: where you arrived, the shading frame, the **geometric
   normal** (`ng` — the true normal of the surface hit, oriented like the shading normal;
   equal to it except where shading is interpolated or perturbed: smooth meshes now, normal
   and bump maps later. Anything that depends on the surface's real orientation reads it:
   `ray_spawn` offsets along it, so a spawned ray starts on the side of the true surface it
   travels into, and a mesh emitter's area → solid-angle conversion uses it), the regions
   flanking the boundary, the owner's sub-element index (`element` — which PIECE of the owning
   region's surface; owner-approved July 2026, fable-instance-attributes: placement index for
   instanced batches, 0 elsewhere; future per-triangle/Stage-B refs ride the same channel),
   and the point's **positional uncertainty** (`eps` — owner-approved Aug 2026,
   impl-plan-epsilon-discipline: the arm that made the hit states how well it knows `p` —
   fp-scale for analytic roots via `spawn_eps_fp`, `MARCH_CLEARANCE` for marched commits,
   fp-scale for triangle hits too. `ray_spawn`'s escape offset is the one reader; the
   dispatcher seeds the conservative default so a missed fill degrades instead of reading
   garbage).
4. **Interaction** — the scattering event (surface BSDF and medium phase unified): `sample` returns
   the next direction + weight; `eval`/`emission` for NEE/MIS.
5. **`make_ray`** — spawn the continuation ray from the hit; iterate.

## `Ray` — the universal, geometry-independent abstraction

```glsl
struct Ray { Point origin; Direction direction; Wavelengths wl; }; // no search interval
```
- A `Ray` **encodes a geodesic by its initial conditions** — `(origin, direction)`, a point of the
  unit tangent bundle. It flows via `ambient_geodesic(origin, direction, t)`; only the *space*
  changes (Euclidean → line, H³ → hyperbolic geodesic, Schwarzschild → light path). Same `Ray`.
- `scene_intersect` seeds `Hit.wl` from `Ray.wl`; geometry helpers preserve it.
  `ray_spawn` inherits `Hit.wl`; local-frame rays preserve wavelengths without spatial scaling.
- `direction` is a **unit** tangent — unit *in the metric*.
- **No `tmin`/`tmax` on the Ray.** Search bounds are the *query's* concern, not the ray's identity.
  We tried the interval on the Ray and it conflated three roles (ray identity / query far-bound /
  running-nearest) — the by-value-vs-`inout` confusion was the symptom. The bounds' real homes:
  - **near bound** (`tmin`): analytic primitives and triangle meshes search strictly ahead
    (`t > 0`) — self-intersection is handled entirely by the origin offset along `ng`; the
    marched tier keeps its own named clearance (`MARCH_CLEARANCE`), derived where it is defined.
  - **running nearest** (the old `tmax` shrinking): lives on **`hit.t`**. For a nearest-hit search
    "the bound" and "the nearest distance found" are the *same quantity*, so `hit.t` holds both —
    initialized to `MAX_DIST`, shrunk by each backend. (A Hit's fields other than `t` are valid only
    when `scene_intersect` returns true.)
  - **occlusion far-bound**: an explicit `maxDist` **argument** to `scene_intersect_any` (the light
    distance) — an input, not ray state.
- **Self-intersection escape is an origin offset**, done via the geodesic (`ray_spawn`):
  `origin = ambient_geodesic(hit.p, side·ng, hit.eps)` with `side = +1` if `ambient_dot(wi, ng, p) ≥ 0`, else `−1`
  — the offset is the hit's OWN positional uncertainty (provenance-filled, impl-plan-epsilon-
  discipline), along the GEOMETRIC normal, toward the side of the true surface `wi` travels
  into (reflection and transmission alike). Robust at grazing angles (offset along the normal)
  and curved-space-correct (the exp-map step). The true geometric point lives on `Hit.p`.
  The new ray starts at the escaped point. Its direction is transported there from `Hit.p`.

```glsl
Ray make_ray(Point origin, Direction dir, Wavelengths wl); // explicit carrier, no interval
```

## The Riemannian metric and the arriving direction

Both arguments to `ambient_dot(a, b, p)` must be tangents **at p**. At a surface,
`ray_tangent_at(ray, hit.p)` is the incoming tangent used to orient the normal.
Its negative is the direction toward the observer or preceding scattering vertex.
The [ambient geometry](../src/components/ambient/README.md) expresses directions in
orthonormal coordinates in E³, H³ and S³. The inner product
therefore reduces to a dot product in each space. The arriving direction comes from
`ambient_ray_tangent`. E³ and H³ use parallel transport between endpoints.
In the left-invariant frame on S³ the initial coefficients remain constant
on the ray, even at an antipode. See [spherical rays](../src/components/ambient/README.md#spherical-coordinates-and-rays).

The same rule applies at volume events and null interfaces. For a geodesic
flight, `MediumSample.exit_dir` is `ray_tangent_at(ray, ms.exit_p)`. The
phase function sees its negative as the direction toward the previous
vertex. At a null interface, evaluate the arriving tangent at the hit
before `ray_spawn` moves it to the escaped origin. A variable-index
integrator supplies the actual tangent of its bent path. See the
[transport audit](claude-geometry-light-audit.md#where-the-geometry-lives).

**The rule (mechanical, so the compiler-less discipline is checkable by eye):**
- world-space direction · direction, or the world↔frame projection (`to_local`/`from_local`) → **`ambient_dot`**
- dots between vectors **already in local-frame components** → raw **`dot`** — the frame is
  metric-orthonormal by construction, so the metric is the identity there. *The metric is paid
  exactly once, at the world↔frame crossing.*

Lambert works in world space, so every dot it takes is `ambient_dot`. The GGX-family materials
evaluate in a local frame: `microfacet_to_local` (glsl/core/microfacet.glsl) projects each world
direction with `ambient_dot`, and dots between the resulting local vectors are raw `dot`.

## Updated signatures (vs the current slice)

```glsl
bool     scene_intersect     (Ray ray, out Hit hit);                   // hit.t = MAX_DIST in; running nearest out. Ray READ-ONLY.
bool     <backend>_intersect (Ray ray, inout Hit hit);                 // accumulate nearest into hit (bound = hit.t); never mutate ray
bool     scene_intersect_any (Ray ray, float maxDist);                 // occlusion bound is an argument
GeodesicSegment ambient_shadow_segment(Hit hit, Direction wi, float travel);
GeodesicSegment ambient_medium_segment(Ray ray, float travel);
Spectrum shadow_transmittance(GeodesicSegment segment, int crossings_left);
Point    ambient_geodesic    (Point origin, Direction dir, float t);   // UNCHANGED — the geodesic mechanism
float    ambient_dot         (Direction a, Direction b, Point p);      // UNCHANGED — now actually called
Direction ambient_direction_to(Point from, Point to);                 // unit start direction of the geodesic from → to (aims shadow rays)
float    ambient_distance    (Point from, Point to);                  // shortest intrinsic distance
Direction ambient_parallel_transport(Direction v, Point from, Point to);
Direction ambient_ray_tangent(Direction d, Point origin, Point p);
Direction ray_tangent_at(Ray ray, Point p);                          // p lies on the ray
```
The **running nearest lives on `hit.t`** (not on the Ray, and not `inout Ray`): each backend reads
`hit.t` as its far bound and, on a closer hit, fills the whole Hit and shrinks `hit.t`. The Ray is
never mutated by intersection — it is a pure seed.

## Supersedes

- **Fable §5 `GeodesicState` + `geodesic_step` stepper — deleted.** The geodesic abstraction is
  `ambient_geodesic(origin, dir, t) → Point`; that signature holds in *every* space, including a
  black hole (which integrates the ODE internally — an implementation/perf detail of the ambient
  module, never a type in the loop). There is no stepper state in the trace loop.

## Finite light paths

An [`Aim`](../src/components/ambient/README.md#aiming-between-two-points)
describes one connection between the original query and a target.
Its direction lives at the query. Its length and area per steradian
belong to that connection. A light can use those facts to build a
`LightSample`. A `GeodesicSegment` then represents the actual visibility
ray after any surface escape. Neither the sample nor the path state
stores the `Aim`.

The light picks an initial direction and a travel length. They determine
one oriented geodesic segment. This replaces the endpoint-only shadow
query in Fable §6.3. The scene, estimator and medium all use the same
visibility interface.

Point and spot sources return one `LightSample` per draw. The sampler uses
the available [aims](../src/components/ambient/README.md#aiming-between-two-points)
and puts the selected connection's conditional mass in `pdf`. The dispatcher
multiplies this by the lamp selection probability. The surface and volume
estimators divide by the resulting mass and use MIS weight one. Only the
first arrival in each direction participates.

```glsl
GeodesicSegment segment = ambient_shadow_segment(hit, ls.wi, ls.distance);
Spectrum vis = shadow_transmittance(segment, shadow_crossings_left(s));
```

The [space](../src/components/ambient/README.md#finite-geodesic-segments)
supplies the segment after escaping the surface. The ray starts at the
escaped origin. Visibility stops at `segment.distance - SHADOW_BACKOFF`.
Absorption runs the full `segment.distance` to the lamp, even when the
segment is shorter than the backoff. A nearer null boundary ends the
current medium's contribution at `hit.t`.
The BSDF, cosine and PDFs use the original sampled direction. A parallel
shift can miss the target or intersect the lamp before the cutoff at
grazing incidence. The witnesses are `shadow-aim-march` and
`shadow-aim-far`. In S³, using the shortest distance to the target can
also lose a blocker beyond π. See `s3-disk-blocked`.

An unbounded medium or a bounded medium without null interfaces needs
one occlusion test and at most one attenuation evaluation. A null crossing
requires `ambient_resume_segment(segment, hit)`. It must account for the
escape offset. Decrementing the previous length by `hit.t` alone allows
offsets to accumulate across boundaries. E³ and H³ keep the original
light point and re-aim at every crossing. In S³ the space also uses
the remaining oriented travel to choose the arc after each crossing.
A long arc can become short during the walk. See `shadow-aim-fog` and
the [three-space checks](../tests/witnesses/README.md#media-and-soft-beams).

The path and all its shadow connections share the measurement's
`maxNullCrossings` budget. The caller passes the number of crossings
still available on that path. A shadow connection that needs another
crossing contributes zero, just as a path tracked through the same
boundaries would terminate. The compiler drops this argument in scenes
without null interfaces.

## Homogeneous interior media

A null interface (`model: 'none'`) changes regions without consuming a
bounce. The continuation uses the arriving tangent at the interface.
Inside a region, free flights, attenuation and integrated emission all
use lengths along the ray. At a scatter, evaluate the phase function in
the local tangent frame. Start a direct connection with
`ambient_medium_segment` at that event, without a surface escape.

E³, H³ and S³ support uniform absorption, scattering and volume emission
in bounded regions. A medium that both emits and scatters uses delta
tracking for the full scattering measurement. The existing restriction
against MIS with tracking applies in all spaces.

## Absorbing glass

A solid dielectric may carry a spatially uniform `medium.sigma_a` in
E³, H³ or S³. Classify the camera origin with `scene_region_at`. Weight
each flight in the current medium by `exp(-sigma_a * hit.t)` per channel.
Reflection keeps that medium. Transmission takes `hit.region_to`. The
interface still supplies Fresnel probabilities and radiance scaling.
The same absorption law applies on an unobstructed direct connection
inside the glass. A connection that crosses a dielectric is blocked
under the opaque-dielectric shadow policy. A sampled path can still
reach the light by refraction.

The [WebGL tests](../tests/witnesses/README.md#absorption-in-three-geometries)
cover a camera inside the glass, a complete diameter and an S³ connection
that travels farther than π.

## Deferred (not this contract)

H³ and S³ support point, spot, disk, soft beam and sphere lighting with NEE and MIS.
Repeated laps through transparent media in S³, curved-space acceleration,
ambient media in curved spaces, spatially varying media, gradient indices,
equiangular sampling in curved spaces and Fable's cosine-placement question remain open. The
hyperboloid chart fits in a `vec3` because its time coordinate follows from
the spatial coordinates.
