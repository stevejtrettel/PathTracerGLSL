vec2 prism_uv(Point p, Prism s) {
    vec2 levels = prism_levels(p, s);
    vec4 v = chart_point(p);
    if (levels.y >= levels.x) return chart_cap(v, s.halfHeight);
    float stepAngle = TWO_PI / s.sides;
    float a = stepAngle * round(chart_angle(p.xz) / stepAngle);
    vec2 n = vec2(cos(a), sin(a));
    return chart_plane(vec2(dot(p.xz, vec2(n.y, -n.x)), p.y), dot(p.xz, n), v.w, s.inradius);
}
