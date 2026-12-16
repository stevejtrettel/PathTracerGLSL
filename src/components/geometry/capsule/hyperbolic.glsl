float capsule_sdf(Point p, Capsule s) {
    vec3 v = p;
    // Project onto the axis, then restrict the foot to the finite arc.
    float foot = asinh(v.y / sqrt(1.0 + dot(v.xz, v.xz)));
    Point q = ambient_geodesic(vec3(0), vec3(0, 1, 0), clamp(foot, -s.halfHeight, s.halfHeight));
    return ambient_distance(q, p) - s.radius;
}
