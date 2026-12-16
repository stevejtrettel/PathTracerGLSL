float cylinder_sdf(Point p, Cylinder s) {
    vec3 v = h3_relative(s.center, p);
    float cap = abs(v.y) * cosh(s.halfHeight) - h3_time(v) * sinh(s.halfHeight);
    return max(h3_plane_distance(cap), asinh(length(v.xz)) - s.radius);
}
