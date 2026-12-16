vec2 cylinder_uv(Point p, Cylinder s) {
    vec4 v = chart_relative(s.center, p);
    float cap = chart_level(abs(v.y), v.w, s.halfHeight);
    float wall = length(v.xz) - chart_radius(s.radius);
    return cap >= wall ? chart_cap(v, s.halfHeight) : chart_tube(v);
}
