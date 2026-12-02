function quatRotate(q, v) {
  const [qx, qy, qz, qw] = q;
  const tx = 2 * (qy * v[2] - qz * v[1]);
  const ty = 2 * (qz * v[0] - qx * v[2]);
  const tz = 2 * (qx * v[1] - qy * v[0]);
  return [
    v[0] + qw * tx + qy * tz - qz * ty,
    v[1] + qw * ty + qz * tx - qx * tz,
    v[2] + qw * tz + qx * ty - qy * tx
  ];
}
function similarityApplyPoint(g, p) {
  const r = quatRotate(g.rotation, p);
  return [
    r[0] * g.scale + g.translation[0],
    r[1] * g.scale + g.translation[1],
    r[2] * g.scale + g.translation[2]
  ];
}
function similarityApplyDirection(g, d) {
  return quatRotate(g.rotation, d);
}
function similarityApplyVector(g, v) {
  const r = quatRotate(g.rotation, v);
  return [r[0] * g.scale, r[1] * g.scale, r[2] * g.scale];
}
const IDENTITY_EPS = 1e-12;
function isIdentityRotation(q) {
  return Math.abs(Math.abs(q[3]) - 1) < IDENTITY_EPS && Math.abs(q[0]) < IDENTITY_EPS && Math.abs(q[1]) < IDENTITY_EPS && Math.abs(q[2]) < IDENTITY_EPS;
}
function isIdentityTranslation(t) {
  return Math.abs(t[0]) < IDENTITY_EPS && Math.abs(t[1]) < IDENTITY_EPS && Math.abs(t[2]) < IDENTITY_EPS;
}
const sphereGLSL = "// Sphere — one primitive, both backends' math (included wholesale when present, §2.12).\n// The struct is the shape's record (house convention — MaterialProperties/MediumProperties\n// pattern); call sites construct it from compile-time literals (constant placement) or\n// s-scaled expressions (driven rigid frame, fable-transforms §6.1).\n// Provides (struct GENERATED from descriptor rows — A1): sphere_sdf() (signed distance — also the analytic backend's\n// containment query), sphere_intersect() (closed-form intersection), sphere_normal().\n\nfloat sphere_sdf(vec3 p, Sphere sp) {\n    return length(p - sp.center) - sp.radius;\n}\n\n// Nearest intersection strictly ahead of the ray (t > 0). direction is unit → a = 1.\n// The FAR bound is the caller's job (t < hit.t for nearest-hit, t < maxDist for occlusion).\n// The floor is 0, not an epsilon: self-intersection escape is OWNED by ray_spawn's\n// provenance offset (hit.eps — impl-plan-epsilon-discipline), under which a spawned\n// origin's re-root is strictly behind the ray, so a floor here would only delete real\n// shallow hits (the measured slab-albedo J2 leak).\nbool sphere_intersect(Ray ray, Sphere sp, out float t) {\n    vec3 oc = ray.origin - sp.center;\n    float b = dot(oc, ray.direction);\n    float c = dot(oc, oc) - sp.radius * sp.radius;\n    float disc = b * b - c;\n    if (disc < 0.0) return false;\n    float s = sqrt(disc);\n    // Root selection by the INSIDE test (c < 0), never by a t-threshold: an outside origin\n    // near the surface must NOT fall through to the far root — that skips the entry\n    // interface and fakes an exit from a region the ray never entered (review finding).\n    // The sign of c is trustworthy for spawned origins: the fp-relative offset (≥256 ulps\n    // of |p|) exceeds the discriminant's rounding noise (a few ulps) by ~2 orders — the\n    // margin the six-agent audit derived; shrink FP_UNCERTAINTY_REL and re-derive.\n    t = (c < 0.0) ? (-b + s) : (-b - s);\n    return (t > 0.0);\n}\n\n// Outward surface normal at p (a point on/near the surface).\nvec3 sphere_normal(vec3 p, Sphere sp) {\n    return normalize(p - sp.center);\n}\n\n// The INTERVAL form (impl-plan-sdf-as-shape T2) — entry and exit, not the nearest\n// root: this is what a shape declaring `marchBound` hands its marched intersect, and\n// what a shape bounded BY a sphere gets. Entry is clamped to 0 (an origin inside the\n// sphere enters at once); false = the ray misses entirely. Deliberately a sibling of\n// sphere_intersect rather than a rewrite of it — the closed-form arm's root-selection\n// discipline must not move.\nbool sphere_interval(Ray ray, Sphere sp, out float t0, out float t1) {\n    vec3 oc = ray.origin - sp.center;\n    float b = dot(oc, ray.direction);\n    float c = dot(oc, oc) - sp.radius * sp.radius;\n    float disc = b * b - c;\n    if (disc < 0.0) return false;\n    float s = sqrt(disc);\n    t1 = -b + s;\n    if (t1 <= 0.0) return false;   // the whole sphere is behind the ray (sliver intervals\n                                   // are the marcher's own t_stop guard's job)\n    t0 = max(-b - s, 0.0);\n    return true;\n}\n\n// Marching (`sphere_sdf_intersect`) and the gradient normal (`sphere_sdf_normal`)\n// are GENERATED from sphere_sdf when a program marches this shape — fable-sdf-contract\n// §4 (emitSdfIntersect/emitSdfNormal in geometry/index.ts carry the rules).\n\n// Surface parameterization — the (θ,φ) equirectangular chart from the outward direction.\n// u = longitude ∈ [0,1), v = latitude (v=0 at the +y pole). AXIS-ALIGNED (fable-imagery P1\n// §7.2 v1): the analytic fold dissolves a sphere's rotation (a sphere IS rotation-invariant),\n// so this chart has no authored orientation to inherit — a chart-frame carry is the deferred fix.\nvec2 sphere_uv(vec3 p, Sphere sp) {\n    vec3 d = normalize(p - sp.center);\n    float u = atan(d.z, d.x) / TWO_PI + 0.5;\n    float v = acos(clamp(d.y, -1.0, 1.0)) / PI;\n    return vec2(u, v);\n}\n";
const sphereDescriptor = {
  type: "sphere",
  params: [
    { name: "center", kind: "point", shape: "vec3", required: false, default: [0, 0, 0] },
    { name: "radius", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } }
  ],
  glsl: sphereGLSL,
  provides: { sdf: true, analytic: true },
  // The march bound (impl-plan-sdf-as-shape §2.2): its own analytic form bounds it
  // exactly, so a marched arm is confined to precisely this shape's interval.
  marchBound: "self",
  similarityClosed: true,
  // isotropic: R fixes the canonical center — the fold is total
  uvChart: true,
  // (θ,φ) chart — sphere_uv (fable-imagery P1)
  samplableAsLight: true,
  // §6.2: emissive analytic spheres join the light registry
  bounds(v) {
    const c = v.center ?? [0, 0, 0];
    const r = v.radius;
    return { min: [c[0] - r, c[1] - r, c[2] - r], max: [c[0] + r, c[1] + r, c[2] + r] };
  }
};
const planeGLSL = "// Plane — one primitive, both backends' math (included wholesale when present, §2.12).\n// Convention: the surface dot(p, normal) + offset = 0, normal unit (canonicalPlane\n// normalizes at plan time — the SDF expression is a true distance bound only then).\n// Provides (struct GENERATED from descriptor rows — A1): plane_sdf() (signed distance / containment), plane_intersect(),\n// plane_normal().\n\nfloat plane_sdf(vec3 p, Plane pl) {\n    return dot(p, pl.normal) + pl.offset;\n}\n\n// Intersection with the plane dot(p, normal) + offset = 0 (matches the SDF convention).\n// Floor 0, not an epsilon: a ray_spawn'd origin sits hit.eps off the plane, so its\n// re-root is strictly negative (impl-plan-epsilon-discipline — escape is the offset's job).\nbool plane_intersect(Ray ray, Plane pl, out float t) {\n    float denom = dot(ray.direction, pl.normal);\n    if (abs(denom) < 1e-8) return false;   // ray parallel to the plane\n    t = -(dot(ray.origin, pl.normal) + pl.offset) / denom;\n    return (t > 0.0);\n}\n\n// Outward surface normal — a plane's normal IS its parameter (trivial body, uniform signature).\nvec3 plane_normal(vec3 p, Plane pl) {\n    return pl.normal;\n}\n\n// Marching (`plane_sdf_intersect`) and the gradient normal (`plane_sdf_normal`) are\n// GENERATED from plane_sdf when a program marches this shape — fable-sdf-contract §4.\n// The plane is the UNBOUNDED shape (impl-plan-sdf-as-shape §2.3): it declares no\n// bound, so it is always visited and the caller passes the open interval\n// [near, running nearest] — the generated loop is unchanged by that, it simply\n// never leaves early.\n";
function canonicalPlane(normal, offset = 0) {
  const invLen = 1 / Math.hypot(normal[0], normal[1], normal[2]);
  return {
    normal: [normal[0] * invLen, normal[1] * invLen, normal[2] * invLen],
    offset: offset * invLen
  };
}
const planeDescriptor = {
  type: "plane",
  params: [
    { name: "normal", kind: "direction", shape: "vec3", required: true, constraint: { kind: "min-length", value: 1e-8 } },
    { name: "offset", kind: "length", shape: "number", required: false, default: 0 }
  ],
  glsl: planeGLSL,
  provides: { sdf: true, analytic: true },
  // THE unbounded shape (impl-plan-sdf-as-shape §2.3): a plane has no finite bound to
  // declare, so a marched plane is always visited and marches the open interval. This
  // is the declaration the rule demands — silence would be a compile error.
  marchBound: "unbounded",
  similarityClosed: true,
  // orientation lives in the normal row (coupled fold below)
  // Canonical form: unit normal + rescaled offset (the framework applies this ONCE
  // on every Planner path — the SDF expression is a true distance bound only then).
  canonicalize: (v) => ({ ...v, ...canonicalPlane(v.normal, v.offset) }),
  // (R·n̂, s·d − ⟨t, R·n̂⟩) — the coupled rule, over already-canonical values.
  fold: (v, g) => {
    const n = similarityApplyDirection(g, v.normal);
    const t = g.translation;
    return {
      ...v,
      normal: n,
      offset: g.scale * v.offset - (t[0] * n[0] + t[1] * n[1] + t[2] * n[2])
    };
  }
};
const boxGLSL = "// Box (axis-aligned canonical form — rotation comes from placement: the rigid-residual\n// arm for constant rotations, the frame tier for instanced placements). Both backends'\n// math in one wholesale file (§2.12); placement-fold stage 4 added the analytic pair.\n// Provides (struct GENERATED from descriptor rows — A1): box_sdf() (also the analytic\n// backend's containment query), box_intersect(), box_normal().\n\nfloat box_sdf(vec3 p, Box b) {\n    vec3 d = abs(p - b.center) - b.halfSize;\n    return length(max(d, 0.0)) + min(max(d.x, max(d.y, d.z)), 0.0);\n}\n\n// Nearest intersection strictly ahead of the ray (t > 0) — the slab method. direction is\n// unit; a zero component gives ±inf slab times that min/max resolve (the bvh_aabb_hit\n// convention). The FAR bound is the caller's job (t < hit.t / t < maxDist).\n// Root selection by the INSIDE test (tn < 0 ⇔ origin inside the box), never by a\n// t-threshold: an outside origin near a face must NOT fall through to the exit face —\n// that skips the entry interface and fakes an exit from a region the ray never entered\n// (the sphere_intersect review finding, transcribed). The floor is 0, not an epsilon:\n// self-intersection escape is OWNED by ray_spawn's provenance offset (hit.eps —\n// impl-plan-epsilon-discipline); a floor here deleted real shallow hits (the measured\n// slab-albedo J2 leak — this box IS that witness's geometry).\nbool box_intersect(Ray ray, Box b, out float t) {\n    vec3 inv = 1.0 / ray.direction;\n    vec3 t0 = (b.center - b.halfSize - ray.origin) * inv;\n    vec3 t1 = (b.center + b.halfSize - ray.origin) * inv;\n    vec3 tsm = min(t0, t1), tbg = max(t0, t1);\n    float tn = max(max(tsm.x, tsm.y), tsm.z);\n    float tf = min(min(tbg.x, tbg.y), tbg.z);\n    if (tf < tn) return false;\n    t = (tn < 0.0) ? tf : tn;\n    return t > 0.0;\n}\n\n// Outward surface normal at p (a point on/near the surface): the dominant axis of the\n// unit-cube map — exact on faces, the nearer face at edges/corners.\nvec3 box_normal(vec3 p, Box b) {\n    vec3 q = (p - b.center) / b.halfSize;\n    vec3 a = abs(q);\n    if (a.x >= a.y && a.x >= a.z) return vec3(sign(q.x), 0.0, 0.0);\n    if (a.y >= a.z) return vec3(0.0, sign(q.y), 0.0);\n    return vec3(0.0, 0.0, sign(q.z));\n}\n\n// The INTERVAL form (impl-plan-sdf-as-shape T2) — entry/exit of the slab intersection,\n// the shape a marched arm consumes. Entry clamped to 0; sibling of box_intersect, which\n// stays untouched.\nbool box_interval(Ray ray, Box b, out float t0, out float t1) {\n    vec3 inv = 1.0 / ray.direction;\n    vec3 ta = (b.center - b.halfSize - ray.origin) * inv;\n    vec3 tb = (b.center + b.halfSize - ray.origin) * inv;\n    vec3 tsm = min(ta, tb), tbg = max(ta, tb);\n    float tn = max(max(tsm.x, tsm.y), tsm.z);\n    float tf = min(min(tbg.x, tbg.y), tbg.z);\n    if (tf < tn || tf <= 0.0) return false;   // behind the ray — see sphere_interval\n    t0 = max(tn, 0.0);\n    t1 = tf;\n    return true;\n}\n\n// Marching (`box_sdf_intersect`) and the gradient normal (`box_sdf_normal`) are\n// GENERATED from box_sdf when a program marches this shape — fable-sdf-contract §4.\n";
const boxDescriptor = {
  type: "box",
  params: [
    { name: "center", kind: "point", shape: "vec3", required: false, default: [0, 0, 0] },
    { name: "halfSize", kind: "length", shape: "vec3", required: true, constraint: { kind: "positive" } }
  ],
  glsl: boxGLSL,
  provides: { sdf: true, analytic: true },
  // The march bound (impl-plan-sdf-as-shape §2.2): its own analytic form bounds it
  // exactly, so a marched arm is confined to precisely this shape's interval.
  marchBound: "self",
  similarityClosed: false,
  // axis-aligned canonical form: no row can absorb R (T,s still fold)
  bounds(v) {
    const c = v.center ?? [0, 0, 0];
    const h = v.halfSize;
    return { min: [c[0] - h[0], c[1] - h[1], c[2] - h[2]], max: [c[0] + h[0], c[1] + h[1], c[2] + h[2]] };
  }
};
const quadGLSL = "// Quad (parallelogram, analytic backend only) — corner + u·edge1 + v·edge2, u,v ∈ [0,1].\n// Zero-thickness: it never claims containment in scene_region_at, so it is naturally\n// ONE-SIDED under the region_to emission convention (impl-plan-area-lights pinned\n// deviation). The `normal` FIELD is the precompiled unit cross(edge1, edge2) — the\n// emitting side, the SAME compile-time literal the quad light's sampler bakes (hit side\n// and sample side agree bit-exactly by construction; never recompute it per-fragment).\n// Provides (struct GENERATED from descriptor rows — A1): quad_intersect(), quad_normal().\n\nbool quad_intersect(Ray ray, Quad q, out float t) {\n    float denom = dot(ray.direction, q.normal);\n    if (abs(denom) < 1e-8) return false;                   // parallel to the quad's plane\n    t = dot(q.corner - ray.origin, q.normal) / denom;\n    if (t <= 0.0) return false;   // floor 0: escape is ray_spawn's offset (impl-plan-epsilon-discipline)\n    vec3 local = ray.origin + ray.direction * t - q.corner;  // Euclidean backend\n    // Inside test via the plane's 2x2 Gram system (edges need not be orthogonal).\n    float e11 = dot(q.edge1, q.edge1), e22 = dot(q.edge2, q.edge2), e12 = dot(q.edge1, q.edge2);\n    float d1 = dot(local, q.edge1), d2 = dot(local, q.edge2);\n    float det = e11 * e22 - e12 * e12;                     // > 0 (Validator rejects degenerate)\n    float u = (d1 * e22 - d2 * e12) / det;\n    float v = (d2 * e11 - d1 * e12) / det;\n    return (u >= 0.0 && u <= 1.0 && v >= 0.0 && v <= 1.0);\n}\n\n// The emitting-side normal — stored, never recomputed (see the struct comment).\nvec3 quad_normal(vec3 p, Quad q) {\n    return q.normal;\n}\n\n// Surface parameterization — the natural [0,1]² along the quad's own edges (edge1 = u,\n// edge2 = v). Placement-correct for FREE: the similarity fold carries the quad's orientation\n// in its edge vectors, so no chart frame is needed. Same 2×2 Gram solve as quad_intersect\n// (edges need not be orthogonal).\nvec2 quad_uv(vec3 p, Quad q) {\n    vec3 local = p - q.corner;\n    float e11 = dot(q.edge1, q.edge1), e22 = dot(q.edge2, q.edge2), e12 = dot(q.edge1, q.edge2);\n    float d1 = dot(local, q.edge1), d2 = dot(local, q.edge2);\n    float det = e11 * e22 - e12 * e12;\n    float u = (d1 * e22 - d2 * e12) / det;\n    float v = (d2 * e11 - d1 * e12) / det;\n    return vec2(u, v);\n}\n";
function quadCross(edge1, edge2) {
  return [
    edge1[1] * edge2[2] - edge1[2] * edge2[1],
    edge1[2] * edge2[0] - edge1[0] * edge2[2],
    edge1[0] * edge2[1] - edge1[1] * edge2[0]
  ];
}
function quadNormal(edge1, edge2) {
  const [cx, cy, cz] = quadCross(edge1, edge2);
  const len = Math.hypot(cx, cy, cz);
  return [cx / len, cy / len, cz / len];
}
const quadDescriptor = {
  type: "quad",
  params: [
    { name: "corner", kind: "point", shape: "vec3", required: true },
    { name: "edge1", kind: "vector", shape: "vec3", required: true },
    { name: "edge2", kind: "vector", shape: "vec3", required: true }
  ],
  glsl: quadGLSL,
  provides: { sdf: false, analytic: true },
  similarityClosed: true,
  // orientation lives in the edge vector rows
  uvChart: true,
  // natural [0,1]² along the edges — quad_uv (fable-imagery P1)
  // Zero-thickness: never claims containment in scene_region_at — which is exactly
  // what makes it ONE-SIDED under region_to emission (and why back-face hits need
  // the entering-side probe, audit H2).
  thin: true,
  samplableAsLight: true,
  // §6.2: emissive analytic quads join the light registry
  // Quad.normal — the precompiled emitting side (unit cross is scale-invariant
  // under s>0, so it is never scaled).
  derivedFields: [{ name: "normal", kind: "direction", shape: "vec3" }],
  derivedCtorFields: (v) => [quadNormal(v.edge1, v.edge2)],
  // COUPLED rule (C5): area relates edge1 AND edge2 — a zero cross product is NaN in
  // the normal formatter; near-zero areas make Inf pdfs if emissive. ONE formula
  // (quadCross) with the quad LIGHT's identical rule (both routes, one truth).
  validateValues(v) {
    const c = quadCross(v.edge1, v.edge2);
    return Math.hypot(c[0], c[1], c[2]) < 1e-8 ? ["edges are parallel or near-parallel — area |edge1 × edge2| must be >= 1e-8"] : [];
  },
  // AABB of the four corners: corner, +edge1, +edge2, +edge1+edge2.
  bounds(v) {
    const p = v.corner, e1 = v.edge1, e2 = v.edge2;
    const corners = [p, [p[0] + e1[0], p[1] + e1[1], p[2] + e1[2]], [p[0] + e2[0], p[1] + e2[1], p[2] + e2[2]], [p[0] + e1[0] + e2[0], p[1] + e1[1] + e2[1], p[2] + e1[2] + e2[2]]];
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const q of corners) for (let a = 0; a < 3; a++) {
      if (q[a] < min[a]) min[a] = q[a];
      if (q[a] > max[a]) max[a] = q[a];
    }
    return { min, max };
  }
};
const cylinderGLSL = "// Cylinder (finite, capped, canonical Y-axis — orientation is PLACEMENT, not shape:\n// a tilted cylinder is transform.rotation through the rigid-residual/frame arms,\n// exactly like box). Both backends' math in one wholesale file (§2.12);\n// placement-fold stage 4 added the analytic pair.\n// Provides (struct GENERATED from descriptor rows — A1): cylinder_sdf() (also the\n// analytic backend's containment query), cylinder_intersect(), cylinder_normal().\n\n// Exact signed distance to the capped cylinder (not a bound): correct sign, never\n// overestimates, exact near the surface — full quality for marching, containment,\n// and gradient normals alike.\nfloat cylinder_sdf(vec3 p, Cylinder c) {\n    vec3 q = p - c.center;\n    vec2 d = vec2(length(q.xz) - c.radius, abs(q.y) - c.halfHeight);\n    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));\n}\n\n// Nearest intersection strictly ahead of the ray (t > 0): the capped cylinder as the\n// INTERVAL intersection of the axis slab and the infinite tube — caps and side fall\n// out of one [tn, tf] pair, no per-face candidate juggling. Root selection by the\n// INSIDE test (tn < 0 ⇔ origin inside), the sphere_intersect discipline.\nbool cylinder_intersect(Ray ray, Cylinder c, out float t) {\n    vec3 q = ray.origin - c.center;\n    vec3 d = ray.direction;\n    float tn, tf;\n    if (abs(d.y) > 1e-12) {\n        float ta = (-c.halfHeight - q.y) / d.y;\n        float tb = ( c.halfHeight - q.y) / d.y;\n        tn = min(ta, tb); tf = max(ta, tb);\n    } else {\n        if (abs(q.y) > c.halfHeight) return false;   // axis-normal ray outside the slab\n        tn = -1.0e30; tf = 1.0e30;\n    }\n    float a  = d.x * d.x + d.z * d.z;\n    float bq = q.x * d.x + q.z * d.z;\n    float cc = q.x * q.x + q.z * q.z - c.radius * c.radius;\n    if (a > 1e-12) {\n        float disc = bq * bq - a * cc;\n        if (disc < 0.0) return false;\n        float s = sqrt(disc);\n        tn = max(tn, (-bq - s) / a);\n        tf = min(tf, (-bq + s) / a);\n        if (tf < tn) return false;\n    } else if (cc > 0.0) {\n        return false;   // axis-parallel ray outside the tube\n    }\n    t = (tn < 0.0) ? tf : tn;\n    return t > 0.0;   // floor 0: escape is ray_spawn's offset (impl-plan-epsilon-discipline)\n}\n\n// Outward surface normal at p (a point on/near the surface): the smaller surface\n// residual picks the face — exact on caps and side, the nearer face at the rim.\nvec3 cylinder_normal(vec3 p, Cylinder c) {\n    vec3 q = p - c.center;\n    float dy = c.halfHeight - abs(q.y);\n    float dr = c.radius - length(q.xz);\n    if (dy < dr) return vec3(0.0, sign(q.y), 0.0);\n    return normalize(vec3(q.x, 0.0, q.z));\n}\n\n// The INTERVAL form (impl-plan-sdf-as-shape T2) — the slab ∩ tube interval that\n// cylinder_intersect already computes internally, exposed as entry/exit for a marched\n// arm. Entry clamped to 0; cylinder_intersect stays untouched.\nbool cylinder_interval(Ray ray, Cylinder c, out float t0, out float t1) {\n    vec3 q = ray.origin - c.center;\n    vec3 d = ray.direction;\n    float tn, tf;\n    if (abs(d.y) > 1e-12) {\n        float ta = (-c.halfHeight - q.y) / d.y;\n        float tb = ( c.halfHeight - q.y) / d.y;\n        tn = min(ta, tb); tf = max(ta, tb);\n    } else {\n        if (abs(q.y) > c.halfHeight) return false;\n        tn = -1.0e30; tf = 1.0e30;\n    }\n    float a  = d.x * d.x + d.z * d.z;\n    float bq = q.x * d.x + q.z * d.z;\n    float cc = q.x * q.x + q.z * q.z - c.radius * c.radius;\n    if (a > 1e-12) {\n        float disc = bq * bq - a * cc;\n        if (disc < 0.0) return false;\n        float s = sqrt(disc);\n        tn = max(tn, (-bq - s) / a);\n        tf = min(tf, (-bq + s) / a);\n    } else if (cc > 0.0) {\n        return false;\n    }\n    if (tf < tn || tf <= 0.0) return false;   // behind the ray — see sphere_interval\n    t0 = max(tn, 0.0);\n    t1 = tf;\n    return true;\n}\n\n// Marching (`cylinder_sdf_intersect`) and the gradient normal (`cylinder_sdf_normal`)\n// are GENERATED from cylinder_sdf when a program marches this shape — fable-sdf-contract §4.\n";
const cylinderDescriptor = {
  type: "cylinder",
  params: [
    { name: "center", kind: "point", shape: "vec3", required: false, default: [0, 0, 0] },
    { name: "radius", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } },
    { name: "halfHeight", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } }
  ],
  glsl: cylinderGLSL,
  provides: { sdf: true, analytic: true },
  // The march bound (impl-plan-sdf-as-shape §2.2): its own analytic form bounds it
  // exactly, so a marched arm is confined to precisely this shape's interval.
  marchBound: "self",
  similarityClosed: false,
  // canonical y-axis, no axis row (orientation-is-placement): R cannot fold
  bounds(v) {
    const c = v.center ?? [0, 0, 0];
    const r = v.radius, h = v.halfHeight;
    return { min: [c[0] - r, c[1] - h, c[2] - r], max: [c[0] + r, c[1] + h, c[2] + r] };
  }
};
const diskGLSL = "// Disk (flat circular, ZERO-THICKNESS, analytic backend only) — center + unit normal +\n// radius. Included wholesale when present (§2.12). Second tenant of the thin machinery\n// (quad's sibling): never claims containment, one-sided under region_to emission,\n// back-face hits probe the entering side (audit H2).\n// The `normal` is a canonical UNIT parameter (descriptor canonicalize — framework-applied\n// once; the disk light's sampler shares the SAME normalized value, the one-sided pin).\n// Transcribed from pbrt-v4 Disks: plane intersection + squared-radial test, no quadratic.\n// Provides (struct GENERATED from descriptor rows — A1): disk_intersect(), disk_normal().\n\nbool disk_intersect(Ray ray, Disk d, out float t) {\n    float denom = dot(ray.direction, d.normal);\n    if (abs(denom) < 1e-8) return false;                   // parallel to the disk's plane\n    t = dot(d.center - ray.origin, d.normal) / denom;\n    if (t <= 0.0) return false;   // floor 0: escape is ray_spawn's offset (impl-plan-epsilon-discipline)\n    vec3 local = ray.origin + ray.direction * t - d.center;  // ~in-plane (O(t·ulp) residual,\n    return dot(local, local) <= d.radius * d.radius;         //  same class as quad's Gram solve)\n}\n\n// The emitting-side normal — stored, unit by canonicalization (never recompute).\nvec3 disk_normal(vec3 p, Disk d) {\n    return d.normal;\n}\n\n// Surface parameterization — polar (r/R, θ/2π) in the disk's plane. The RADIAL coordinate is\n// orientation-free; the ANGULAR reference comes from build_basis(normal) (fable-imagery P1\n// §7.2 v1): the fold dissolves the disk's in-plane rotation, so θ=0 is a derived direction,\n// not an authored one — the chart-frame carry is the deferred fix.\nvec2 disk_uv(vec3 p, Disk d) {\n    vec3 local = p - d.center;\n    vec3 t, b;\n    build_basis(d.normal, t, b);\n    float r = length(local) / d.radius;\n    float theta = atan(dot(local, b), dot(local, t)) / TWO_PI + 0.5;\n    return vec2(r, theta);\n}\n";
function unitVec3(v) {
  const invLen = 1 / Math.hypot(v[0], v[1], v[2]);
  return [v[0] * invLen, v[1] * invLen, v[2] * invLen];
}
const diskDescriptor = {
  type: "disk",
  params: [
    { name: "center", kind: "point", shape: "vec3", required: false, default: [0, 0, 0] },
    { name: "radius", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } },
    // bounds() below reads center+radius
    // A flat (+Y) disk is a sensible disk — normal defaults rather than requires
    // (plane's normal stays required: it IS the plane's identity).
    { name: "normal", kind: "direction", shape: "vec3", required: false, default: [0, 1, 0], constraint: { kind: "min-length", value: 1e-8 } }
  ],
  glsl: diskGLSL,
  provides: { sdf: false, analytic: true },
  similarityClosed: true,
  // orientation lives in the normal row; rotation about it is a symmetry
  uvChart: true,
  // polar (r/R, θ/2π) — disk_uv (fable-imagery P1)
  // Zero-thickness (the dichotomy: no sdf ⇒ thin): never claims containment, so it
  // is one-sided under region_to emission; back-face hits probe the entering side.
  thin: true,
  samplableAsLight: true,
  // §6.2: emissive analytic disks join the light registry
  // Unit normal — framework-applied ONCE per parameter set; folds preserve it
  // (direction kinds transform by R alone).
  canonicalize: (v) => ({ ...v, normal: unitVec3(v.normal) }),
  // Conservative box: the disk lies within radius of its center in every axis.
  bounds(v) {
    const c = v.center ?? [0, 0, 0];
    const r = v.radius;
    return { min: [c[0] - r, c[1] - r, c[2] - r], max: [c[0] + r, c[1] + r, c[2] + r] };
  }
};
const torusGLSL = "// Torus — the ring standing about the canonical Y axis (orientation is PLACEMENT,\n// like box and cylinder). `ringRadius` runs from the centre to the middle of the tube,\n// `tubeRadius` is the tube itself.\n//\n// MARCHED ONLY. A torus has a closed form — a quartic — but its roots need a numerically\n// delicate solver, and its field is exact and cheap, so this is the shape that shows what\n// the merge means: nothing here differs from sphere.glsl except which intersect line the\n// generator emits. It is also the first shape whose march bound is a DIFFERENT primitive\n// (a cylinder of radius R+r and half-height r — see torus.ts), which is the interesting\n// half: the marched arm only ever runs inside that cylinder's ray interval.\n// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): torus_sdf(), torus_uv().\n\n// Exact signed distance: the distance in the (radial, axial) half-plane from the tube's\n// circular cross-section — the standard revolution form, correct sign, never overestimating.\nfloat torus_sdf(vec3 p, Torus t) {\n    vec2 c = vec2(length(p.xz) - t.ringRadius, p.y);\n    return length(c) - t.tubeRadius;\n}\n\n// Marching (`torus_sdf_intersect`) and the gradient normal (`torus_sdf_normal`) are\n// GENERATED from torus_sdf when a program marches this shape — fable-sdf-contract §4.\n\n// Surface parameterization — the torus's OWN two angles, which is the whole appeal of\n// charting one: u runs around the ring, v around the tube. Both in [0,1).\nvec2 torus_uv(vec3 p, Torus t) {\n    float u = atan(p.z, p.x) / TWO_PI + 0.5;\n    float v = atan(p.y, length(p.xz) - t.ringRadius) / TWO_PI + 0.5;\n    return vec2(u, v);\n}\n";
const torusDescriptor = {
  type: "torus",
  // CANONICAL (fable-sdf-contract §2): origin-centred, ring about Y — position and
  // orientation are placement's alone, so there is no center row and no bounds()
  // (the AABB derives from the marchBound cylinder).
  params: [
    { name: "ringRadius", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } },
    { name: "tubeRadius", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } }
  ],
  glsl: torusGLSL,
  provides: { sdf: true, analytic: false },
  // The bound: a cylinder of radius R+r and half-height r, which is the TIGHT one —
  // the torus touches it on the rim and on both flat faces (the "bound is reached"
  // half of the containment test). A sphere of radius R+r would also be legal and
  // rotation-invariant, but it is mostly empty: the marched arm would run over a
  // long interval of nothing on every grazing ray.
  marchBound: {
    type: "cylinder",
    values: (v) => ({
      radius: v.ringRadius + v.tubeRadius,
      halfHeight: v.tubeRadius
    })
  },
  // The canonical ring axis is Y: no row can absorb a rotation (s still folds).
  similarityClosed: false,
  uvChart: true,
  // (ring, tube) angles — torus_uv
  // A ring whose tube is thicker than its radius is a solid blob with a self-
  // intersecting cross-section — the field stops being the distance to a torus.
  validateValues(v) {
    return v.tubeRadius >= v.ringRadius ? [`torus: tubeRadius (${v.tubeRadius}) must be smaller than ringRadius (${v.ringRadius}) — the tube would swallow the hole`] : [];
  }
};
const bottleGLSL = "// Bottle — a rounded-cylinder body and neck, smooth-unioned, hollowed to a glass shell\n// and chopped open at the lip, with a punt dimple pushed up into the base.\n//\n// The point of having it here: it is the first occupant that is a CONSTRUCTION rather\n// than a formula — five operators over two primitives — and it costs the compiler\n// exactly what a sphere costs. Everything it needs is in this file, prefixed and\n// file-private, exactly like the vendored knob's helpers: a shape's internal maths is\n// its own business. (Composing shapes at the SCENE level is a different question, and\n// a deliberately open one — nothing here anticipates it.)\n//\n// Fill it with a dielectric and the interior-marching path (|d| stepping, region\n// classification) is what renders the glass.\n//\n// The local frame: origin at the CENTRE of the body cylinder, +Y up the neck. So the\n// body spans y ∈ [−baseHeight, +baseHeight] and the neck sits on top of it — see\n// bottle.ts, whose bound is derived from exactly these extents.\n// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): bottle_sdf().\n\n// ---- the operators this shape is built from (file-private) ------------------\n// All three are 1-Lipschitz in 1-Lipschitz operands, which is what keeps the composed\n// field safe to march: a 1-Lipschitz function vanishing on the surface can never\n// OVERESTIMATE the distance to it (moving to the nearest zero changes the value by at\n// most the distance travelled). For the quadratic smooth union that holds because its\n// gradient is a convex combination of its operands' — ∂/∂a = 1−u, ∂/∂b = u with\n// u = ½(k−|a−b|)/k ∈ [0, ½].\n//\n// Blends do move the SURFACE: a smooth union is up to k/4 LARGER than the hard one, a\n// smooth intersection up to k/4 smaller. bottle.ts pays that k/4 in the bound.\n\nfloat bottle_smooth_union(float a, float b, float k) {\n    float h = max(k - abs(a - b), 0.0);\n    return min(a, b) - 0.25 * h * h / k;\n}\n\nfloat bottle_smooth_intersect(float a, float b, float k) {\n    return -bottle_smooth_union(-a, -b, k);\n}\n\n// Rounded capped cylinder about the canonical Y axis. The fillet is inset from BOTH the\n// radius and the half-height, so the extents are exactly (radius, halfHeight) whatever\n// `rounded` is — the other convention (inset radially, added axially) would make every\n// derived bound rounded-dependent in one axis only. Requires rounded ≤ min(radius,\n// halfHeight), which bottle.ts checks.\nfloat bottle_cylinder(vec3 p, float radius, float halfHeight, float rounded) {\n    vec2 q = vec2(length(p.xz), p.y);\n    vec2 w = abs(q) - vec2(radius - rounded, halfHeight - rounded);\n    return min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - rounded;\n}\n\n// ---- the shape --------------------------------------------------------------\n\n// The SOLID profile, before hollowing — the shared source for the shell and (later, if\n// a liquid region wants it) the cavity, so the two can never drift.\nfloat bottle_solid(vec3 q, Bottle b) {\n    float body = bottle_cylinder(q, b.baseRadius, b.baseHeight, b.rounded);\n    vec3 qn = q - vec3(0.0, b.baseHeight + b.neckHeight, 0.0);\n    float neck = bottle_cylinder(qn, b.neckRadius, b.neckHeight, b.rounded);\n    float solid = bottle_smooth_union(body, neck, b.smoothJoin);\n    if (b.punt > 0.0) {\n        // The dimple: a sphere pushed up into the underside of the body.\n        float dimple = length(q + vec3(0.0, b.baseHeight, 0.0)) - b.punt;\n        solid = bottle_smooth_intersect(solid, -dimple, b.smoothJoin);\n    }\n    return solid;\n}\n\n// The glass SHELL: the solid hollowed to a wall of `thickness` (|d| − t, the onion),\n// neck chopped open a third of a neck-height above the lip joint. Both the chop and the\n// punt SHRINK the solid — a smooth intersection can only add to the field — so the\n// extent is the solid's plus the onion's one `thickness` outward, which is what makes\n// bottle.ts's bound derivable.\nfloat bottle_sdf(vec3 p, Bottle b) {\n    float shell = abs(bottle_solid(p, b)) - b.thickness;\n    float top = p.y - (b.baseHeight + b.neckHeight + b.neckHeight / 3.0);\n    return bottle_smooth_intersect(shell, top, b.thickness);\n}\n\n// Marching (`bottle_sdf_intersect`) and the gradient normal (`bottle_sdf_normal`) are\n// GENERATED from bottle_sdf when a program marches this shape — fable-sdf-contract §4.\n// A shell this thin is exactly the case the gradient normal exists for: no face of it\n// has a closed form.\n";
function bottleExtent(v) {
  const baseRadius = v.baseRadius, baseHeight = v.baseHeight;
  const neckHeight = v.neckHeight, thickness = v.thickness;
  const join = v.smoothJoin;
  return {
    radius: baseRadius + thickness + 0.25 * join,
    yTop: baseHeight + neckHeight + neckHeight / 3,
    yBot: -(baseHeight + thickness + 0.25 * join)
  };
}
const bottleDescriptor = {
  type: "bottle",
  // CANONICAL (fable-sdf-contract §2): origin at the body centre; no center row, no
  // bounds() — the AABB derives from the marchBound cylinder, which carries the one
  // asymmetry (the neck's y-offset) in the shape's own frame.
  params: [
    { name: "baseRadius", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } },
    { name: "baseHeight", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } },
    { name: "neckRadius", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } },
    { name: "neckHeight", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } },
    { name: "thickness", kind: "length", shape: "number", required: false, default: 0.03, constraint: { kind: "positive" } },
    { name: "rounded", kind: "length", shape: "number", required: false, default: 0.05, constraint: { kind: "nonnegative" } },
    { name: "smoothJoin", kind: "length", shape: "number", required: false, default: 0.3, constraint: { kind: "positive" } },
    { name: "punt", kind: "length", shape: "number", required: false, default: 0, constraint: { kind: "nonnegative" } }
  ],
  glsl: bottleGLSL,
  provides: { sdf: true, analytic: false },
  // A cylinder about the shape's own axis: the body IS one, so the bound is tight
  // where it matters and loose only over the neck (a cheap, mostly-empty slab).
  marchBound: {
    type: "cylinder",
    values: (v) => {
      const e = bottleExtent(v);
      return {
        center: [0, (e.yTop + e.yBot) / 2, 0],
        radius: e.radius,
        halfHeight: (e.yTop - e.yBot) / 2
      };
    }
  },
  similarityClosed: false,
  // canonical +Y axis: no row absorbs a rotation
  // Coupled rules the separable row constraints cannot state (C5 / the validateValues
  // slot): the fillet is inset from both extents (bottle.glsl's convention), the wall
  // must fit inside the neck, and the neck must be the narrower of the two.
  validateValues(v) {
    const out = [];
    const rounded = v.rounded;
    const neckRadius = v.neckRadius, baseRadius = v.baseRadius;
    const thickness = v.thickness;
    const minExtent = Math.min(baseRadius, v.baseHeight, neckRadius, v.neckHeight);
    if (rounded > minExtent) out.push(`bottle: rounded (${rounded}) exceeds the smallest half-extent (${minExtent}) — the fillet is inset from both, so it cannot be larger`);
    if (thickness >= neckRadius) out.push(`bottle: thickness (${thickness}) must be less than neckRadius (${neckRadius}) — the wall would close the bore`);
    if (neckRadius > baseRadius) out.push(`bottle: neckRadius (${neckRadius}) must not exceed baseRadius (${baseRadius}) — the neck is the narrow end`);
    if (v.punt > 0 && v.punt >= v.baseHeight) out.push(`bottle: punt (${v.punt}) must be less than baseHeight (${v.baseHeight}) — the dimple would push through the shoulder`);
    return out;
  }
};
const knobGLSL = "// Knob — a VENDORED model from NVIDIA's sdf-explorer corpus, and the family's first.\n//\n// VENDORED, NOT OURS. The copyright and licence block below is verbatim and governs the\n// maths under it. This file was chosen deliberately: most of that corpus is CC BY-NC-SA\n// 3.0, and this one is MIT, so it can sit in the library on the same terms as everything\n// else. A CC-licensed model would need its own answer before it lands here.\n//\n// PORTED, minimally, and the port is entirely mechanical:\n//   · every helper is PREFIXED (`knob_sd_sphere`, `knob_rot`, …). The corpus was written\n//     to be compiled ONE MODEL AT A TIME and its helper names collide across files; here\n//     every occupant's file is included wholesale into one program, so the prefix is what\n//     makes a second vendored model possible at all.\n//   · the bare `sdf(vec3)` became `knob_sdf(vec3, Knob)`, reading `radius` off the\n//     struct — the corpus has no placement or scale of its own (position/rotation are\n//     placement's, per the canonical-field rule — fable-sdf-contract §2).\n//   · `pi` (a host global there) became the core PI.\n// Nothing inside the maths was touched, including the vendored file's own smooth\n// operators — a vendored model brings its own vocabulary, and swapping in shared\n// operators would quietly change the model.\n//\n// THE BOUND IS MEASURED, not guessed (knob.ts): the corpus documents no per-model\n// extent, so the field was transcribed to TS and sampled — the same twin the containment\n// vitest runs. That is the recipe every future vendored model follows.\n// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): knob_sdf().\n\n/*******************************************************************************\n * The MIT License (MIT)\n * Copyright (c) 2021, NVIDIA CORPORATION.\n * Permission is hereby granted, free of charge, to any person obtaining a copy of\n * this software and associated documentation files (the \"Software\"), to deal in\n * the Software without restriction, including without limitation the rights to\n * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of\n * the Software, and to permit persons to whom the Software is furnished to do so,\n * subject to the following conditions:\n * The above copyright notice and this permission notice shall be included in all\n * copies or substantial portions of the Software.\n * THE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\n * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS\n * FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR\n * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER\n * IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN\n * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.\n ******************************************************************************/\n\n// ---- helper maths (vendored) ------------------------------------------------\n\nmat3 knob_rot(vec3 axis, float angle) {\n    // http://www.neilmendoza.com/glsl-rotation-about-an-arbitrary-axis/\n    axis = normalize(axis);\n    float s = sin(angle);\n    float c = cos(angle);\n    float oc = 1.0 - c;\n    return mat3(oc*axis.x*axis.x+c,         oc*axis.x*axis.y-axis.z*s,  oc*axis.z*axis.x+axis.y*s,\n                oc*axis.x*axis.y+axis.z*s,  oc*axis.y*axis.y+c,         oc*axis.y*axis.z-axis.x*s,\n                oc*axis.z*axis.x-axis.y*s,  oc*axis.y*axis.z+axis.x*s,  oc*axis.z*axis.z+c);\n}\n\n// distance functions, from https://iquilezles.org/articles/distfunctions/\nfloat knob_sd_sphere(vec3 v, float r) {\n    return length(v) - r;\n}\n\nfloat knob_sd_torus(vec3 p, vec2 t) {\n    vec2 q = vec2(length(p.xz) - t.x, p.y);\n    return length(q) - t.y;\n}\n\nfloat knob_sd_cone(vec3 p, vec2 c) {\n    // c is the sin/cos of the angle\n    float q = length(p.xy);\n    return dot(c, vec2(q, p.z));\n}\n\nfloat knob_sd_capped_cylinder(vec3 p, float h, float r) {\n    vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(h, r);\n    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));\n}\n\nfloat knob_sd_tri_prism(vec3 p, vec2 h) {\n    vec3 q = abs(p);\n    return max(q.z - h.y, max(q.x*0.866025 + p.y*0.5, -p.y) - h.x*0.5);\n}\n\nfloat knob_smooth_union(float d1, float d2, float k) {\n    float h = clamp(0.5 + 0.5*(d2 - d1)/k, 0.0, 1.0);\n    return mix(d2, d1, h) - k*h*(1.0 - h);\n}\n\nfloat knob_ssub(float d1, float d2, float k) {\n    float h = clamp(0.5 - 0.5*(d2 + d1)/k, 0.0, 1.0);\n    return mix(d2, -d1, h) + k*h*(1.0 - h);\n}\n\n// ---- the model (vendored) ---------------------------------------------------\n\nfloat knob_base(vec3 p) {\n    // Intersect two cones\n    float base = knob_smooth_union(knob_sd_cone((p + vec3(0.0, 0.9, 0.0)) * knob_rot(vec3(1.0, 0.0, 0.0), -PI/2.0),\n                                                vec2(PI/3.0, PI/3.0)),\n                                   knob_sd_cone((p - vec3(0.0, 0.9, 0.0)) * knob_rot(vec3(1.0, 0.0, 0.0), PI/2.0),\n                                                vec2(PI/3.0, PI/3.0)),\n                                   0.02);\n    // Bound the base radius\n    base = max(base, knob_sd_capped_cylinder(p, 1.1, 0.25)) * 0.7;\n    // Dig out the center\n    base = max(-knob_sd_capped_cylinder(p, 0.6, 0.3), base);\n    // Cut a slice of the pie\n    base = max(-knob_sd_tri_prism((p + vec3(0.0, 0.0, -1.0)) * knob_rot(vec3(1.0, 0.0, 0.0), PI/2.0), vec2(1.2, 0.3)), base);\n    return base;\n}\n\nfloat knob_shape(vec3 p) {\n    float sphere = knob_sd_sphere(p, 1.0);\n    float cutout = knob_sd_sphere(p - vec3(0.0, 0.5, 0.5), 0.7);\n    float cutout_etch = knob_sd_torus((p - vec3(0.0, 0.2, 0.2)) * knob_rot(vec3(1.0, 0.0, 0.0), -PI/4.0), vec2(1.0, 0.05));\n    float innersphere = knob_sd_sphere(p - vec3(0.0, 0.0, 0.0), 0.75);\n\n    // Cutout sphere\n    float d = knob_ssub(cutout, sphere, 0.1);\n\n    // Add eye, etch the sphere\n    d = min(d, innersphere);\n    d = max(-cutout_etch, d);\n\n    // Add base\n    d = min(knob_ssub(sphere, knob_base(p - vec3(0.0, -0.775, 0.0)), 0.1), d);\n    return d;\n}\n\n// ---- ours: placement + the marched intersect --------------------------------\n\n// `radius` is the model's own unit sphere in world units: the corpus model is authored\n// at radius 1 (its 0.8 internal scale is part of the vendored maths and stays inside).\nfloat knob_sdf(vec3 p, Knob k) {\n    vec3 q = p / k.radius;\n    const float scale = 0.8;\n    return knob_shape(q / scale) * scale * k.radius;\n}\n\n// Marching (`knob_sdf_intersect`) and the gradient normal (`knob_sdf_normal`) are\n// GENERATED from knob_sdf when a program marches this shape — fable-sdf-contract §4.\n";
const KNOB_RADIAL = 0.88;
const KNOB_TOP = 0.8;
const KNOB_BOTTOM = -0.86;
const knobDescriptor = {
  type: "knob",
  // CANONICAL (fable-sdf-contract §2): origin at the model's unit-sphere centre; no
  // center row, no bounds() — the AABB derives from the marchBound cylinder.
  params: [
    { name: "radius", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } }
  ],
  glsl: knobGLSL,
  provides: { sdf: true, analytic: false },
  // A solid of revolution (bar the pie-slice cut in the base), so a cylinder is the
  // natural bound: it is 3.4× tighter than the sphere the corpus's own scenes use
  // (which would need radius 1.20 — the corner of the base disc, not the top of the ball).
  marchBound: {
    type: "cylinder",
    values: (v) => {
      const r = v.radius;
      return {
        center: [0, r * (KNOB_TOP + KNOB_BOTTOM) / 2, 0],
        radius: r * KNOB_RADIAL,
        halfHeight: r * (KNOB_TOP - KNOB_BOTTOM) / 2
      };
    }
  },
  similarityClosed: false
  // the model has a canonical axis and a canonical facing
};
const mengerGLSL = "// Menger sponge — IQ's classic, as an ordinary occupant. `size` is the half-extent of\n// the enclosing cube (the sponge is that cube, carved down).\n//\n// The construction is subtractive, which is what makes it cheap: start with a box, then\n// at each scale fold space into a 3×3×3 cell (`mod(q·s, 2) − 1`) and MAX out a cross of\n// three square tubes. Each iteration triples s, so the holes get three times finer.\n// Seven levels is past the point where more resolves on screen at ordinary framing.\n//\n// SUBTRACTIVE ⇒ THE BOUND IS FREE, the same argument the eroded shapes make: max() only\n// raises the field, so the sponge never leaves its cube and `marchBound` is that cube\n// exactly (menger.ts). The reference library bounded it with a sphere of radius 1.9·size\n// — 6× the volume, all of it empty corner.\n// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): menger_sdf().\n\n// The cheap max-form box the sponge's own iteration is tuned around (file-private).\n// NOT box_sdf: that one is exact, this one underestimates outside the box — legal under\n// the sdf clauses (never overestimates), and the DE's tuning assumes it.\nfloat menger_cell_box(vec3 p, vec3 b) {\n    vec3 d = abs(p) - b;\n    return min(max(d.x, max(d.y, d.z)), length(max(d, 0.0)));\n}\n\nfloat menger_sdf(vec3 p, Menger m) {\n    vec3 q = p / m.size;\n    float d = menger_cell_box(q, vec3(1.0));\n    float s = 1.0;\n    for (int i = 0; i < int(m.iterations); i++) {\n        vec3 a = mod(q * s, 2.0) - 1.0;\n        s *= 3.0;\n        vec3 r = abs(1.0 - 3.0 * abs(a));\n        // the cross of three square tubes carved out of this cell\n        float da = max(r.x, r.y);\n        float db = max(r.y, r.z);\n        float dc = max(r.z, r.x);\n        d = max(d, (min(da, min(db, dc)) - 1.0) / s);\n    }\n    return m.size * d;   // back to world units — a field in q-space is a distance in q-space\n}\n\n// Marching (`menger_sdf_intersect`) and the gradient normal (`menger_sdf_normal`) are\n// GENERATED from menger_sdf when a program marches this shape — fable-sdf-contract §4.\n// The sponge is flat-faced everywhere, so the gradient taps read a face normal except\n// exactly on an edge.\n";
const mengerDescriptor = {
  type: "menger",
  // CANONICAL (fable-sdf-contract §2): origin-centred; no center row, no bounds()
  // (the AABB derives from the marchBound cube).
  params: [
    // Half-extent of the enclosing cube (the sponge spans [−size, size]³).
    { name: "size", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } },
    { name: "iterations", kind: "scalar", shape: "number", required: false, default: 5, constraint: { kind: "positive" } }
  ],
  glsl: mengerGLSL,
  provides: { sdf: true, analytic: false },
  marchBound: {
    type: "box",
    values: (v) => ({ halfSize: [v.size, v.size, v.size] })
  },
  similarityClosed: false,
  // the 3×3×3 fold has canonical axes: no row absorbs R
  // Each level triples the frequency, so the cost is linear in iterations while the
  // feature size falls as 3⁻ⁿ. Past ~7 the finest tubes are far below a pixel at any
  // sane framing and the marcher just burns steps resolving them.
  validateValues(v) {
    const n = v.iterations;
    return !Number.isInteger(n) || n < 1 || n > 8 ? [`menger: iterations (${n}) must be a whole number in 1…8 — level n has feature size 3⁻ⁿ, and past 8 that is far below a pixel`] : [];
  }
};
const apollonianGLSL = "// Apollonian gasket — the sphere-inversion IFS (evilryu/mla lineage), wrapped in an\n// outer inversion that maps the space-filling gasket to a bounded object. `morph` is the\n// inversion radius² that deforms it (~0.8…1.5; 1.2 is the classic still).\n//\n// WHY THIS SHAPE HAS A `thickness` ROW, which is the one real decision in the port. The\n// gasket's limit set has EMPTY INTERIOR — the distance estimate is ≥ 0 everywhere and\n// reaches 0 only ON the fractal (measured: zero negative samples over a 200³ grid). A\n// marcher still renders it, because acceptance is `d < march_epsilon(t)` — but then the\n// SHAPE IS A FUNCTION OF THE MARCHER'S TOLERANCE: change MARCH_EPSILON, or just look\n// from further away (the epsilon grows with t), and the object thickens. That is exactly\n// the class of accident this codebase legislates away elsewhere (the heterogeneous\n// medium IS min(σ, majorant), with the clamp emitted in the lookup — fable-heterogeneous\n// -media). So the object here is DECLARED to be the ε-neighbourhood of the limit set:\n// `thickness` is that ε, authored in world units, and the field is a true signed\n// distance to it with a genuine interior. A dielectric apollonian is then meaningful,\n// containment works, and the picture no longer moves when the tolerance does.\n//\n// Subtracting a constant keeps the estimate conservative: if f ≤ dist(p, Z) then for p\n// outside the thickened set, dist(p, Z_t) = dist(p, Z) − t ≥ f − t. Never overestimates.\n//\n// Deferred: the ORBIT TRAP. The reference exposes min(|p|, |p|²) over the orbit as\n// colouring data, which wants a per-shape data channel this repo does not have yet\n// (Hit.uv is a surface chart, and an orbit trap is not one — faking it there would be\n// the kind of magic fable-imagery P2 explicitly refused).\n// Provides (struct + march/normal GENERATED — A1, fable-sdf-contract §4): apollonian_sdf().\n\n// The core gasket: fold into ±1 cells, invert in a sphere of radius² `morph`, and\n// accumulate the conformal scale — the estimate is the folded distance divided by it.\nfloat apollonian_gasket(vec3 p, float morph, int iterations) {\n    float scale = 1.0;\n    for (int i = 0; i < iterations; i++) {\n        p -= 2.0 * round(0.5 * p);\n        float p2 = dot(p, p);\n        float k = morph / max(p2, 1e-12);\n        p *= k;\n        scale *= k;\n    }\n    float res = min(abs(p.z) + abs(p.x), min(abs(p.x) + abs(p.y), abs(p.y) + abs(p.z)));\n    return res / scale;\n}\n\nfloat apollonian_sdf(vec3 p, Apollonian a) {\n    vec3 q = p / a.size;\n    // The outer inversion. Its POLE is the local origin, where the gasket genuinely\n    // accumulates (the origin is the pre-image of infinity, and the gasket fills space\n    // there) — so the field going to zero at q = 0 is the shape, not an artifact. The\n    // guard is only against the division itself.\n    float s = 4.0 / max(dot(q, q), 1e-12);\n    float d = 0.25 * apollonian_gasket(q * s + vec3(1.0), a.morph, int(a.iterations)) / s;\n    return a.size * d - a.thickness;\n}\n\n// Marching (`apollonian_sdf_intersect`) and the gradient normal (`apollonian_sdf_normal`)\n// are GENERATED from apollonian_sdf when a program marches this shape — fable-sdf-contract\n// §4. This is the shape that leans on the step budget hardest: a distance ESTIMATE\n// underestimates, so approach near the limit set is geometric rather than quadratic and\n// the step count is the real cost.\n";
const apollonianExtent = (v) => v.size * (1.6 + 0.8 * v.morph) + v.thickness;
const apollonianDescriptor = {
  type: "apollonian",
  // CANONICAL (fable-sdf-contract §2): origin-centred; no center row, no bounds()
  // (the AABB derives from the marchBound cube).
  params: [
    { name: "size", kind: "length", shape: "number", required: true, constraint: { kind: "positive" } },
    // The inversion radius² — the morph dial. 1.2 is the classic still.
    { name: "morph", kind: "scalar", shape: "number", required: false, default: 1.2, constraint: { kind: "positive" } },
    // The declared ε-neighbourhood of the limit set (apollonian.glsl's header): what
    // makes this a solid with an interior rather than a picture of the marcher's
    // tolerance. A world length, so it scales with a driven placement like `size`.
    { name: "thickness", kind: "length", shape: "number", required: false, default: 0.012, constraint: { kind: "positive" } },
    { name: "iterations", kind: "scalar", shape: "number", required: false, default: 8, constraint: { kind: "positive" } }
  ],
  glsl: apollonianGLSL,
  provides: { sdf: true, analytic: false },
  marchBound: {
    type: "box",
    values: (v) => {
      const h = apollonianExtent(v);
      return { halfSize: [h, h, h] };
    }
  },
  similarityClosed: false,
  // the ±1 cell fold has canonical axes
  // `morph` outside the fitted band would walk the shape out of its bound (the extent
  // grows roughly linearly in it) — rejected rather than silently clipped. Iterations
  // past ~12 add structure below any sane thickness and only cost march steps.
  validateValues(v) {
    const out = [];
    const morph = v.morph, n = v.iterations;
    if (morph < 0.7 || morph > 1.5) out.push(`apollonian: morph (${morph}) must be in 0.7…1.5 — the bound fit (apollonian.ts) is measured over that band, and outside it the gasket grows past its own envelope`);
    if (!Number.isInteger(n) || n < 1 || n > 12) out.push(`apollonian: iterations (${n}) must be a whole number in 1…12`);
    return out;
  }
};
const PRIMITIVES = {
  sphere: sphereDescriptor,
  plane: planeDescriptor,
  box: boxDescriptor,
  quad: quadDescriptor,
  cylinder: cylinderDescriptor,
  disk: diskDescriptor,
  torus: torusDescriptor,
  bottle: bottleDescriptor,
  knob: knobDescriptor,
  menger: mengerDescriptor,
  apollonian: apollonianDescriptor
};
function primitive(type) {
  const d = PRIMITIVES[type];
  if (!d) throw new Error(`geometry: primitive '${type}' has no descriptor (Planner/Validator should have rejected it)`);
  return d;
}
function resolvePrimitiveValues(d, values) {
  const out = { ...values };
  for (const f of d.params) {
    if (out[f.name] === void 0 && f.default !== void 0) out[f.name] = f.default;
  }
  return out;
}
function derivedFold(d, v, g) {
  const out = { ...v };
  for (const f of d.params) {
    const value = v[f.name];
    if (value === void 0) continue;
    switch (f.kind) {
      case "point":
        out[f.name] = similarityApplyPoint(g, value);
        break;
      case "vector":
        out[f.name] = similarityApplyVector(g, value);
        break;
      case "direction":
        out[f.name] = similarityApplyDirection(g, value);
        break;
      case "length":
        out[f.name] = Array.isArray(value) ? value.map((x) => g.scale * x) : g.scale * value;
        break;
      case "angle":
      case "scalar":
        break;
      // similarity-invariant: no rotation or scale changes an angle or a ratio
      case "area":
        out[f.name] = g.scale * g.scale * value;
        break;
    }
  }
  return out;
}
function foldsTranslation(d) {
  return d.fold !== void 0 || d.params.some((p) => p.kind === "point");
}
function foldPlacementIntoParameters(type, parameters, g) {
  const d = primitive(type);
  if (!d.similarityClosed && !isIdentityRotation(g.rotation)) {
    throw new Error(`geometry: '${type}' is not similarityClosed — a rotated placement cannot fold into its parameters (route through classifyPlacement)`);
  }
  if (!foldsTranslation(d) && !isIdentityTranslation(g.translation)) {
    throw new Error(`geometry: '${type}' is CANONICAL (no position row — fable-sdf-contract §2) — a translated placement cannot fold into its parameters (route through classifyPlacement)`);
  }
  const resolved = resolvePrimitiveValues(d, parameters);
  const canonical = d.canonicalize !== void 0 ? d.canonicalize(resolved) : resolved;
  return d.fold ? d.fold(canonical, g) : derivedFold(d, canonical, g);
}
export {
  PRIMITIVES as P,
  foldPlacementIntoParameters as f
};
