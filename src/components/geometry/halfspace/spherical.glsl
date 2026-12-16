float halfspace_sdf(Point p, Halfspace s) {
    return asin(clamp(dot(p.xyz, s.normal) * cos(s.offset) + p.w * sin(s.offset), -1.0, 1.0));
}
