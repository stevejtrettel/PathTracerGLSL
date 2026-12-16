vec2 shell_uv(Point p, Shell s) {
    return chart_sphere(normalize(p.xyz));
}
