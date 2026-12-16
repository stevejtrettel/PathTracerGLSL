float wedge_sdf(Point p, Wedge s) {
    // Maximum signed level over the supporting planes through the apex.
    return h3_plane_distance(abs(p.x) * cos(s.halfAngle) - p.y * sin(s.halfAngle));
}
