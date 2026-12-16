vec2 capsule_uv(Point p, Capsule s) {
    vec4 v = chart_point(p);
    vec2 uv = chart_tube(v);
    if (abs(uv.y) > s.halfHeight) {
        // Continue the axial coordinate round the cap by meridian arclength.
        float axial = chart_level(abs(v.y), v.w, s.halfHeight);
        float angle = chart_angle(vec2(length(v.xz), axial));
        uv.y = sign(uv.y) * (s.halfHeight + chart_radius(s.radius) * angle);
    }
    return uv;
}
