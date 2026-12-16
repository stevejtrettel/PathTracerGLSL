float cone_sdf(Point p, Cone s) {
    // Maximum signed level over the supporting planes through the apex.
    return h3_plane_distance(length(p.xz) * cos(s.halfAngle) - p.y * sin(s.halfAngle));
}
