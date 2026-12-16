float cone_sdf(vec3 p, Cone s) {
    // Maximum signed level over the supporting planes through the apex.
    return length(p.xz) * cos(s.halfAngle) - p.y * sin(s.halfAngle);
}
