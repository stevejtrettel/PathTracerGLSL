float wedge_sdf(vec3 p, Wedge s) {
    // Maximum signed level over the supporting planes through the apex.
    return abs(p.x) * cos(s.halfAngle) - p.y * sin(s.halfAngle);
}
