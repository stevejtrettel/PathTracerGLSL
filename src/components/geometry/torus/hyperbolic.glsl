float torus_sdf(Point p, Torus s) {
    // In the meridian through p the nearest point of the ring has the same azimuth.
    float radial = length(p.xz);
    vec2 d = radial > 0.0 ? p.xz / radial : vec2(1, 0);
    Point q = vec3(d.x, 0, d.y) * sinh(s.ringRadius);
    return ambient_distance(q, p) - s.tubeRadius;
}

vec2 torus_uv(Point p, Torus s) {
    float outward = length(p.xz) * cosh(s.ringRadius) - h3_time(p) * sinh(s.ringRadius);
    return vec2(chart_angle(p.xz), chart_angle(vec2(outward, p.y))) / TWO_PI + 0.5;
}
