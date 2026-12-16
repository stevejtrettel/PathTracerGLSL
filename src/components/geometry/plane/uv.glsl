vec2 plane_uv(Point p, Plane s) {
    return chart_sheet(chart_point(p), s.normal, -s.offset);
}
