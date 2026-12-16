// Core struct definitions
// Provides: Ray, Aim, Hit, Frame, LightSample, MaterialProperties

#define Direction vec3

// A geodesic seed: a position + unit direction (a point of the unit tangent bundle). No search
// interval — the far bound is the QUERY's concern, not the ray's: nearest-hit shrinks hit.t;
// occlusion takes a maxDist argument. See docs/trace-loop-contract.md.
// Current wavelengths travel with the seed; throughput and radiance belong to the path.
struct Ray {
    Point origin;
    Direction direction;
    Wavelengths wl;
};

// One connection between two points, before any numerical escape.
// Zero spread marks a singular connection with no distinguished tangent.
struct Aim {
    Direction direction;   // unit tangent at the starting point
    float distance;        // travel along this arc
    float spread2;         // transverse area per unit solid angle
};

struct Frame {
    Point p;
    Direction t;
    Direction b;
    Direction n;
};

struct Hit {
    Wavelengths wl;     // arrival wavelengths, inherited from the intersected ray
    float t;
    Point p;
    Frame frame;        // shading frame; n oriented toward region_from (§4.1)
    Direction ng;       // GEOMETRIC normal of the surface actually hit, oriented like frame.n
                        // (toward region_from). Equal to frame.n wherever the shading normal is
                        // the true surface normal (analytic and marched surfaces, flat meshes);
                        // it differs where shading is interpolated or perturbed (smooth meshes,
                        // later normal/bump maps). Read it for anything that depends on the
                        // surface's real orientation: which side of the surface a spawned ray
                        // starts on (ray_spawn), and an emitter's area → solid-angle conversion,
                        // which must match its sampler (mesh_light_pdf).
    int region_from;    // medium behind the boundary (-1 = ambient) — §4.2 classification
    int region_to;      // medium ahead of the boundary — emission keys on this (§6.2)
    int region_owner;   // whose surface this IS (§4.3) — material_of(region_owner) shades (§4.1)
    vec3 localP;        // Log at the placement origin in rigid local axes, in intrinsic units.
    vec2 uv;            // surface coordinates: the shape's own chart (<type>_uv) when it declares
                        // one, interpolated vertex uvs on meshes, else the planar placeholder
                        // (x, z)·UV_PLANAR_SCALE. Read by scene_material_properties (checker and
                        // expression materials).
    int element;        // sub-element of the OWNING region that produced this hit (owner-
                        // approved contract edit, fable-instance-attributes): the region says
                        // WHOSE surface, element says WHICH PIECE of it. Instanced batch →
                        // placement index; every other backend → 0 today. Future tenants:
                        // per-triangle index (multi-material meshes), Stage B object refs.
                        // Reader: scene_material_properties' attribute rows. Every arm that
                        // fills a Hit fills this too (the fill-the-whole-Hit protocol).
    float eps;          // positional uncertainty of p, world units (owner-approved contract
                        // edit, impl-plan-epsilon-discipline): the arm that made the hit
                        // states how well it knows p — spawn_eps_fp(p) for analytic roots and
                        // triangle tests (fp-scale, coordinate-relative), MARCH_CLEARANCE for
                        // marched commits.
                        // ray_spawn's escape offset is the ONE reader. The dispatcher seeds
                        // the conservative default so a missed arm degrades, never garbage.
};

// Placeholder planar-uv chart scale — the ONE truth for every Hit.uv writer (the SDF
// marcher and the generated analytic arms) until a real per-primitive chart exists.
#define UV_PLANAR_SCALE 0.1

// Light flags (§6.1). LIGHT_DELTA: point/directional — not BSDF-hittable, excluded from BSDF-side MIS.
const uint LIGHT_DELTA = 1u;

// Light-selection query context (fable-light-bvh §3.2 v1.5 — pbrt's LightSampleContext
// transcribed as DESIGN): everything selection may know about the query point. Pinned
// fields; static technique files NEVER construct it directly — the generated
// constructors (light_query_surface/light_query_medium) are the policy site, and the
// MIS pmf replays the STORED query (PathState.prev_query), so sampler and pmf see
// byte-identical context by construction. n = 0 means "no orientation information"
// (medium events): selection falls back to the normal-free importance. Future context
// (spectral, curved frames) extends THIS struct + the constructors — the seams and
// techniques never churn again.
//
// two_sided is the receiver's SUPPORT claim (fable-rough-dielectric §3.3), the same
// sentence the material descriptor's `support` fact states: false = "my BSDF scatters
// nothing arriving from below n", which is what LICENSES the light tree's
// below-horizon cull; true = sphere support (rough glass), so the cull disarms and the
// importance shapes on |n·d| instead. Orthogonal to n = 0: a medium event has neither
// orientation nor sidedness.
struct LightQuery {
    Point p;
    Direction n;
    bool two_sided;
};

struct LightSample {
    Direction wi;         // toward the light, unit
    float distance;       // to the sampled point (MAX_DIST for the environment and directional lights)
    Spectrum radiance;    // before visibility, including spreading for point and spot sources
    float pdf;            // selection × per-light (discrete mass for delta, solid-angle density otherwise)
    uint flags;
    int light_id;
};

// MaterialProperties is GENERATED per scene (§3.4): the union of fields declared by
// the models present (see generate/schema.ts) — emitted as the next block.
