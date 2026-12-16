float roundedBox_sdf(Point p, RoundedBox s) {
    vec3 x = abs(p);
    float w = h3_time(p);
    vec3 faces = x * cosh(s.halfSize) - w * sinh(s.halfSize);
    float d = max(faces.x, max(faces.y, faces.z));
    if (d <= 0.0) return h3_plane_distance(d) - s.radius;
    vec3 z = roundedBox_project(x, w, tanh(s.halfSize), -1.0);
    // Measure in the foot's frame. Boosting the foot into the frame of a
    // distant query instead can subtract terms of order |x|² on escape.
    Point foot = z * inversesqrt(1.0 - dot(z,z));
    return ambient_distance(foot, x) - s.radius;
}
