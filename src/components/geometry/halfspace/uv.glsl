vec2 halfspace_uv(Point p, Halfspace s) {
    return chart_sheet(chart_point(p), s.normal, -s.offset);
}
