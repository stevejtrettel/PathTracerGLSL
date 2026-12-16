vec2 box_uv(Point p, Box s) {
    return chart_box(chart_relative(s.center, p), s.halfSize);
}
