// Sphere area light, sampled by its VISIBLE CONE: seen from an outside point p, the sphere
// subtends a cone of directions, and sampling that cone uniformly gives a pdf directly in solid
// angle, pdf = 1 / (2π (1 − cos θ_max)), and no samples on the hidden back half (uniform
// sampling over the surface would waste half of them).
// For a point p inside the sphere the sampler gives up (pdf 0), and the pdf query returns 0 to
// match. pbrt falls back to uniform-area sampling there; that is not built. Emissive spheres
// are opaque, so a path should not reach their interior.
// PRECISION: for a small or distant sphere, 1 − cos θ_max computed as 1 − sqrt(1 − sin²θ_max)
// keeps almost no bits (in f32, ±12% at sin²θ_max = 1e-6, i.e. r/d = 1e-3), and that number IS
// the pdf. Everything below avoids the cancellation: 1 − cos θ_max = sin²θ_max / (1 + cos θ_max);
// the sampled polar angle is drawn as w = 1 − cos θ = u·(1 − cos θ_max) with sin²θ = w(2 − w);
// and the distance to the sphere is the near root in the robust form sphere_intersect uses.
// The pdf query uses the same expression as the sampler, so the two agree exactly.
// sphere_light_pdf must reproduce sphere_light_sample's density exactly, or the MIS weights stop
// summing to 1; the two functions sit side by side so they are read and changed together.
// Light samplers use raw dot() on world-space directions on purpose: they are Euclidean closed
// forms, and a curved ambient space would need its own sampler bodies.
// The SphereLight struct is generated from the descriptor's rows (sphere.ts).

// 1 − cosθmax for the cone subtending the sphere from a point at squared distance dc2.
float sphere_light_one_minus_cos_max(float r, float dc2) {
    float sin2_max = r * r / dc2;
    return sin2_max / (1.0 + sqrt(max(0.0, 1.0 - sin2_max)));
}

LightSample sphere_light_sample(SphereLight l, Point p, vec2 xi) {
    vec3 to_c = l.center - p;
    float dc2 = dot(to_c, to_c);

    LightSample ls;
    ls.radiance = l.radiance;               // no distance falloff: it is in the pdf
    ls.flags    = 0u;
    ls.light_id = -1;                       // the dispatcher sets the real id

    if (dc2 <= l.radius * l.radius) {       // p inside the light: no cone to sample
        ls.wi = Direction(0.0, 1.0, 0.0);
        ls.distance = 1.0;
        ls.pdf = 0.0;
        return ls;
    }

    // Sample the cone of directions subtending the sphere; the pdf is directly in solid angle.
    float omc_max  = sphere_light_one_minus_cos_max(l.radius, dc2);
    float w_t      = xi.x * omc_max;                    // 1 − cosθ, uniform in the cone
    float cos_t    = 1.0 - w_t;
    float sin_t    = sqrt(max(0.0, w_t * (2.0 - w_t)));
    float phi      = TWO_PI * xi.y;

    vec3 w = to_c * inversesqrt(dc2);
    vec3 t, b;
    build_basis(w, t, b);
    ls.wi  = normalize(t * (sin_t * cos(phi)) + b * (sin_t * sin(phi)) + w * cos_t);
    ls.pdf = 1.0 / (TWO_PI * omc_max);                  // uniform-cone solid-angle pdf

    // Distance to the sphere along wi: the near root, real by the cone construction (up to
    // rounding — hence the max), in the robust form (c/q with the perpendicular discriminant).
    float proj = dot(to_c, ls.wi);
    vec3 perp  = to_c - proj * ls.wi;
    float disc = max(0.0, l.radius * l.radius - dot(perp, perp));
    ls.distance = (dc2 - l.radius * l.radius) / (proj + sqrt(disc));
    return ls;
}

// The cone density: depends only on p, and must match the sampler above. Inside the sphere it
// returns 0, as the sampler does. light_p and wi are unused (the shared pdf signature).
float sphere_light_pdf(SphereLight l, Point p, Point light_p, Direction wi) {
    vec3 to_c = l.center - p;
    float dc2 = dot(to_c, to_c);
    if (dc2 <= l.radius * l.radius) return 0.0;   // inside: the sampler gives up too
    return 1.0 / (TWO_PI * sphere_light_one_minus_cos_max(l.radius, dc2));
}
