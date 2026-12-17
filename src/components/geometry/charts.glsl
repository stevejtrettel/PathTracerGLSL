// Azimuth from +X, deterministic at the origin and immune to atan(-0.0, +) = PI.
float chart_angle(vec2 v) {
    if (v.y == 0.0) return v.x < 0.0 ? PI : 0.0;
    return v.x == 0.0 ? sign(v.y) * (0.5 * PI) : atan(v.y, v.x);
}

vec2 chart_sphere(vec3 d) {
    return vec2(chart_angle(d.xz) / TWO_PI + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI);
}

vec2 chart_sheet(vec4 v, vec3 normal, float h) {
    vec3 t, b;
    build_basis(normal, t, b);
    return chart_plane(vec2(dot(v.xyz, t), dot(v.xyz, b)), dot(v.xyz, normal), v.w, h);
}

// Use the largest signed face level. Ties favor X then Y. The two axes
// on each face are right handed with its outward normal.
vec2 chart_box(vec4 v, vec3 h) {
    vec3 a = abs(v.xyz);
    vec3 d = vec3(chart_level(a.x, v.w, h.x), chart_level(a.y, v.w, h.y), chart_level(a.z, v.w, h.z));
    if (d.x >= max(d.y, d.z)) return chart_plane(vec2(-sign(v.x) * v.z, v.y), a.x, v.w, h.x);
    if (d.y >= d.z) return chart_plane(vec2(v.x, -sign(v.y) * v.z), a.y, v.w, h.y);
    return chart_plane(vec2(sign(v.z) * v.x, v.y), a.z, v.w, h.z);
}

vec2 chart_cap(vec4 v, float h) {
    return chart_plane(vec2(v.x, -sign(v.y) * v.z), abs(v.y), v.w, h);
}

vec2 chart_tube(vec4 v) {
    return vec2(chart_angle(v.xz) / TWO_PI + 0.5, chart_axis(v));
}
