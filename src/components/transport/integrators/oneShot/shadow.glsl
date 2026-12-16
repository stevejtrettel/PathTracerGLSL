// A finite, opaque visibility test. Re-aim after the origin escape so that
// the endpoint stays on the light, even for a grazing ray.
bool blocked_to(Hit hit, Point target) {
    if (ambient_distance(hit.p, target) <= hit.eps) return false;
    Direction wi = ambient_direction_to(hit.p, target);
    if (ambient_dot(wi, hit.ng, hit.p) <= 0.0) return true;
    Ray shadow = ray_spawn(hit, wi);
    float extent = ambient_distance(shadow.origin, target);
    if (extent <= hit.eps) return false;
    shadow.direction = ambient_direction_to(shadow.origin, target);
    return scene_intersect_any(shadow, extent);
}
