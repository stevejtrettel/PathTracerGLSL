vec2 prism_levels(vec3 p, Prism s) {
    // Pick the side whose outward normal is closest in azimuth.
    float stepAngle = TWO_PI / s.sides;
    float theta = p.z == 0.0 ? (p.x < 0.0 ? PI : 0.0) : atan(p.z, p.x);
    float side = length(p.xz) * cos(theta - stepAngle * round(theta / stepAngle));
    float wall = side - s.inradius;
    float cap = abs(p.y) - s.halfHeight;
    return vec2(wall, cap);
}

float prism_sdf(vec3 p, Prism s) {
    vec2 d = prism_levels(p, s);
    return max(d.x, d.y);
}
