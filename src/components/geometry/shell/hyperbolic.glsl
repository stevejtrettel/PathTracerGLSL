float shell_sdf(Point p, Shell s) {
    return abs(asinh(length(p)) - s.radius) - s.halfWidth;
}
