float halfspace_sdf(Point p, Halfspace s) {
    return h3_plane_distance(dot(p.xyz, s.normal) * cosh(s.offset) + h3_time(p) * sinh(s.offset));
}
