// Uniform solid angle over the apparent cap. Sampling 1-cos(theta)
// preserves precision even for very small or distant spheres.
LightSample sphere_light_sample(SphereLight l, Point p, vec2 xi) {
    vec3 to_c = ambient_spread_vector(p, l.center);
    float dc2 = dot(to_c, to_c);

    LightSample ls;
    ls.radiance = l.radiance;               // NO distance falloff (§6.1)
    ls.flags    = 0u;
    ls.light_id = -1;                       // dispatcher sets the real id

    if (dc2 <= l.radius * l.radius) {       // p inside the light: degenerate, punt (OPEN)
        ls.wi = Direction(0.0, 1.0, 0.0);
        ls.distance = 1.0;
        ls.pdf = 0.0;
        return ls;
    }

    // Sample the cone of directions subtending the sphere — pdf is DIRECTLY solid-angle.
    float omc_max  = sphere_cap_width(l.radius, dc2);
    float w_t      = xi.x * omc_max;                    // 1 − cosθ, uniform in the cone
    float cos_t    = 1.0 - w_t;
    float sin_t    = sqrt(max(0.0, w_t * (2.0 - w_t)));
    float phi      = TWO_PI * xi.y;

    vec3 w = to_c * inversesqrt(dc2);
    vec3 t, b;
    build_basis(w, t, b);
    ls.wi  = normalize(t * (sin_t * cos(phi)) + b * (sin_t * sin(phi)) + w * cos_t);
    ls.pdf = 1.0 / (TWO_PI * omc_max);                  // uniform-cone solid-angle pdf

    ls.distance = sphere_cone_entry(to_c, dc2, l.radius, ls.wi);
    return ls;
}

// The MIS cone density — depends only on p (mirrors the sampler above, §6.1); inside the
// sphere returns 0, matching the sampler's punt. light_p/wi unused (uniform pdf signature).
float sphere_light_pdf(SphereLight l, Point p, Point light_p, Direction wi) {
    vec3 to_c = ambient_spread_vector(p, l.center);
    float dc2 = dot(to_c, to_c);
    if (dc2 <= l.radius * l.radius) return 0.0;   // inside: sampler punts too
    return 1.0 / (TWO_PI * sphere_cap_width(l.radius, dc2));
}
