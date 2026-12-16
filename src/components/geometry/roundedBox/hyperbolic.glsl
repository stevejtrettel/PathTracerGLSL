float roundedBox_sdf(Point p, RoundedBox s) {
    vec3 x = abs(p);
    float w = h3_time(p);
    vec3 faces = x * cosh(s.halfSize) - w * sinh(s.halfSize);
    float d = max(faces.x, max(faces.y, faces.z));
    if (d <= 0.0) return asinh(d) - s.radius;
    vec3 z = roundedBox_project(x, w, tanh(s.halfSize), -1.0);
    return ambient_distance(x, z * inversesqrt(1.0 - dot(z,z))) - s.radius;
}
