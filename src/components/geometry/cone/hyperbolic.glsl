float cone_sdf(Point p, Cone s) {
    // Maximum signed level over the supporting planes through the apex.
    return asinh(length(p.xz) * cos(s.halfAngle) - p.y * sin(s.halfAngle));
}
