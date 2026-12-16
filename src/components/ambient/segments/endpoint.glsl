// For null crossings in spaces with a unique connection, keep the original
// target across every escape. Subtracting hit.t would lose the offset at
// each boundary and could put the emitter inside the visibility interval.
struct GeodesicSegment {
    Ray ray;
    float distance;
    Point target;
};

GeodesicSegment ambient_target_segment(Ray ray, Point target) {
    return GeodesicSegment(ray, ambient_distance(ray.origin, target), target);
}

GeodesicSegment ambient_medium_segment(Ray ray, float travel) {
    return ambient_target_segment(ray, ambient_geodesic(ray.origin, ray.direction, travel));
}

GeodesicSegment ambient_aim_segment(Hit hit, Direction wi, Point target) {
    Ray ray = ray_spawn(hit, wi);
    ray.direction = ambient_direction_to(ray.origin, target);
    return ambient_target_segment(ray, target);
}

GeodesicSegment ambient_shadow_segment(Hit hit, Direction wi, float travel) {
    return ambient_aim_segment(hit, wi, ambient_geodesic(hit.p, wi, travel));
}

GeodesicSegment ambient_resume_segment(GeodesicSegment segment, Hit h) {
    return ambient_aim_segment(h, ray_tangent_at(segment.ray, h.p), segment.target);
}
