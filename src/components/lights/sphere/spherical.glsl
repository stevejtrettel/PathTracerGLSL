LightSample sphere_light_sample(SphereLight l, Point p, vec2 xi) {
    vec3 c = s3_relative(p, l.center);
    float a = dot(p, l.center);
    float sd2 = dot(c, c);
    float sr = ambient_transverse_scale(l.radius), cr = cos(l.radius);
    bool onSurface;
    float width = s3_cap_width(a, sd2, sr, cr, onSurface);
    LightSample ls;
    ls.pdf = 0.0;
    if (width <= 0.0) return ls;

    // Split one uniform variate between the caps and remap its remainder
    // to uniform cos(theta). A full sky needs no preferred axis.
    vec3 w = width == 1.0 ? vec3(0.0, 0.0, 1.0) : c * inversesqrt(sd2);
    vec3 u, v;
    build_basis(w, u, v);
    float h = fract(2.0 * xi.x) * width;
    float z = xi.x < 0.5 ? 1.0 - h : h - 1.0;
    float phi = TWO_PI * xi.y;
    ls.wi = normalize(w * z + sqrt(h * (2.0 - h)) * (u * cos(phi) + v * sin(phi)));
    if (onSurface) {
        if (!s3_sphere_return(c, ls.wi, cr, ls.distance)) return ls;
    } else {
        float exit_t;
        if (!s3_sphere_chord(c, a, ls.wi, sr * sr, cr, ls.distance, exit_t) || ls.distance <= 0.0) return ls;
    }
    ls.pdf = 1.0 / (2.0 * TWO_PI * width);
    ls.radiance = l.radiance;
    ls.flags = 0u;
    ls.light_id = -1;
    return ls;
}

// Called for a known emitter hit. Both caps have the same density.
float sphere_light_pdf(SphereLight l, Point p, Point light_p, Direction wi) {
    vec3 c = s3_relative(p, l.center);
    float sr = ambient_transverse_scale(l.radius);
    bool onSurface;
    float width = s3_cap_width(dot(p, l.center), dot(c, c), sr, cos(l.radius), onSurface);
    return width > 0.0 ? 1.0 / (2.0 * TWO_PI * width) : 0.0;
}
