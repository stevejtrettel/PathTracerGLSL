// Change of variables from angle at the target to arc length on the ray.
float ambient_equiangular_distance(Point o, Direction d, float t_max, Point pos, float xi, out float pdf_t) {
    // The light's frame over the segment: closest approach t_c, perpendicular h.
    vec3 D = pos - o;
    float t_c = dot(D, d);
    float h2 = max(dot(D, D) - t_c * t_c, 1e-8);   // clamp: light on the ray line
    float h = sqrt(h2);

    // Uniform in subtended angle: t = t_c + h·tan(θ); atan2 form is stable at |t−t_c| ≫ h.
    float theta_a = atan(0.0 - t_c, h);
    float theta_b = atan(t_max - t_c, h);
    float span = theta_b - theta_a;
    if (!(span > 0.0)) { pdf_t = 0.0; return 0.0; }
    float theta = mix(theta_a, theta_b, xi);
    float dt = h * tan(theta);
    float t = t_c + dt;
    float denom = span * (h2 + dt * dt);
    pdf_t = denom > 0.0 ? h / denom : 0.0;
    return t;
}

// Match the closest-approach floor on the point connection.
float ambient_equiangular_connection(Point p, Point pos, out Direction wi) {
    vec3 v = pos - p;
    float d2 = max(dot(v, v), 1e-8);
    wi = v / sqrt(d2);
    return d2;
}
