float shell_sdf(vec3 p, Shell s) {
    return abs(length(p) - s.radius) - s.halfWidth;
}
