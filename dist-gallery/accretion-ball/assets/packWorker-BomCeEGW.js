(function(){"use strict";function Le(e,n){const[t,r,a,u]=e,d=2*(r*n[2]-a*n[1]),g=2*(a*n[0]-t*n[2]),c=2*(t*n[1]-r*n[0]);return[n[0]+u*d+r*c-a*g,n[1]+u*g+a*d-t*c,n[2]+u*c+t*g-r*d]}function Pe(e,n){return Le(e.rotation,n)}var Be=`// Sphere — one primitive, both backends' math (included wholesale when present, §2.12).
// The struct is the shape's record (house convention — MaterialProperties/MediumProperties
// pattern); call sites construct it from compile-time literals (constant placement) or
// s-scaled expressions (driven rigid frame, fable-transforms §6.1).
// Provides (struct GENERATED from descriptor rows — A1): sphere_sdf() (signed distance — also the analytic backend's
// containment query), sphere_intersect() (closed-form intersection), sphere_normal().

float sphere_sdf(vec3 p, Sphere sp) {
    return length(p - sp.center) - sp.radius;
}

// The roots of |oc + t·d|² = r² (d unit) in the robust form of Haines, Günther & Akenine-Möller,
// "Precision Improvements for Ray/Sphere Intersection" (Ray Tracing Gems, ch. 7, 2019): the
// discriminant from the perpendicular offset, r² − |oc − b·d|², instead of b² − c, and the
// near root as c/q instead of −b − √disc. b² − c subtracts two numbers of size |oc|², so for a
// sphere small against its distance it keeps few bits of r²: in f32 emulation at r/|oc| = 1e-3
// (an instance-cloud sphere seen from across the cloud) 1.6% of rays aimed near the sphere got
// the wrong hit/miss answer and hit points moved by up to 27% of r; at 2.5e-4, 36% (Sep 25
// 2026 audit). The perpendicular form loses only relative precision in |oc − b·d| ≈ r.
// q takes the sign that avoids cancellation; q = 0 only for a tangent ray through the origin.

// Nearest intersection strictly ahead of the ray (t > 0). direction is unit → a = 1.
// The FAR bound is the caller's job (t < hit.t for nearest-hit, t < maxDist for occlusion).
// The floor is 0, not an epsilon: self-intersection escape is OWNED by ray_spawn's
// provenance offset (hit.eps — impl-plan-epsilon-discipline), under which a spawned
// origin's re-root is strictly behind the ray, so a floor here would only delete real
// shallow hits (the measured slab-albedo J2 leak).
bool sphere_intersect(Ray ray, Sphere sp, out float t) {
    vec3 oc = ray.origin - sp.center;
    float b = dot(oc, ray.direction);
    vec3 perp = oc - b * ray.direction;
    float disc = sp.radius * sp.radius - dot(perp, perp);
    if (disc < 0.0) return false;
    float c = dot(oc, oc) - sp.radius * sp.radius;
    float q = (b >= 0.0) ? -b - sqrt(disc) : -b + sqrt(disc);
    if (q == 0.0) return false;
    float ta = q, tb = c / q;
    // Root selection by the INSIDE test (c < 0), never by a t-threshold: an outside origin
    // near the surface must NOT fall through to the far root — that skips the entry
    // interface and fakes an exit from a region the ray never entered (review finding).
    // The sign of c is trustworthy for spawned origins: the fp-relative offset (≥256 ulps
    // of |p|) exceeds the discriminant's rounding noise (a few ulps) by ~2 orders — the
    // margin the six-agent audit derived; shrink FP_UNCERTAINTY_REL and re-derive.
    t = (c < 0.0) ? max(ta, tb) : min(ta, tb);
    return (t > 0.0);
}

// Outward surface normal at p (a point on/near the surface).
vec3 sphere_normal(vec3 p, Sphere sp) {
    return normalize(p - sp.center);
}

// The INTERVAL form (impl-plan-sdf-as-shape T2) — entry and exit, not the nearest
// root: this is what a shape declaring \`marchBound\` hands its marched intersect, and
// what a shape bounded BY a sphere gets. Entry is clamped to 0 (an origin inside the
// sphere enters at once); false = the ray misses entirely. Deliberately a sibling of
// sphere_intersect rather than a rewrite of it — the closed-form arm's root-selection
// discipline must not move.
bool sphere_interval(Ray ray, Sphere sp, out float t0, out float t1) {
    vec3 oc = ray.origin - sp.center;
    float b = dot(oc, ray.direction);
    vec3 perp = oc - b * ray.direction;
    float disc = sp.radius * sp.radius - dot(perp, perp);   // robust form: see sphere_intersect
    if (disc < 0.0) return false;
    float c = dot(oc, oc) - sp.radius * sp.radius;
    float q = (b >= 0.0) ? -b - sqrt(disc) : -b + sqrt(disc);
    if (q == 0.0) return false;
    float ta = q, tb = c / q;
    t1 = max(ta, tb);
    if (t1 <= 0.0) return false;   // the whole sphere is behind the ray (sliver intervals
                                   // are the marcher's own t_stop guard's job)
    t0 = max(min(ta, tb), 0.0);
    return true;
}

// Marching (\`sphere_sdf_intersect\`) and the gradient normal (\`sphere_sdf_normal\`)
// are GENERATED from sphere_sdf when a program marches this shape — fable-sdf-contract
// §4 (emitSdfIntersect/emitSdfNormal in geometry/index.ts carry the rules).

// Surface parameterization — the (θ,φ) equirectangular chart from the outward direction.
// u = longitude ∈ [0,1), v = latitude (v=0 at the +y pole). AXIS-ALIGNED (fable-imagery P1
// §7.2 v1): the analytic fold dissolves a sphere's rotation (a sphere IS rotation-invariant),
// so this chart has no authored orientation to inherit — a chart-frame carry is the deferred fix.
vec2 sphere_uv(vec3 p, Sphere sp) {
    vec3 d = normalize(p - sp.center);
    float u = atan(d.z, d.x) / TWO_PI + 0.5;
    float v = acos(clamp(d.y, -1.0, 1.0)) / PI;
    return vec2(u, v);
}
`;const Fe={type:"sphere",params:[{name:"center",kind:"point",shape:"vec3",required:!1,default:[0,0,0]},{name:"radius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}}],glsl:Be,provides:{sdf:!0,analytic:!0},marchBound:"self",similarityClosed:!0,uvChart:!0,bounds(e){const n=e.center??[0,0,0],t=e.radius;return{min:[n[0]-t,n[1]-t,n[2]-t],max:[n[0]+t,n[1]+t,n[2]+t]}}};var Ge=`// Plane — one primitive, both backends' math (included wholesale when present, §2.12).
// Convention: the surface dot(p, normal) + offset = 0, normal unit (canonicalPlane
// normalizes at plan time — the SDF expression is a true distance bound only then).
// Provides (struct GENERATED from descriptor rows — A1): plane_sdf() (signed distance / containment), plane_intersect(),
// plane_normal().

float plane_sdf(vec3 p, Plane pl) {
    return dot(p, pl.normal) + pl.offset;
}

// Intersection with the plane dot(p, normal) + offset = 0 (matches the SDF convention).
// Floor 0, not an epsilon: a ray_spawn'd origin sits hit.eps off the plane, so its
// re-root is strictly negative (impl-plan-epsilon-discipline — escape is the offset's job).
bool plane_intersect(Ray ray, Plane pl, out float t) {
    float denom = dot(ray.direction, pl.normal);
    if (abs(denom) < 1e-8) return false;   // ray parallel to the plane
    t = -(dot(ray.origin, pl.normal) + pl.offset) / denom;
    return (t > 0.0);
}

// Outward surface normal — a plane's normal IS its parameter (trivial body, uniform signature).
vec3 plane_normal(vec3 p, Plane pl) {
    return pl.normal;
}

// Marching (\`plane_sdf_intersect\`) and the gradient normal (\`plane_sdf_normal\`) are
// GENERATED from plane_sdf when a program marches this shape — fable-sdf-contract §4.
// The plane is the UNBOUNDED shape (impl-plan-sdf-as-shape §2.3): it declares no
// bound, so it is always visited and the caller passes the open interval
// [near, running nearest] — the generated loop is unchanged by that, it simply
// never leaves early.
`;function Ve(e,n=0){const t=1/Math.hypot(e[0],e[1],e[2]);return{normal:[e[0]*t,e[1]*t,e[2]*t],offset:n*t}}const We={type:"plane",params:[{name:"normal",kind:"direction",shape:"vec3",required:!0,constraint:{kind:"min-length",value:1e-8}},{name:"offset",kind:"length",shape:"number",required:!1,default:0}],glsl:Ge,provides:{sdf:!0,analytic:!0},marchBound:"unbounded",similarityClosed:!0,canonicalize:e=>({...e,...Ve(e.normal,e.offset)}),fold:(e,n)=>{const t=Pe(n,e.normal),r=n.translation;return{...e,normal:t,offset:n.scale*e.offset-(r[0]*t[0]+r[1]*t[1]+r[2]*t[2])}}};var Ue=`// Box (axis-aligned canonical form — rotation comes from placement: the rigid-residual
// arm for constant rotations, the frame tier for instanced placements). Both backends'
// math in one wholesale file (§2.12); placement-fold stage 4 added the analytic pair.
// Provides (struct GENERATED from descriptor rows — A1): box_sdf() (also the analytic
// backend's containment query), box_intersect(), box_normal().

float box_sdf(vec3 p, Box b) {
    vec3 d = abs(p - b.center) - b.halfSize;
    return length(max(d, 0.0)) + min(max(d.x, max(d.y, d.z)), 0.0);
}

// Nearest intersection strictly ahead of the ray (t > 0) — the slab method. direction is
// unit; a zero component gives ±inf slab times that min/max resolve (the bvh_aabb_hit
// convention). The FAR bound is the caller's job (t < hit.t / t < maxDist).
// Root selection by the INSIDE test (tn < 0 ⇔ origin inside the box), never by a
// t-threshold: an outside origin near a face must NOT fall through to the exit face —
// that skips the entry interface and fakes an exit from a region the ray never entered
// (the sphere_intersect review finding, transcribed). The floor is 0, not an epsilon:
// self-intersection escape is OWNED by ray_spawn's provenance offset (hit.eps —
// impl-plan-epsilon-discipline); a floor here deleted real shallow hits (the measured
// slab-albedo J2 leak — this box IS that witness's geometry).
bool box_intersect(Ray ray, Box b, out float t) {
    vec3 inv = 1.0 / ray.direction;
    vec3 t0 = (b.center - b.halfSize - ray.origin) * inv;
    vec3 t1 = (b.center + b.halfSize - ray.origin) * inv;
    vec3 tsm = min(t0, t1), tbg = max(t0, t1);
    float tn = max(max(tsm.x, tsm.y), tsm.z);
    float tf = min(min(tbg.x, tbg.y), tbg.z);
    if (tf < tn) return false;
    t = (tn < 0.0) ? tf : tn;
    return t > 0.0;
}

// Outward surface normal at p (a point on/near the surface): the dominant axis of the
// unit-cube map — exact on faces, the nearer face at edges/corners.
vec3 box_normal(vec3 p, Box b) {
    vec3 q = (p - b.center) / b.halfSize;
    vec3 a = abs(q);
    if (a.x >= a.y && a.x >= a.z) return vec3(sign(q.x), 0.0, 0.0);
    if (a.y >= a.z) return vec3(0.0, sign(q.y), 0.0);
    return vec3(0.0, 0.0, sign(q.z));
}

// The INTERVAL form (impl-plan-sdf-as-shape T2) — entry/exit of the slab intersection,
// the shape a marched arm consumes. Entry clamped to 0; sibling of box_intersect, which
// stays untouched.
bool box_interval(Ray ray, Box b, out float t0, out float t1) {
    vec3 inv = 1.0 / ray.direction;
    vec3 ta = (b.center - b.halfSize - ray.origin) * inv;
    vec3 tb = (b.center + b.halfSize - ray.origin) * inv;
    vec3 tsm = min(ta, tb), tbg = max(ta, tb);
    float tn = max(max(tsm.x, tsm.y), tsm.z);
    float tf = min(min(tbg.x, tbg.y), tbg.z);
    if (tf < tn || tf <= 0.0) return false;   // behind the ray — see sphere_interval
    t0 = max(tn, 0.0);
    t1 = tf;
    return true;
}

// Marching (\`box_sdf_intersect\`) and the gradient normal (\`box_sdf_normal\`) are
// GENERATED from box_sdf when a program marches this shape — fable-sdf-contract §4.
`;const $e={type:"box",params:[{name:"center",kind:"point",shape:"vec3",required:!1,default:[0,0,0]},{name:"halfSize",kind:"length",shape:"vec3",required:!0,constraint:{kind:"positive"}}],glsl:Ue,provides:{sdf:!0,analytic:!0},marchBound:"self",similarityClosed:!1,bounds(e){const n=e.center??[0,0,0],t=e.halfSize;return{min:[n[0]-t[0],n[1]-t[1],n[2]-t[2]],max:[n[0]+t[0],n[1]+t[1],n[2]+t[2]]}}};var Ke=`// Quad (parallelogram, analytic backend only) — corner + u·edge1 + v·edge2, u,v ∈ [0,1].
// Zero-thickness: it never claims containment in scene_region_at, so it is naturally
// ONE-SIDED under the region_to emission convention (impl-plan-area-lights pinned
// deviation). The \`normal\` FIELD is the precompiled unit cross(edge1, edge2) — the
// emitting side, the SAME compile-time literal the quad light's sampler bakes (hit side
// and sample side agree bit-exactly by construction; never recompute it per-fragment).
// Provides (struct GENERATED from descriptor rows — A1): quad_intersect(), quad_normal().

bool quad_intersect(Ray ray, Quad q, out float t) {
    float denom = dot(ray.direction, q.normal);
    if (abs(denom) < 1e-8) return false;                   // parallel to the quad's plane
    t = dot(q.corner - ray.origin, q.normal) / denom;
    if (t <= 0.0) return false;   // floor 0: escape is ray_spawn's offset (impl-plan-epsilon-discipline)
    vec3 local = ray.origin + ray.direction * t - q.corner;  // Euclidean backend
    // Inside test via the plane's 2x2 Gram system (edges need not be orthogonal).
    float e11 = dot(q.edge1, q.edge1), e22 = dot(q.edge2, q.edge2), e12 = dot(q.edge1, q.edge2);
    float d1 = dot(local, q.edge1), d2 = dot(local, q.edge2);
    float det = e11 * e22 - e12 * e12;                     // > 0 (Validator rejects degenerate)
    float u = (d1 * e22 - d2 * e12) / det;
    float v = (d2 * e11 - d1 * e12) / det;
    return (u >= 0.0 && u <= 1.0 && v >= 0.0 && v <= 1.0);
}

// The emitting-side normal — stored, never recomputed (see the struct comment).
vec3 quad_normal(vec3 p, Quad q) {
    return q.normal;
}

// Surface parameterization — the natural [0,1]² along the quad's own edges (edge1 = u,
// edge2 = v). Placement-correct for FREE: the similarity fold carries the quad's orientation
// in its edge vectors, so no chart frame is needed. Same 2×2 Gram solve as quad_intersect
// (edges need not be orthogonal).
vec2 quad_uv(vec3 p, Quad q) {
    vec3 local = p - q.corner;
    float e11 = dot(q.edge1, q.edge1), e22 = dot(q.edge2, q.edge2), e12 = dot(q.edge1, q.edge2);
    float d1 = dot(local, q.edge1), d2 = dot(local, q.edge2);
    float det = e11 * e22 - e12 * e12;
    float u = (d1 * e22 - d2 * e12) / det;
    float v = (d2 * e11 - d1 * e12) / det;
    return vec2(u, v);
}
`;function Ee(e,n){return[e[1]*n[2]-e[2]*n[1],e[2]*n[0]-e[0]*n[2],e[0]*n[1]-e[1]*n[0]]}function Ye(e,n){const[t,r,a]=Ee(e,n),u=Math.hypot(t,r,a);return[t/u,r/u,a/u]}const Qe={type:"quad",params:[{name:"corner",kind:"point",shape:"vec3",required:!0},{name:"edge1",kind:"vector",shape:"vec3",required:!0},{name:"edge2",kind:"vector",shape:"vec3",required:!0}],glsl:Ke,provides:{sdf:!1,analytic:!0},similarityClosed:!0,uvChart:!0,thin:!0,derivedFields:[{name:"normal",kind:"direction",shape:"vec3"}],derivedCtorFields:e=>[Ye(e.edge1,e.edge2)],validateValues(e){const n=Ee(e.edge1,e.edge2);return Math.hypot(n[0],n[1],n[2])<1e-8?["edges are parallel or near-parallel — area |edge1 × edge2| must be >= 1e-8"]:[]},bounds(e){const n=e.corner,t=e.edge1,r=e.edge2,a=[n,[n[0]+t[0],n[1]+t[1],n[2]+t[2]],[n[0]+r[0],n[1]+r[1],n[2]+r[2]],[n[0]+t[0]+r[0],n[1]+t[1]+r[1],n[2]+t[2]+r[2]]],u=[1/0,1/0,1/0],d=[-1/0,-1/0,-1/0];for(const g of a)for(let c=0;c<3;c++)g[c]<u[c]&&(u[c]=g[c]),g[c]>d[c]&&(d[c]=g[c]);return{min:u,max:d}}};var je=`// Cylinder (finite, capped, canonical Y-axis — orientation is PLACEMENT, not shape:
// a tilted cylinder is transform.rotation through the rigid-residual/frame arms,
// exactly like box). Both backends' math in one wholesale file (§2.12);
// placement-fold stage 4 added the analytic pair.
// Provides (struct GENERATED from descriptor rows — A1): cylinder_sdf() (also the
// analytic backend's containment query), cylinder_intersect(), cylinder_normal().

// Exact signed distance to the capped cylinder (not a bound): correct sign, never
// overestimates, exact near the surface — full quality for marching, containment,
// and gradient normals alike.
float cylinder_sdf(vec3 p, Cylinder c) {
    vec3 q = p - c.center;
    vec2 d = vec2(length(q.xz) - c.radius, abs(q.y) - c.halfHeight);
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

// Nearest intersection strictly ahead of the ray (t > 0): the capped cylinder as the
// INTERVAL intersection of the axis slab and the infinite tube — caps and side fall
// out of one [tn, tf] pair, no per-face candidate juggling. Root selection by the
// INSIDE test (tn < 0 ⇔ origin inside), the sphere_intersect discipline.
bool cylinder_intersect(Ray ray, Cylinder c, out float t) {
    vec3 q = ray.origin - c.center;
    vec3 d = ray.direction;
    float tn, tf;
    if (abs(d.y) > 1e-12) {
        float ta = (-c.halfHeight - q.y) / d.y;
        float tb = ( c.halfHeight - q.y) / d.y;
        tn = min(ta, tb); tf = max(ta, tb);
    } else {
        if (abs(q.y) > c.halfHeight) return false;   // axis-normal ray outside the slab
        tn = -1.0e30; tf = 1.0e30;
    }
    float a  = d.x * d.x + d.z * d.z;
    float bq = q.x * d.x + q.z * d.z;
    float cc = q.x * q.x + q.z * q.z - c.radius * c.radius;
    if (a > 1e-12) {
        // The sphere_intersect robust form in 2D: bq² − a·cc = a·r² − (q × d)² (Lagrange's
        // identity), which avoids subtracting two numbers of size |q|² for thin, distant
        // tubes; the near root as cc/Q.
        float cross_qd = q.x * d.z - q.z * d.x;
        float disc = a * c.radius * c.radius - cross_qd * cross_qd;
        if (disc < 0.0) return false;
        float Q = (bq >= 0.0) ? -bq - sqrt(disc) : -bq + sqrt(disc);
        if (Q == 0.0) return false;   // tangent through the origin
        float ra = Q / a, rb = cc / Q;
        tn = max(tn, min(ra, rb));
        tf = min(tf, max(ra, rb));
        if (tf < tn) return false;
    } else if (cc > 0.0) {
        return false;   // axis-parallel ray outside the tube
    }
    t = (tn < 0.0) ? tf : tn;
    return t > 0.0;   // floor 0: escape is ray_spawn's offset (impl-plan-epsilon-discipline)
}

// Outward surface normal at p (a point on/near the surface): the smaller surface
// residual picks the face — exact on caps and side, the nearer face at the rim.
vec3 cylinder_normal(vec3 p, Cylinder c) {
    vec3 q = p - c.center;
    float dy = c.halfHeight - abs(q.y);
    float dr = c.radius - length(q.xz);
    if (dy < dr) return vec3(0.0, sign(q.y), 0.0);
    return normalize(vec3(q.x, 0.0, q.z));
}

// The INTERVAL form (impl-plan-sdf-as-shape T2) — the slab ∩ tube interval that
// cylinder_intersect already computes internally, exposed as entry/exit for a marched
// arm. Entry clamped to 0; cylinder_intersect stays untouched.
bool cylinder_interval(Ray ray, Cylinder c, out float t0, out float t1) {
    vec3 q = ray.origin - c.center;
    vec3 d = ray.direction;
    float tn, tf;
    if (abs(d.y) > 1e-12) {
        float ta = (-c.halfHeight - q.y) / d.y;
        float tb = ( c.halfHeight - q.y) / d.y;
        tn = min(ta, tb); tf = max(ta, tb);
    } else {
        if (abs(q.y) > c.halfHeight) return false;
        tn = -1.0e30; tf = 1.0e30;
    }
    float a  = d.x * d.x + d.z * d.z;
    float bq = q.x * d.x + q.z * d.z;
    float cc = q.x * q.x + q.z * q.z - c.radius * c.radius;
    if (a > 1e-12) {
        // The sphere_intersect robust form in 2D: bq² − a·cc = a·r² − (q × d)² (Lagrange's
        // identity), which avoids subtracting two numbers of size |q|² for thin, distant
        // tubes; the near root as cc/Q.
        float cross_qd = q.x * d.z - q.z * d.x;
        float disc = a * c.radius * c.radius - cross_qd * cross_qd;
        if (disc < 0.0) return false;
        float Q = (bq >= 0.0) ? -bq - sqrt(disc) : -bq + sqrt(disc);
        if (Q == 0.0) return false;   // tangent through the origin
        float ra = Q / a, rb = cc / Q;
        tn = max(tn, min(ra, rb));
        tf = min(tf, max(ra, rb));
    } else if (cc > 0.0) {
        return false;
    }
    if (tf < tn || tf <= 0.0) return false;   // behind the ray — see sphere_interval
    t0 = max(tn, 0.0);
    t1 = tf;
    return true;
}

// Marching (\`cylinder_sdf_intersect\`) and the gradient normal (\`cylinder_sdf_normal\`)
// are GENERATED from cylinder_sdf when a program marches this shape — fable-sdf-contract §4.
`;const Ze={type:"cylinder",params:[{name:"center",kind:"point",shape:"vec3",required:!1,default:[0,0,0]},{name:"radius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"halfHeight",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}}],glsl:je,provides:{sdf:!0,analytic:!0},marchBound:"self",similarityClosed:!1,bounds(e){const n=e.center??[0,0,0],t=e.radius,r=e.halfHeight;return{min:[n[0]-t,n[1]-r,n[2]-t],max:[n[0]+t,n[1]+r,n[2]+t]}}};var Je=`// Disk (flat circular, ZERO-THICKNESS, analytic backend only) — center + unit normal +
// radius. Included wholesale when present (§2.12). Second tenant of the thin machinery
// (quad's sibling): never claims containment, one-sided under region_to emission,
// back-face hits probe the entering side (audit H2).
// The \`normal\` is a canonical UNIT parameter (descriptor canonicalize — framework-applied
// once; the disk light's sampler shares the SAME normalized value, the one-sided pin).
// Transcribed from pbrt-v4 Disks: plane intersection + squared-radial test, no quadratic.
// Provides (struct GENERATED from descriptor rows — A1): disk_intersect(), disk_normal().

bool disk_intersect(Ray ray, Disk d, out float t) {
    float denom = dot(ray.direction, d.normal);
    if (abs(denom) < 1e-8) return false;                   // parallel to the disk's plane
    t = dot(d.center - ray.origin, d.normal) / denom;
    if (t <= 0.0) return false;   // floor 0: escape is ray_spawn's offset (impl-plan-epsilon-discipline)
    vec3 local = ray.origin + ray.direction * t - d.center;  // ~in-plane (O(t·ulp) residual,
    return dot(local, local) <= d.radius * d.radius;         //  same class as quad's Gram solve)
}

// The emitting-side normal — stored, unit by canonicalization (never recompute).
vec3 disk_normal(vec3 p, Disk d) {
    return d.normal;
}

// Surface parameterization — polar (r/R, θ/2π) in the disk's plane. The RADIAL coordinate is
// orientation-free; the ANGULAR reference comes from build_basis(normal) (fable-imagery P1
// §7.2 v1): the fold dissolves the disk's in-plane rotation, so θ=0 is a derived direction,
// not an authored one — the chart-frame carry is the deferred fix.
vec2 disk_uv(vec3 p, Disk d) {
    vec3 local = p - d.center;
    vec3 t, b;
    build_basis(d.normal, t, b);
    float r = length(local) / d.radius;
    float theta = atan(dot(local, b), dot(local, t)) / TWO_PI + 0.5;
    return vec2(r, theta);
}
`;function Xe(e){const n=1/Math.hypot(e[0],e[1],e[2]);return[e[0]*n,e[1]*n,e[2]*n]}const en={type:"disk",params:[{name:"center",kind:"point",shape:"vec3",required:!1,default:[0,0,0]},{name:"radius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"normal",kind:"direction",shape:"vec3",required:!1,default:[0,1,0],constraint:{kind:"min-length",value:1e-8}}],glsl:Je,provides:{sdf:!1,analytic:!0},similarityClosed:!0,uvChart:!0,thin:!0,canonicalize:e=>({...e,normal:Xe(e.normal)}),bounds(e){const n=e.center??[0,0,0],t=e.radius;return{min:[n[0]-t,n[1]-t,n[2]-t],max:[n[0]+t,n[1]+t,n[2]+t]}}};var nn=`// Torus — the ring standing about the canonical Y axis (orientation is PLACEMENT,
// like box and cylinder). \`ringRadius\` runs from the centre to the middle of the tube,
// \`tubeRadius\` is the tube itself.
//
// MARCHED ONLY. A torus has a closed form — a quartic — but its roots need a numerically
// delicate solver, and its field is exact and cheap, so this is the shape that shows what
// the merge means: nothing here differs from sphere.glsl except which intersect line the
// generator emits. It is also the first shape whose march bound is a DIFFERENT primitive
// (a cylinder of radius R+r and half-height r — see torus.ts), which is the interesting
// half: the marched arm only ever runs inside that cylinder's ray interval.
// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): torus_sdf(), torus_uv().

// Exact signed distance: the distance in the (radial, axial) half-plane from the tube's
// circular cross-section — the standard revolution form, correct sign, never overestimating.
float torus_sdf(vec3 p, Torus t) {
    vec2 c = vec2(length(p.xz) - t.ringRadius, p.y);
    return length(c) - t.tubeRadius;
}

// Marching (\`torus_sdf_intersect\`) and the gradient normal (\`torus_sdf_normal\`) are
// GENERATED from torus_sdf when a program marches this shape — fable-sdf-contract §4.

// Surface parameterization — the torus's OWN two angles, which is the whole appeal of
// charting one: u runs around the ring, v around the tube. Both in [0,1).
vec2 torus_uv(vec3 p, Torus t) {
    float u = atan(p.z, p.x) / TWO_PI + 0.5;
    float v = atan(p.y, length(p.xz) - t.ringRadius) / TWO_PI + 0.5;
    return vec2(u, v);
}
`;const tn={type:"torus",params:[{name:"ringRadius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"tubeRadius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}}],glsl:nn,provides:{sdf:!0,analytic:!1},marchBound:{type:"cylinder",values:e=>({radius:e.ringRadius+e.tubeRadius,halfHeight:e.tubeRadius})},similarityClosed:!1,uvChart:!0,validateValues(e){return e.tubeRadius>=e.ringRadius?[`torus: tubeRadius (${e.tubeRadius}) must be smaller than ringRadius (${e.ringRadius}) — the tube would swallow the hole`]:[]}};var an=`// Bottle — a rounded-cylinder body and neck, smooth-unioned, hollowed to a glass shell
// and chopped open at the lip, with a punt dimple pushed up into the base.
//
// The point of having it here: it is the first occupant that is a CONSTRUCTION rather
// than a formula — five operators over two primitives — and it costs the compiler
// exactly what a sphere costs. Everything it needs is in this file, prefixed and
// file-private, exactly like the vendored knob's helpers: a shape's internal maths is
// its own business. (Composing shapes at the SCENE level is a different question, and
// a deliberately open one — nothing here anticipates it.)
//
// Fill it with a dielectric and the interior-marching path (|d| stepping, region
// classification) is what renders the glass.
//
// The local frame: origin at the CENTRE of the body cylinder, +Y up the neck. So the
// body spans y ∈ [−baseHeight, +baseHeight] and the neck sits on top of it — see
// bottle.ts, whose bound is derived from exactly these extents.
// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): bottle_sdf().

// ---- the operators this shape is built from (file-private) ------------------
// All three are 1-Lipschitz in 1-Lipschitz operands, which is what keeps the composed
// field safe to march: a 1-Lipschitz function vanishing on the surface can never
// OVERESTIMATE the distance to it (moving to the nearest zero changes the value by at
// most the distance travelled). For the quadratic smooth union that holds because its
// gradient is a convex combination of its operands' — ∂/∂a = 1−u, ∂/∂b = u with
// u = ½(k−|a−b|)/k ∈ [0, ½].
//
// Blends do move the SURFACE: a smooth union is up to k/4 LARGER than the hard one, a
// smooth intersection up to k/4 smaller. bottle.ts pays that k/4 in the bound.

float bottle_smooth_union(float a, float b, float k) {
    float h = max(k - abs(a - b), 0.0);
    return min(a, b) - 0.25 * h * h / k;
}

float bottle_smooth_intersect(float a, float b, float k) {
    return -bottle_smooth_union(-a, -b, k);
}

// Rounded capped cylinder about the canonical Y axis. The fillet is inset from BOTH the
// radius and the half-height, so the extents are exactly (radius, halfHeight) whatever
// \`rounded\` is — the other convention (inset radially, added axially) would make every
// derived bound rounded-dependent in one axis only. Requires rounded ≤ min(radius,
// halfHeight), which bottle.ts checks.
float bottle_cylinder(vec3 p, float radius, float halfHeight, float rounded) {
    vec2 q = vec2(length(p.xz), p.y);
    vec2 w = abs(q) - vec2(radius - rounded, halfHeight - rounded);
    return min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - rounded;
}

// ---- the shape --------------------------------------------------------------

// The SOLID profile, before hollowing — the shared source for the shell and (later, if
// a liquid region wants it) the cavity, so the two can never drift.
float bottle_solid(vec3 q, Bottle b) {
    float body = bottle_cylinder(q, b.baseRadius, b.baseHeight, b.rounded);
    vec3 qn = q - vec3(0.0, b.baseHeight + b.neckHeight, 0.0);
    float neck = bottle_cylinder(qn, b.neckRadius, b.neckHeight, b.rounded);
    float solid = bottle_smooth_union(body, neck, b.smoothJoin);
    if (b.punt > 0.0) {
        // The dimple: a sphere pushed up into the underside of the body.
        float dimple = length(q + vec3(0.0, b.baseHeight, 0.0)) - b.punt;
        solid = bottle_smooth_intersect(solid, -dimple, b.smoothJoin);
    }
    return solid;
}

// The glass SHELL: the solid hollowed to a wall of \`thickness\` (|d| − t, the onion),
// neck chopped open a third of a neck-height above the lip joint. Both the chop and the
// punt SHRINK the solid — a smooth intersection can only add to the field — so the
// extent is the solid's plus the onion's one \`thickness\` outward, which is what makes
// bottle.ts's bound derivable.
float bottle_sdf(vec3 p, Bottle b) {
    float shell = abs(bottle_solid(p, b)) - b.thickness;
    float top = p.y - (b.baseHeight + b.neckHeight + b.neckHeight / 3.0);
    return bottle_smooth_intersect(shell, top, b.thickness);
}

// Marching (\`bottle_sdf_intersect\`) and the gradient normal (\`bottle_sdf_normal\`) are
// GENERATED from bottle_sdf when a program marches this shape — fable-sdf-contract §4.
// A shell this thin is exactly the case the gradient normal exists for: no face of it
// has a closed form.
`;function rn(e){const n=e.baseRadius,t=e.baseHeight,r=e.neckHeight,a=e.thickness,u=e.smoothJoin;return{radius:n+a+.25*u,yTop:t+r+r/3,yBot:-(t+a+.25*u)}}const sn={type:"bottle",params:[{name:"baseRadius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"baseHeight",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"neckRadius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"neckHeight",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"thickness",kind:"length",shape:"number",required:!1,default:.03,constraint:{kind:"positive"}},{name:"rounded",kind:"length",shape:"number",required:!1,default:.05,constraint:{kind:"nonnegative"}},{name:"smoothJoin",kind:"length",shape:"number",required:!1,default:.3,constraint:{kind:"positive"}},{name:"punt",kind:"length",shape:"number",required:!1,default:0,constraint:{kind:"nonnegative"}}],glsl:an,provides:{sdf:!0,analytic:!1},marchBound:{type:"cylinder",values:e=>{const n=rn(e);return{center:[0,(n.yTop+n.yBot)/2,0],radius:n.radius,halfHeight:(n.yTop-n.yBot)/2}}},similarityClosed:!1,validateValues(e){const n=[],t=e.rounded,r=e.neckRadius,a=e.baseRadius,u=e.thickness,d=Math.min(a,e.baseHeight,r,e.neckHeight);return t>d&&n.push(`bottle: rounded (${t}) exceeds the smallest half-extent (${d}) — the fillet is inset from both, so it cannot be larger`),u>=r&&n.push(`bottle: thickness (${u}) must be less than neckRadius (${r}) — the wall would close the bore`),r>a&&n.push(`bottle: neckRadius (${r}) must not exceed baseRadius (${a}) — the neck is the narrow end`),e.punt>0&&e.punt>=e.baseHeight&&n.push(`bottle: punt (${e.punt}) must be less than baseHeight (${e.baseHeight}) — the dimple would push through the shoulder`),n}};var on=`// Knob — a VENDORED model from NVIDIA's sdf-explorer corpus, and the family's first.
//
// VENDORED, NOT OURS. The copyright and licence block below is verbatim and governs the
// maths under it. This file was chosen deliberately: most of that corpus is CC BY-NC-SA
// 3.0, and this one is MIT, so it can sit in the library on the same terms as everything
// else. A CC-licensed model would need its own answer before it lands here.
//
// PORTED, minimally, and the port is entirely mechanical:
//   · every helper is PREFIXED (\`knob_sd_sphere\`, \`knob_rot\`, …). The corpus was written
//     to be compiled ONE MODEL AT A TIME and its helper names collide across files; here
//     every occupant's file is included wholesale into one program, so the prefix is what
//     makes a second vendored model possible at all.
//   · the bare \`sdf(vec3)\` became \`knob_sdf(vec3, Knob)\`, reading \`radius\` off the
//     struct — the corpus has no placement or scale of its own (position/rotation are
//     placement's, per the canonical-field rule — fable-sdf-contract §2).
//   · \`pi\` (a host global there) became the core PI.
// Nothing inside the maths was touched, including the vendored file's own smooth
// operators — a vendored model brings its own vocabulary, and swapping in shared
// operators would quietly change the model.
//
// THE BOUND IS MEASURED, not guessed (knob.ts): the corpus documents no per-model
// extent, so the field was transcribed to TS and sampled — the same twin the containment
// vitest runs. That is the recipe every future vendored model follows.
// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): knob_sdf().

/*******************************************************************************
 * The MIT License (MIT)
 * Copyright (c) 2021, NVIDIA CORPORATION.
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
 * FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
 * IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 ******************************************************************************/

// ---- helper maths (vendored) ------------------------------------------------

mat3 knob_rot(vec3 axis, float angle) {
    // http://www.neilmendoza.com/glsl-rotation-about-an-arbitrary-axis/
    axis = normalize(axis);
    float s = sin(angle);
    float c = cos(angle);
    float oc = 1.0 - c;
    return mat3(oc*axis.x*axis.x+c,         oc*axis.x*axis.y-axis.z*s,  oc*axis.z*axis.x+axis.y*s,
                oc*axis.x*axis.y+axis.z*s,  oc*axis.y*axis.y+c,         oc*axis.y*axis.z-axis.x*s,
                oc*axis.z*axis.x-axis.y*s,  oc*axis.y*axis.z+axis.x*s,  oc*axis.z*axis.z+c);
}

// distance functions, from https://iquilezles.org/articles/distfunctions/
float knob_sd_sphere(vec3 v, float r) {
    return length(v) - r;
}

float knob_sd_torus(vec3 p, vec2 t) {
    vec2 q = vec2(length(p.xz) - t.x, p.y);
    return length(q) - t.y;
}

float knob_sd_cone(vec3 p, vec2 c) {
    // c is the sin/cos of the angle
    float q = length(p.xy);
    return dot(c, vec2(q, p.z));
}

float knob_sd_capped_cylinder(vec3 p, float h, float r) {
    vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(h, r);
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

float knob_sd_tri_prism(vec3 p, vec2 h) {
    vec3 q = abs(p);
    return max(q.z - h.y, max(q.x*0.866025 + p.y*0.5, -p.y) - h.x*0.5);
}

float knob_smooth_union(float d1, float d2, float k) {
    float h = clamp(0.5 + 0.5*(d2 - d1)/k, 0.0, 1.0);
    return mix(d2, d1, h) - k*h*(1.0 - h);
}

float knob_ssub(float d1, float d2, float k) {
    float h = clamp(0.5 - 0.5*(d2 + d1)/k, 0.0, 1.0);
    return mix(d2, -d1, h) + k*h*(1.0 - h);
}

// ---- the model (vendored) ---------------------------------------------------

float knob_base(vec3 p) {
    // Intersect two cones
    float base = knob_smooth_union(knob_sd_cone((p + vec3(0.0, 0.9, 0.0)) * knob_rot(vec3(1.0, 0.0, 0.0), -PI/2.0),
                                                vec2(PI/3.0, PI/3.0)),
                                   knob_sd_cone((p - vec3(0.0, 0.9, 0.0)) * knob_rot(vec3(1.0, 0.0, 0.0), PI/2.0),
                                                vec2(PI/3.0, PI/3.0)),
                                   0.02);
    // Bound the base radius
    base = max(base, knob_sd_capped_cylinder(p, 1.1, 0.25)) * 0.7;
    // Dig out the center
    base = max(-knob_sd_capped_cylinder(p, 0.6, 0.3), base);
    // Cut a slice of the pie
    base = max(-knob_sd_tri_prism((p + vec3(0.0, 0.0, -1.0)) * knob_rot(vec3(1.0, 0.0, 0.0), PI/2.0), vec2(1.2, 0.3)), base);
    return base;
}

float knob_shape(vec3 p) {
    float sphere = knob_sd_sphere(p, 1.0);
    float cutout = knob_sd_sphere(p - vec3(0.0, 0.5, 0.5), 0.7);
    float cutout_etch = knob_sd_torus((p - vec3(0.0, 0.2, 0.2)) * knob_rot(vec3(1.0, 0.0, 0.0), -PI/4.0), vec2(1.0, 0.05));
    float innersphere = knob_sd_sphere(p - vec3(0.0, 0.0, 0.0), 0.75);

    // Cutout sphere
    float d = knob_ssub(cutout, sphere, 0.1);

    // Add eye, etch the sphere
    d = min(d, innersphere);
    d = max(-cutout_etch, d);

    // Add base
    d = min(knob_ssub(sphere, knob_base(p - vec3(0.0, -0.775, 0.0)), 0.1), d);
    return d;
}

// ---- ours: placement + the marched intersect --------------------------------

// \`radius\` is the model's own unit sphere in world units: the corpus model is authored
// at radius 1 (its 0.8 internal scale is part of the vendored maths and stays inside).
float knob_sdf(vec3 p, Knob k) {
    vec3 q = p / k.radius;
    const float scale = 0.8;
    return knob_shape(q / scale) * scale * k.radius;
}

// Marching (\`knob_sdf_intersect\`) and the gradient normal (\`knob_sdf_normal\`) are
// GENERATED from knob_sdf when a program marches this shape — fable-sdf-contract §4.
`;const cn=.88,Te=.8,Ae=-.86,ln={type:"knob",params:[{name:"radius",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}}],glsl:on,provides:{sdf:!0,analytic:!1},marchBound:{type:"cylinder",values:e=>{const n=e.radius;return{center:[0,n*(Te+Ae)/2,0],radius:n*cn,halfHeight:n*(Te-Ae)/2}}},similarityClosed:!1};var dn=`// Menger sponge — IQ's classic, as an ordinary occupant. \`size\` is the half-extent of
// the enclosing cube (the sponge is that cube, carved down).
//
// The construction is subtractive, which is what makes it cheap: start with a box, then
// at each scale fold space into a 3×3×3 cell (\`mod(q·s, 2) − 1\`) and MAX out a cross of
// three square tubes. Each iteration triples s, so the holes get three times finer.
// Seven levels is past the point where more resolves on screen at ordinary framing.
//
// SUBTRACTIVE ⇒ THE BOUND IS FREE, the same argument the eroded shapes make: max() only
// raises the field, so the sponge never leaves its cube and \`marchBound\` is that cube
// exactly (menger.ts). The reference library bounded it with a sphere of radius 1.9·size
// — 6× the volume, all of it empty corner.
// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): menger_sdf().

// The cheap max-form box the sponge's own iteration is tuned around (file-private).
// NOT box_sdf: that one is exact, this one underestimates outside the box — legal under
// the sdf clauses (never overestimates), and the DE's tuning assumes it.
float menger_cell_box(vec3 p, vec3 b) {
    vec3 d = abs(p) - b;
    return min(max(d.x, max(d.y, d.z)), length(max(d, 0.0)));
}

float menger_sdf(vec3 p, Menger m) {
    vec3 q = p / m.size;
    float d = menger_cell_box(q, vec3(1.0));
    float s = 1.0;
    for (int i = 0; i < int(m.iterations); i++) {
        vec3 a = mod(q * s, 2.0) - 1.0;
        s *= 3.0;
        vec3 r = abs(1.0 - 3.0 * abs(a));
        // the cross of three square tubes carved out of this cell
        float da = max(r.x, r.y);
        float db = max(r.y, r.z);
        float dc = max(r.z, r.x);
        d = max(d, (min(da, min(db, dc)) - 1.0) / s);
    }
    return m.size * d;   // back to world units — a field in q-space is a distance in q-space
}

// Marching (\`menger_sdf_intersect\`) and the gradient normal (\`menger_sdf_normal\`) are
// GENERATED from menger_sdf when a program marches this shape — fable-sdf-contract §4.
// The sponge is flat-faced everywhere, so the gradient taps read a face normal except
// exactly on an edge.
`;const hn={type:"menger",params:[{name:"size",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"iterations",kind:"scalar",shape:"number",required:!1,default:5,constraint:{kind:"positive"}}],glsl:dn,provides:{sdf:!0,analytic:!1},marchBound:{type:"box",values:e=>({halfSize:[e.size,e.size,e.size]})},similarityClosed:!1,validateValues(e){const n=e.iterations;return!Number.isInteger(n)||n<1||n>8?[`menger: iterations (${n}) must be a whole number in 1…8 — level n has feature size 3⁻ⁿ, and past 8 that is far below a pixel`]:[]}};var fn=`// Apollonian gasket — the sphere-inversion IFS (evilryu/mla lineage), wrapped in an
// outer inversion that maps the space-filling gasket to a bounded object. \`morph\` is the
// inversion radius² that deforms it (~0.8…1.5; 1.2 is the classic still).
//
// WHY THIS SHAPE HAS A \`thickness\` ROW, which is the one real decision in the port. The
// gasket's limit set has EMPTY INTERIOR — the distance estimate is ≥ 0 everywhere and
// reaches 0 only ON the fractal (measured: zero negative samples over a 200³ grid). A
// marcher still renders it, because acceptance is \`d < march_epsilon(t)\` — but then the
// SHAPE IS A FUNCTION OF THE MARCHER'S TOLERANCE: change MARCH_EPSILON, or just look
// from further away (the epsilon grows with t), and the object thickens. That is exactly
// the class of accident this codebase legislates away elsewhere (the heterogeneous
// medium IS min(σ, majorant), with the clamp emitted in the lookup — fable-heterogeneous
// -media). So the object here is DECLARED to be the ε-neighbourhood of the limit set:
// \`thickness\` is that ε, authored in world units, and the field is a true signed
// distance to it with a genuine interior. A dielectric apollonian is then meaningful,
// containment works, and the picture no longer moves when the tolerance does.
//
// Subtracting a constant keeps the estimate conservative: if f ≤ dist(p, Z) then for p
// outside the thickened set, dist(p, Z_t) = dist(p, Z) − t ≥ f − t. Never overestimates.
//
// Deferred: the ORBIT TRAP. The reference exposes min(|p|, |p|²) over the orbit as
// colouring data, which wants a per-shape data channel this repo does not have yet
// (Hit.uv is a surface chart, and an orbit trap is not one — faking it there would be
// the kind of magic fable-imagery P2 explicitly refused).
// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): apollonian_sdf().

// The core gasket: fold into ±1 cells, invert in a sphere of radius² \`morph\`, and
// accumulate the conformal scale — the estimate is the folded distance divided by it.
float apollonian_gasket(vec3 p, float morph, int iterations) {
    float scale = 1.0;
    for (int i = 0; i < iterations; i++) {
        p -= 2.0 * round(0.5 * p);
        float p2 = dot(p, p);
        float k = morph / max(p2, 1e-12);
        p *= k;
        scale *= k;
    }
    float res = min(abs(p.z) + abs(p.x), min(abs(p.x) + abs(p.y), abs(p.y) + abs(p.z)));
    return res / scale;
}

float apollonian_sdf(vec3 p, Apollonian a) {
    vec3 q = p / a.size;
    // The outer inversion. Its POLE is the local origin, where the gasket genuinely
    // accumulates (the origin is the pre-image of infinity, and the gasket fills space
    // there) — so the field going to zero at q = 0 is the shape, not an artifact. The
    // guard is only against the division itself.
    float s = 4.0 / max(dot(q, q), 1e-12);
    float d = 0.25 * apollonian_gasket(q * s + vec3(1.0), a.morph, int(a.iterations)) / s;
    return a.size * d - a.thickness;
}

// Marching (\`apollonian_sdf_intersect\`) and the gradient normal (\`apollonian_sdf_normal\`)
// are GENERATED from apollonian_sdf when a program marches this shape — fable-sdf-contract
// §4. This is the shape that leans on the step budget hardest: a distance ESTIMATE
// underestimates, so approach near the limit set is geometric rather than quadratic and
// the step count is the real cost.
`;const un=e=>e.size*(1.6+.8*e.morph)+e.thickness,pn={sphere:Fe,plane:We,box:$e,quad:Qe,cylinder:Ze,disk:en,torus:tn,bottle:sn,knob:ln,menger:hn,apollonian:{type:"apollonian",params:[{name:"size",kind:"length",shape:"number",required:!0,constraint:{kind:"positive"}},{name:"morph",kind:"scalar",shape:"number",required:!1,default:1.2,constraint:{kind:"positive"}},{name:"thickness",kind:"length",shape:"number",required:!1,default:.012,constraint:{kind:"positive"}},{name:"iterations",kind:"scalar",shape:"number",required:!1,default:8,constraint:{kind:"positive"}}],glsl:fn,provides:{sdf:!0,analytic:!1},marchBound:{type:"box",values:e=>{const n=un(e);return{halfSize:[n,n,n]}}},similarityClosed:!1,validateValues(e){const n=[],t=e.morph,r=e.iterations;return(t<.7||t>1.5)&&n.push(`apollonian: morph (${t}) must be in 0.7…1.5 — the bound fit (apollonian.ts) is measured over that band, and outside it the gasket grows past its own envelope`),(!Number.isInteger(r)||r<1||r>12)&&n.push(`apollonian: iterations (${r}) must be a whole number in 1…12`),n}}};function mn(e){const n=pn[e];if(!n)throw new Error(`geometry: primitive '${e}' has no descriptor (Planner/Validator should have rejected it)`);return n}function bn(e,n){const t={...n};for(const r of e.params)t[r.name]===void 0&&r.default!==void 0&&(t[r.name]=r.default);return t}const yn=2,gn=2,R=12,Ie=64;function vn(e,n,t){const{leafSize:r,weights:a,alwaysSplit:u=!1,depthCap:d}=t,g=new Float32Array(n),c=new Float32Array(n),q=new Float32Array(n);for(let o=0;o<n;o++)g[o]=(e[6*o]+e[6*o+3])*.5,c[o]=(e[6*o+1]+e[6*o+4])*.5,q[o]=(e[6*o+2]+e[6*o+5])*.5;const E=o=>o===0?g:o===1?c:q,f=new Uint32Array(n);for(let o=0;o<n;o++)f[o]=o;let k=0;const b=new Float64Array(6),l=new Float64Array(6),I=new Float64Array(6),_=new Float64Array(3*R*6),S=new Int32Array(3*R),F=new Float64Array(3*R),L=new Float32Array(R-1),z=new Float32Array(R-1),C=new Int32Array(R-1),M=new Int32Array(R-1),te=new Float64Array(R-1),Y=new Float64Array(R-1);let K=0;const G=(o,y)=>{o[y]=1/0,o[y+1]=1/0,o[y+2]=1/0,o[y+3]=-1/0,o[y+4]=-1/0,o[y+5]=-1/0},se=(o,y,m,w)=>{for(let p=0;p<3;p++)m[w+p]<o[y+p]&&(o[y+p]=m[w+p]),m[w+3+p]>o[y+3+p]&&(o[y+3+p]=m[w+3+p])},J=(o,y)=>{const m=o[y+3]-o[y],w=o[y+4]-o[y+1],p=o[y+5]-o[y+2];return m<0||w<0||p<0?0:2*(m*w+w*p+p*m)},s=o=>o<=1?0:32-Math.clz32(o-1),x=(o,y,m,w,p)=>{m>K&&(K=m);const T=k++;G(b,0),G(l,0);let O=0;for(let j=o;j<y;j++){const N=f[j],H=6*N;e[H]<b[0]&&(b[0]=e[H]),e[H+1]<b[1]&&(b[1]=e[H+1]),e[H+2]<b[2]&&(b[2]=e[H+2]),e[H+3]>b[3]&&(b[3]=e[H+3]),e[H+4]>b[4]&&(b[4]=e[H+4]),e[H+5]>b[5]&&(b[5]=e[H+5]),g[N]<l[0]&&(l[0]=g[N]),g[N]>l[3]&&(l[3]=g[N]),c[N]<l[1]&&(l[1]=c[N]),c[N]>l[4]&&(l[4]=c[N]),q[N]<l[2]&&(l[2]=q[N]),q[N]>l[5]&&(l[5]=q[N]),a!==void 0&&(O+=a[N])}const V=y-o,ue=()=>(t.emitLeaf(T,o,V,b[0],b[1],b[2],b[3],b[4],b[5],O,w,p,f),T);if(V<=r)return ue();const ke=d!==void 0&&m+s(V)>=d;let ee=-1,pe=-1,oe=1/0;const X=l[3]-l[0]>=1e-12,ae=l[4]-l[1]>=1e-12,re=l[5]-l[2]>=1e-12;if(!ke&&(X||ae||re)){const j=X?R/(l[3]-l[0]):0,N=ae?R/(l[4]-l[1]):0,H=re?R/(l[5]-l[2]):0,P=l[0],W=l[1],U=l[2];for(let A=0;A<3*R;A++)G(_,6*A),S[A]=0,F[A]=0;for(let A=o;A<y;A++){const B=f[A],i=6*B,v=e[i],h=e[i+1],D=e[i+2],$=e[i+3],ce=e[i+4],Me=e[i+5];for(let he=0;he<3;he++){let ie;if(he===0){if(!X)continue;ie=Math.floor((g[B]-P)*j)}else if(he===1){if(!ae)continue;ie=Math.floor((c[B]-W)*N)}else{if(!re)continue;ie=Math.floor((q[B]-U)*H)}ie<0&&(ie=0),ie>=R&&(ie=R-1);const _e=he*R+ie;S[_e]++,F[_e]+=a!==void 0?a[B]:1;const Z=6*_e;v<_[Z]&&(_[Z]=v),h<_[Z+1]&&(_[Z+1]=h),D<_[Z+2]&&(_[Z+2]=D),$>_[Z+3]&&(_[Z+3]=$),ce>_[Z+4]&&(_[Z+4]=ce),Me>_[Z+5]&&(_[Z+5]=Me)}}for(let A=0;A<3;A++){if(A===0?!X:A===1?!ae:!re)continue;const B=A*R;G(I,0);let i=0,v=0;for(let h=0;h<R-1;h++)se(I,0,_,6*(B+h)),i+=S[B+h],v+=F[B+h],L[h]=J(I,0),C[h]=i,te[h]=v;G(I,0),i=0,v=0;for(let h=R-1;h>0;h--)se(I,0,_,6*(B+h)),i+=S[B+h],v+=F[B+h],z[h-1]=J(I,0),M[h-1]=i,Y[h-1]=v;for(let h=0;h<R-1;h++){if(C[h]===0||M[h]===0)continue;const D=L[h]*te[h]+z[h]*Y[h];D<oe&&(oe=D,ee=A,pe=h)}}}if(!u){const j=J(b,0)*(a!==void 0?O:V);if(ee===-1||oe>=j)return ue()}let ne=-1;if(ee!==-1){const j=l[ee],N=R/(l[3+ee]-l[ee]),H=E(ee);let P=o;for(let W=o;W<y;W++){const U=f[W];let A=Math.floor((H[U]-j)*N);if(A<0&&(A=0),A>=R&&(A=R-1),A<=pe){const B=f[W];f[W]=f[P],f[P]=B,P++}}P>o&&P<y&&(ne=P)}ne===-1&&(ne=o+y>>1);const de=b[0],me=b[1],be=b[2],ye=b[3],ge=b[4],ve=b[5],xe=m<24?w|1<<m:w,Q=m<24?p:p|1<<m-24;x(o,ne,m+1,w,p);const we=x(ne,y,m+1,xe,Q);return t.emitInternal(T,ee,we,de,me,be,ye,ge,ve,O),T};return n>0&&x(0,n,0,0,0),{order:f,nodeCount:k,maxDepth:K}}function Re(e,n,t=yn,r=!1){const a=new Float32Array(n>0?8*(2*n-1):0),{order:u,nodeCount:d,maxDepth:g}=vn(e,n,{leafSize:t,alwaysSplit:r,fallback:"median",emitLeaf:(c,q,E,f,k,b,l,I,_)=>{a[c*8+0]=f,a[c*8+1]=k,a[c*8+2]=b,a[c*8+3]=E,a[c*8+4]=l,a[c*8+5]=I,a[c*8+6]=_,a[c*8+7]=q},emitInternal:(c,q,E,f,k,b,l,I,_)=>{a[c*8+0]=f,a[c*8+1]=k,a[c*8+2]=b,a[c*8+3]=-1-Math.max(q,0),a[c*8+4]=l,a[c*8+5]=I,a[c*8+6]=_,a[c*8+7]=E}});return g>=Ie&&console.warn(`BVH depth ${g} >= BVH_STACK_DEPTH ${Ie} for ${n} items — the GLSL walk may drop deep subtrees; raise BVH_STACK_DEPTH or check for degenerate geometry.`),{nodes:a.subarray(0,d*8),nodeCount:d,order:u,maxDepth:g}}const ze=20,Se=3,xn=24,wn=1,qn=.3,Ne=24,De=new ArrayBuffer(4),Ce=new Float32Array(De),Oe=new Uint32Array(De),fe=e=>(Ce[0]=e,Oe[0]),le=e=>(Oe[0]=e,Ce[0]);function kn(e,n,t=qn){if(n===0)return{nodes:new Uint32Array(0),nodeCount:0,order:new Uint32Array(0),maxDepth:0};const r=Re(e,n,1,!0),a=r.nodes,u=r.nodeCount,d=s=>a[8*s+3]>=0,g=s=>a[8*s+7],c=new Uint32Array(u),q=new Uint32Array(u),E=new Float32Array(u),f=new Float64Array(6*u);for(let s=u-1;s>=0;s--){const x=a[8*s+4]-a[8*s],o=a[8*s+5]-a[8*s+1],y=a[8*s+6]-a[8*s+2];if(E[s]=Math.max(0,2*(x*o+o*y+y*x)),d(s)){c[s]=a[8*s+7],q[s]=c[s]+a[8*s+3];for(let m=0;m<3;m++)f[6*s+m]=1/0,f[6*s+3+m]=-1/0;for(let m=c[s];m<q[s];m++){const w=r.order[m];for(let p=0;p<3;p++)f[6*s+p]=Math.min(f[6*s+p],e[6*w+p]),f[6*s+3+p]=Math.max(f[6*s+3+p],e[6*w+3+p])}}else{c[s]=c[s+1],q[s]=q[g(s)];const m=s+1,w=g(s);for(let p=0;p<3;p++)f[6*s+p]=Math.min(f[6*m+p],f[6*w+p]),f[6*s+3+p]=Math.max(f[6*m+3+p],f[6*w+3+p])}}const k=s=>q[s]-c[s],b=new Float32Array(7*u),l=new Uint8Array(7*u),I=1/0,_=(s,x,o)=>{let y=I;for(let m=Math.max(1,o-7);m<o&&m<=7;m++){const w=b[7*s+m-1]+b[7*x+(o-m)-1];w<y&&(y=w)}return y};for(let s=u-1;s>=0;s--){const x=E[s];if(d(s)){for(let T=0;T<7;T++)b[7*s+T]=x*t,l[7*s+T]=0;continue}const o=s+1,y=g(s),m=k(s),w=m<=Se?x*m*t:I,p=_(o,y,8)+x*wn;w<=p?(b[7*s]=w,l[7*s]=0):(b[7*s]=p,l[7*s]=1);for(let T=2;T<=7;T++){const O=b[7*s+T-2],V=_(o,y,T);V<O?(b[7*s+T-1]=V,l[7*s+T-1]=3):(b[7*s+T-1]=O,l[7*s+T-1]=2)}}const S=(s,x,o)=>{if(x===1||d(s)){o.push(s);return}if(l[7*s+x-1]===2){S(s,x-1,o);return}const m=s+1,w=g(s);let p=-1,T=I;for(let O=Math.max(1,x-7);O<x&&O<=7;O++){const V=b[7*m+O-1]+b[7*w+(x-O)-1];V<T&&(T=V,p=O)}S(m,p,o),S(w,x-p,o)},F=s=>{const x=[];if(d(s))return x.push(s),x;const o=s+1,y=g(s);let m=-1,w=I;for(let p=1;p<=7;p++){const T=b[7*o+p-1]+b[7*y+(8-p)-1];T<w&&(w=T,m=p)}return S(o,m,x),S(y,8-m,x),x},L=s=>l[7*s]===0;let z=0;const C=s=>{z++;for(const x of F(s))L(x)||C(x)};C(0);const M=new Uint32Array(z*ze),te=new Uint32Array(n);let Y=0,K=0,G=0;const se=(s,x,o,y)=>{const m=(a[8*s]+a[8*s+4])*.5,w=(a[8*s+1]+a[8*s+5])*.5,p=(a[8*s+2]+a[8*s+6])*.5;return(m-x>0?1:0)|(w-o>0?2:0)|(p-y>0?4:0)},J=(s,x,o)=>{o>G&&(G=o);const y=F(s);let m=1/0,w=1/0,p=1/0,T=-1/0,O=-1/0,V=-1/0;for(const i of y)m=Math.min(m,f[6*i]),w=Math.min(w,f[6*i+1]),p=Math.min(p,f[6*i+2]),T=Math.max(T,f[6*i+3]),O=Math.max(O,f[6*i+4]),V=Math.max(V,f[6*i+5]);const ue=(m+T)*.5,ke=(w+O)*.5,ee=(p+V)*.5,pe=i=>{if(i===0)return-Math.pow(2,-149);const v=fe(i);return le(i>0?v-1:v+1)},oe=i=>{const v=Math.fround(i);return v>i?pe(v):v},X=new Int32Array(8).fill(-1);for(let i=0;i<y.length;i++){let h=se(y[i],ue,ke,ee);for(;X[h]>=0;)h=h+1&7;X[h]=i}const ae=oe(m),re=oe(w),ne=oe(p),de=(i,v)=>{const h=v-i;let D;for(h>0?D=Math.max(1,Math.ceil(Math.log2(h/255))+127):D=1;D<255&&Math.fround(i+255*le(D<<23))<v;)D++;if(D>254)throw new Error(`cwbvh: extent ${h} exceeds the exponent range`);return D},me=de(ae,T),be=de(re,O),ye=de(ne,V),ge=le(me<<23),ve=le(be<<23),xe=le(ye<<23),Q=x*ze;M[Q]=fe(ae),M[Q+1]=fe(re),M[Q+2]=fe(ne);let we=0,j=0;for(let i=0;i<8;i++)X[i]>=0&&!L(y[X[i]])&&j++;const N=Y;Y+=j;const H=K,P=new Uint8Array(24),W=new Uint8Array(24),U=new Uint8Array(8),A=(i,v,h,D)=>{let $=D?Math.ceil((i-v)/h):Math.floor((i-v)/h);for($=Math.max(0,Math.min(255,$));D?Math.fround(v+$*h)<i&&$<255:Math.fround(v+$*h)>i&&$>0;)$+=D?1:-1;return $};for(let i=0;i<8;i++)P[i]=255,P[8+i]=255,P[16+i]=255,W[i]=0,W[8+i]=0,W[16+i]=0;for(let i=0;i<8;i++){const v=X[i];if(v<0)continue;const h=y[v];if(P[i]=A(f[6*h],ae,ge,!1),P[8+i]=A(f[6*h+1],re,ve,!1),P[16+i]=A(f[6*h+2],ne,xe,!1),W[i]=A(f[6*h+3],ae,ge,!0),W[8+i]=A(f[6*h+4],re,ve,!0),W[16+i]=A(f[6*h+5],ne,xe,!0),L(h)){const D=k(h);if(D>Se)throw new Error("cwbvh: leaf child over P_max (DP invariant broken)");const $=K-H;if($+D>xn)throw new Error("cwbvh: node item run over 24 (DP invariant broken)");U[i]=(1<<D)-1<<5|$;for(let ce=c[h];ce<q[h];ce++)te[K++]=r.order[ce]}else we|=1<<i,U[i]=32|24+i}M[Q+3]=me|be<<8|ye<<16|we<<24,M[Q+4]=N,M[Q+5]=H,M[Q+6]=U[0]|U[1]<<8|U[2]<<16|U[3]<<24,M[Q+7]=U[4]|U[5]<<8|U[6]<<16|U[7]<<24;for(let i=0;i<6;i++){const v=i<3?P:W,h=i%3*8;M[Q+8+2*i]=v[h]|v[h+1]<<8|v[h+2]<<16|v[h+3]<<24,M[Q+9+2*i]=v[h+4]|v[h+5]<<8|v[h+6]<<16|v[h+7]<<24}let B=0;for(let i=0;i<8;i++){const v=X[i];v>=0&&!L(y[v])&&J(y[v],N+B++,o+1)}};if(Y=1,J(0,0,1),Y!==z)throw new Error(`cwbvh: emitted ${Y} nodes, counted ${z}`);if(K!==n)throw new Error(`cwbvh: emitted ${K} items of ${n}`);return G>=Ne&&console.warn(`CWBVH depth ${G} >= CWBVH_STACK_DEPTH ${Ne} for ${n} items — the GLSL walk may drop deep subtrees; raise CWBVH_STACK_DEPTH or check for degenerate input.`),{nodes:M,nodeCount:z,order:te,maxDepth:G}}function qe(e,n,t){if(Array.isArray(e)){const r=e[n];t.qx=r.rotation[0],t.qy=r.rotation[1],t.qz=r.rotation[2],t.qw=r.rotation[3],t.s=r.scale,t.tx=r.translation[0],t.ty=r.translation[1],t.tz=r.translation[2];return}if(e.orientations!==void 0){const r=e.orientations,a=Math.hypot(r[4*n],r[4*n+1],r[4*n+2],r[4*n+3]);t.qx=r[4*n]/a,t.qy=r[4*n+1]/a,t.qz=r[4*n+2]/a,t.qw=r[4*n+3]/a}else t.qx=0,t.qy=0,t.qz=0,t.qw=1;t.s=e.sizes!==void 0?e.sizes[n]:1,t.tx=e.positions[3*n],t.ty=e.positions[3*n+1],t.tz=e.positions[3*n+2]}function _n(e,n,t){return e*t+n}function En(e,n,t,r,a=!1){const u=Array.isArray(n)?n.length:n.count,d={qx:0,qy:0,qz:0,qw:1,s:1,tx:0,ty:0,tz:0},g=new Float64Array(6*u);for(let l=0;l<u;l++){qe(n,l,d);let I=1/0,_=1/0,S=1/0,F=-1/0,L=-1/0,z=-1/0;for(let C=0;C<8;C++){const M=C&1?e.max[0]:e.min[0],te=C&2?e.max[1]:e.min[1],Y=C&4?e.max[2]:e.min[2],K=2*(d.qy*Y-d.qz*te),G=2*(d.qz*M-d.qx*Y),se=2*(d.qx*te-d.qy*M),J=(M+d.qw*K+d.qy*se-d.qz*G)*d.s+d.tx,s=(te+d.qw*G+d.qz*K-d.qx*se)*d.s+d.ty,x=(Y+d.qw*se+d.qx*G-d.qy*K)*d.s+d.tz;J<I&&(I=J),J>F&&(F=J),s<_&&(_=s),s>L&&(L=s),x<S&&(S=x),x>z&&(z=x)}g[6*l]=I,g[6*l+1]=_,g[6*l+2]=S,g[6*l+3]=F,g[6*l+4]=L,g[6*l+5]=z}const{nodes:c,nodeCount:q,order:E}=Re(g,u,gn),f=r!==void 0?He(r,n,E,u,d):Tn(n,E,u,d);let k;if(t!==void 0&&t.length>0){const l=t.length;k=new Float32Array(u*l*4);for(let I=0;I<u;I++)for(let _=0;_<l;_++){const{values:S,shape:F}=t[_],L=E[I],z=_n(I,_,l)*4;if(S instanceof Float32Array){F==="vec3"?(k[z+0]=S[3*L],k[z+1]=S[3*L+1],k[z+2]=S[3*L+2]):k[z+0]=S[L];continue}const C=S[L];typeof C=="number"?(k[z+0]=C,k[z+1]=F==="vec3"?C:0,k[z+2]=F==="vec3"?C:0):(k[z+0]=C[0],k[z+1]=C[1],k[z+2]=C[2])}}let b;if(a){if(r===void 0)throw new Error("packInstanceBatch: a CWBVH needs the params-tier record spec");const l=kn(g,u);b={nodes:l.nodes,nodeCount:l.nodeCount,records:He(r,n,l.order,u,d)}}return{placements:f,nodes:c,nodeCount:q,...k!==void 0?{attributes:k}:{},...b!==void 0?{cwbvh:b}:{}}}function Tn(e,n,t,r){const a=new Float32Array(t*8);for(let u=0;u<t;u++){qe(e,n[u],r);const d=-r.qx,g=-r.qy,c=-r.qz,q=r.qw,E=2*(g*r.tz-c*r.ty),f=2*(c*r.tx-d*r.tz),k=2*(d*r.ty-g*r.tx);a[u*8+0]=d,a[u*8+1]=g,a[u*8+2]=c,a[u*8+3]=q,a[u*8+4]=-(r.tx+q*E+g*k-c*f),a[u*8+5]=-(r.ty+q*f+c*E-d*k),a[u*8+6]=-(r.tz+q*k+d*f-g*E),a[u*8+7]=r.s}return a}function He(e,n,t,r,a){const u=mn(e.type),d=bn(u,e.parameters),g=u.params.map(q=>{const E=d[q.name];return Array.isArray(E)?{point:q.kind==="point",width:3,v0:E[0],v1:E[1],v2:E[2]}:{point:q.kind==="point",width:1,v0:E,v1:0,v2:0}}),c=new Float32Array(r*4);for(let q=0;q<r;q++){qe(n,t[q],a);let E=q*4;for(const f of g)if(f.point){const k=2*(a.qy*f.v2-a.qz*f.v1),b=2*(a.qz*f.v0-a.qx*f.v2),l=2*(a.qx*f.v1-a.qy*f.v0);c[E++]=(f.v0+a.qw*k+a.qy*l-a.qz*b)*a.s+a.tx,c[E++]=(f.v1+a.qw*b+a.qz*k-a.qx*l)*a.s+a.ty,c[E++]=(f.v2+a.qw*l+a.qx*b-a.qy*k)*a.s+a.tz}else f.width===3?(c[E++]=f.v0*a.s,c[E++]=f.v1*a.s,c[E++]=f.v2*a.s):c[E++]=f.v0*a.s}return c}function An(e){const n=self;try{const{result:t,transfers:r}=e();n.postMessage(t,r)}catch(t){n.postMessage({workerError:t instanceof Error?t.message:String(t)})}}self.onmessage=e=>An(()=>{const{localBox:n,placements:t,attrs:r,paramsRecord:a,buildCwbvh:u}=e.data,d=En(n,t,r,a,u),g=[d.placements.buffer,d.nodes.buffer];return d.attributes!==void 0&&g.push(d.attributes.buffer),d.cwbvh!==void 0&&g.push(d.cwbvh.nodes.buffer,d.cwbvh.records.buffer),{result:d,transfers:g}})})();
