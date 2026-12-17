vec2 pyramid_levels(Point p, Pyramid s) {
    // Pick the side whose outward normal is closest in azimuth.
    float stepAngle = TWO_PI / s.sides;
    float theta = p.z == 0.0 ? (p.x < 0.0 ? PI : 0.0) : atan(p.z, p.x);
    float side = length(p.xz) * cos(theta - stepAngle * round(theta / stepAngle));
    float w = p.w;
    // Apex at +h, base at -h. Inradius is measured in the base plane.
    float k = 0.5 * tan(s.inradius) / cos(s.halfHeight);
    float m = k / tan(s.halfHeight);
    float wall = (side + m*p.y - k*w) / sqrt(1.0 + m*m + k*k);
    float cap = -p.y * cos(s.halfHeight) - w * sin(s.halfHeight);
    return vec2(wall, cap);
}

float pyramid_sdf(Point p, Pyramid s) {
    vec2 d = pyramid_levels(p, s);
    return asin(clamp(max(d.x, d.y), -1.0, 1.0));
}
