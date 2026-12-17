vec2 pyramid_levels(vec3 p, Pyramid s) {
    // Pick the side whose outward normal is closest in azimuth.
    float stepAngle = TWO_PI / s.sides;
    float theta = p.z == 0.0 ? (p.x < 0.0 ? PI : 0.0) : atan(p.z, p.x);
    float side = length(p.xz) * cos(theta - stepAngle * round(theta / stepAngle));
    // Apex at +h, base at -h. Inradius is measured in the base plane.
    float m = s.inradius / (2.0 * s.halfHeight);
    float wall = (side + m * (p.y - s.halfHeight)) / sqrt(1.0 + m*m);
    float cap = -p.y - s.halfHeight;
    return vec2(wall, cap);
}

float pyramid_sdf(vec3 p, Pyramid s) {
    vec2 d = pyramid_levels(p, s);
    return max(d.x, d.y);
}
