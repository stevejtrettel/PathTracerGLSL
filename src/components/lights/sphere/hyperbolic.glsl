LightSample sphere_light_sample(SphereLight l, Point p, vec2 xi) {
    vec3 c = ambient_spread_vector(p, l.center);
    float sd2 = dot(c, c);
    float sr = ambient_transverse_scale(l.radius);
    float sr2 = sr * sr;
    LightSample ls;
    ls.flags = 0u;
    ls.light_id = -1;
    ls.radiance = l.radiance;
    if (sd2 <= sr2) {
        ls.pdf = 0.0;
        ls.wi = vec3(0.0, 1.0, 0.0);
        ls.distance = 1.0;
        return ls;
    }
    float width = h3_cap_width(sr2, sd2);
    float u = xi.x * width;
    float phi = TWO_PI * xi.y;
    vec3 w = c * inversesqrt(sd2);
    vec3 a, b;
    build_basis(w, a, b);
    ls.wi = normalize(w * (1.0 - u) + sqrt(u * (2.0 - u)) * (a * cos(phi) + b * sin(phi)));
    ls.pdf = 1.0 / (TWO_PI * width);

    // A sphere light always has a backing sphere. Use its actual near hit
    // for the visibility endpoint, including the same grazing miss test.
    float exit_t;
    if (!h3_sphere_chord(c, ls.wi, sr2, ls.distance, exit_t)) ls.pdf = 0.0;
    return ls;
}

float sphere_light_pdf(SphereLight l, Point p, Point light_p, Direction wi) {
    vec3 c = ambient_spread_vector(p, l.center);
    float sd2 = dot(c, c);
    float sr = ambient_transverse_scale(l.radius);
    if (sd2 <= sr * sr) return 0.0;
    return 1.0 / (TWO_PI * h3_cap_width(sr * sr, sd2));
}
