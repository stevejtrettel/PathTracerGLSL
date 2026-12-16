float roundedBox_sdf(vec3 p, RoundedBox s) {
    vec3 d = abs(p) - s.halfSize;
    return length(max(d, 0.0)) + min(max(d.x, max(d.y, d.z)), 0.0) - s.radius;
}
