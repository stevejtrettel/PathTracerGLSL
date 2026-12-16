float roundedBox_sdf(Point p, RoundedBox s) {
    vec3 x = abs(p.xyz);
    float w = p.w;
    vec3 faces = x * cos(s.halfSize) - w * sin(s.halfSize);
    float d = max(faces.x, max(faces.y, faces.z));
    if (d <= 0.0) return asin(clamp(d, -1.0, 1.0)) - s.radius;
    vec3 z = roundedBox_project(x, w, tan(s.halfSize), 1.0);
    return ambient_distance(vec4(x,w), normalize(vec4(z,1))) - s.radius;
}
