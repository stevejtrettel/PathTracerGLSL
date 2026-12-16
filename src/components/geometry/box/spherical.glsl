float box_sdf(Point p, Box s) {
    vec3 v = s3_relative(s.center, p);
    // Intersection of six geodesic half-spaces. Conservative at edges.
    vec3 a = abs(v) * cos(s.halfSize) - dot(s.center, p) * sin(s.halfSize);
    return asin(clamp(max(a.x, max(a.y, a.z)), -1.0, 1.0));
}
