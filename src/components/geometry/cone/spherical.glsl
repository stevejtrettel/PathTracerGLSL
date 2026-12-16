float cone_sdf(Point p, Cone s) {
    // Maximum signed level over the supporting planes through the apex.
    return asin(clamp(length(p.xz) * cos(s.halfAngle) - p.y * sin(s.halfAngle), -1.0, 1.0));
}
