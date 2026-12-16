float wedge_sdf(Point p, Wedge s) {
    // Maximum signed level over the supporting planes through the apex.
    return asinh(abs(p.x) * cos(s.halfAngle) - p.y * sin(s.halfAngle));
}
