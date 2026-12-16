// Escape along the geometric normal, then aim at the fixed sample.
// Share the single length calculation between the aim and far bound.
GeodesicSegment ambient_shadow_segment(Hit hit, Direction wi, float travel) {
    Point light_p = ambient_geodesic(hit.p, wi, travel);
    Ray shadow_ray = ray_spawn(hit, wi);
    vec3 sd = light_p - shadow_ray.origin;
    float sdist = length(sd);
    shadow_ray.direction = sd / sdist;
    return GeodesicSegment(shadow_ray, sdist);
}

GeodesicSegment ambient_target_segment(Ray ray, Point target) {
    return GeodesicSegment(ray, ambient_distance(ray.origin, target));
}
