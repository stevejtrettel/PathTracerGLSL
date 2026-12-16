float wedge_sdf(Point p, Wedge s) {
    // Maximum signed level over the supporting planes through the apex.
    return asin(clamp(abs(p.x) * cos(s.halfAngle) - p.y * sin(s.halfAngle), -1.0, 1.0));
}
