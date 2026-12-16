float box_sdf(Point p, Box s) {
    vec3 v = h3_relative(s.center, p);
    // Intersection of six geodesic half-spaces. Conservative at edges.
    vec3 a = abs(v) * cosh(s.halfSize) - h3_time(v) * sinh(s.halfSize);
    return asinh(max(a.x, max(a.y, a.z)));
}
