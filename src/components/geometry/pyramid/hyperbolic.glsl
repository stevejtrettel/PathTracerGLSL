vec2 pyramid_levels(Point p, Pyramid s) {
    // Pick the side whose outward normal is closest in azimuth.
    float stepAngle = TWO_PI / s.sides;
    float theta = p.z == 0.0 ? (p.x < 0.0 ? PI : 0.0) : atan(p.z, p.x);
    float side = length(p.xz) * cos(theta - stepAngle * round(theta / stepAngle));
    float w = h3_time(p);
    // Apex at +h, base at -h. Inradius is measured in the base plane.
    float k = 0.5 * tanh(s.inradius) / cosh(s.halfHeight);
    float m = k / tanh(s.halfHeight);
    float wall = (side + m*p.y - k*w) / sqrt(1.0 + m*m - k*k);
    float cap = -p.y * cosh(s.halfHeight) - w * sinh(s.halfHeight);
    return vec2(wall, cap);
}

float pyramid_sdf(Point p, Pyramid s) {
    vec2 d = pyramid_levels(p, s);
    return h3_plane_distance(max(d.x, d.y));
}
