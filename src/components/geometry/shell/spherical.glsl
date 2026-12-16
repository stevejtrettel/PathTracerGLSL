float shell_sdf(Point p, Shell s) {
    return abs(ambient_distance(p, vec4(0, 0, 0, 1)) - s.radius) - s.halfWidth;
}
