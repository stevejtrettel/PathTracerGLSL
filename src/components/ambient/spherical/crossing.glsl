// Keep the sampled point across every offset, including crossings
// near a focus where the tangent is more reliable than the target.
struct GeodesicSegment {
    Ray ray;
    float distance;
    Point target;
};

GeodesicSegment ambient_medium_segment(Ray ray, float travel) {
    Point target = ambient_geodesic(ray.origin, ray.direction, travel);
    return GeodesicSegment(ray, travel, target);
}

GeodesicSegment s3_escape_segment(Hit hit, Direction wi, float travel, Point target) {
    Ray ray = ray_spawn(hit, wi);
    float arc = s3_aim_arc(ray.origin, target, travel, hit.eps, ray.direction);
    return GeodesicSegment(ray, arc, target);
}

GeodesicSegment ambient_shadow_segment(Hit hit, Direction wi, float travel) {
    return s3_escape_segment(hit, wi, travel, ambient_geodesic(hit.p, wi, travel));
}

GeodesicSegment ambient_resume_segment(GeodesicSegment segment, Hit h) {
    // A long connection can become short during the walk. Choose the
    // branch anew at this crossing, then measure from the escaped origin.
    Direction wi = ray_tangent_at(segment.ray, h.p);
    return s3_escape_segment(h, wi, segment.distance - h.t, segment.target);
}
