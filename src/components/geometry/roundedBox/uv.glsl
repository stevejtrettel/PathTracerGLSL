vec2 roundedBox_uv(Point p, RoundedBox s) {
    return chart_box(chart_point(p), s.halfSize);
}
