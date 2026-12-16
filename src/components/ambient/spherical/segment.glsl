// An endpoint alone loses the choice of arc. Carry the initial tangent
// and the oriented travel length through the normal offset.
GeodesicSegment ambient_shadow_segment(Hit hit, Direction wi, float travel) {
    Ray ray = ray_spawn(hit, wi);
    Point target = ambient_geodesic(hit.p, wi, travel);
    float arc = s3_aim_arc(ray.origin, target, travel, hit.eps, ray.direction);
    return GeodesicSegment(ray, arc);
}
