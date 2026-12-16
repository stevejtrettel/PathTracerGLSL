float halfspace_sdf(Point p, Halfspace s) {
    return asinh(dot(p.xyz, s.normal) * cosh(s.offset) + h3_time(p) * sinh(s.offset));
}
