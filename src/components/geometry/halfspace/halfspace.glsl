// Halfspace — solid semi-infinite volume { p : dot(p, normal) + offset <= 0 }.
// Unit normal (canonicalPlane normalizes at plan time so the SDF is a true distance).
// Provides (struct GENERATED from descriptor rows): halfspace_sdf(), halfspace_intersect(),
// halfspace_normal().

float halfspace_sdf(vec3 p, Halfspace hs) {
    return dot(p, hs.normal) + hs.offset;
}

// Analytic intersection with the boundary plane dot(p, normal) + offset = 0.
// Floor 0, not an epsilon: a ray_spawn'd origin sits hit.eps off the surface, so its
// re-root is strictly negative (escape is the offset's job).
bool halfspace_intersect(Ray ray, Halfspace hs, out float t) {
    float denom = dot(ray.direction, hs.normal);
    if (abs(denom) < 1e-8) return false;   // ray parallel to the boundary
    t = -(dot(ray.origin, hs.normal) + hs.offset) / denom;
    return (t > 0.0);
}

// Outward surface normal (points toward the exterior dot(p, normal) + offset > 0).
vec3 halfspace_normal(vec3 p, Halfspace hs) {
    return hs.normal;
}
