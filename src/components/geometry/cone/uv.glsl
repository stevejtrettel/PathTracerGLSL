vec2 cone_uv(Point p, Cone s) {
    return vec2(chart_angle(p.xz) / TWO_PI + 0.5, length(ambient_log(p)));
}
