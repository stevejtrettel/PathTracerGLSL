float capsule_sdf(Point p, Capsule s) {
    vec3 v = p.xyz;
    // Project onto the axis, then restrict the foot to the finite arc.
    float foot = s3_angle(v.y, p.w);
    Point q = ambient_geodesic(vec4(0, 0, 0, 1), vec3(0, 1, 0), clamp(foot, -s.halfHeight, s.halfHeight));
    return ambient_distance(q, p) - s.radius;
}
