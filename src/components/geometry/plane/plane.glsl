// Plane — zero-thickness infinite sheet dot(p, normal) + offset = 0 (unit normal).
// Thin surface: analytic intersection only, never claims a 3D interior region
// (use `halfspace` for a solid semi-infinite volume such as a water surface).
// Provides (struct GENERATED from descriptor rows): plane_intersect(), plane_normal().

// Intersection with the plane dot(p, normal) + offset = 0.
// Floor 0, not an epsilon: a ray_spawn'd origin sits hit.eps off the plane, so its
// re-root is strictly negative (escape is the offset's job).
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
