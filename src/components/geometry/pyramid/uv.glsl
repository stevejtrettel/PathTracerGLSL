vec2 pyramid_uv(Point p, Pyramid s) {
    vec2 levels = pyramid_levels(p, s);
    if (levels.y >= levels.x) return chart_cap(chart_point(p), s.halfHeight);
    // Each triangular side is a sector in the tangent plane at the apex.
    float stepAngle = TWO_PI / s.sides;
    float a = stepAngle * round(chart_angle(p.xz) / stepAngle);
    float across = dot(p.xz, vec2(sin(a), -cos(a)));
    float down = chart_level(-p.y, chart_point(p).w, -s.halfHeight);
    float radial = dot(p.xz, vec2(cos(a), sin(a)));
    return chart_plane(vec2(across, -length(vec2(down, radial))), p.y, chart_point(p).w, s.halfHeight);
}
