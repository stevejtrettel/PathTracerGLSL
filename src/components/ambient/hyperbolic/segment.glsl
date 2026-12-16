// The relative vector points at the unique target in the escaped frame.
// Its length is sinh of the remaining geodesic distance.
GeodesicSegment ambient_shadow_segment(Hit hit, Direction wi, float travel) {
    Point light_p = ambient_geodesic(hit.p, wi, travel);
    Ray shadow_ray = ray_spawn(hit, wi);
    vec3 sd = h3_relative(shadow_ray.origin, light_p);
    float sdist = asinh(length(sd));
    shadow_ray.direction = normalize(sd);
    return GeodesicSegment(shadow_ray, sdist);
}
