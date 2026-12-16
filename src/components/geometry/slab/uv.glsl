vec2 slab_uv(Point p, Slab s) {
    return chart_cap(chart_point(p), s.halfWidth);
}
