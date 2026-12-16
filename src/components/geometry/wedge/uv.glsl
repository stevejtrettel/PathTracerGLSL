vec2 wedge_uv(Point p, Wedge s) {
    // Unfold the two faces about their common Z axis.
    vec3 q = ambient_log(p);
    return vec2(sign(q.x) * length(q.xy), q.z);
}
