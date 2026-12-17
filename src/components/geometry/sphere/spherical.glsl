float sphere_sdf(Point p, Sphere s) {
    return ambient_distance(p, s.center) - s.radius;
}

Direction sphere_normal(Point p, Sphere s) {
    return -ambient_direction_to(p, s.center);
}

Direction sphere_sdf_normal(Point p, Sphere s) {
    return sphere_normal(p, s);
}

// Project the centre onto the oriented great circle. Along the ray the level
// is a cos(t) + b sin(t) = cos(r). Measure the discriminant transversely
// to retain small balls. Each surface repeats at 2pi, including behind the eye.
bool s3_sphere_chord(vec3 c, float a, Direction d, float sr2, float cr, out float entry, out float exit_t) {
    float b = dot(c, d);
    vec3 perp = c - b * d;
    float disc = sr2 - dot(perp, perp);
    if (disc < 0.0 || (a == 0.0 && b == 0.0)) return false;
    float centre = s3_angle(b, a);
    float halfArc = cr == 0.0 ? 0.5 * PI : atan(sqrt(disc), cr);
    entry = centre - halfArc;
    exit_t = centre + halfArc;
    if (exit_t <= 0.0) {
        entry += TWO_PI;
        exit_t += TWO_PI;
    }
    entry = max(0.0, entry);
    return exit_t > 0.0;
}

bool sphere_interval(Ray ray, Sphere s, out float entry, out float exit_t) {
    float sr = sin(s.radius);
    return s3_sphere_chord(s3_relative(ray.origin, s.center), dot(ray.origin, s.center),
        ray.direction, sr * sr, cos(s.radius), entry, exit_t);
}

bool sphere_intersect(Ray ray, Sphere s, out float t) {
    float sr = sin(s.radius);
    float cr = cos(s.radius);
    float a = dot(ray.origin, s.center);
    float entry, exit_t;
    if (!s3_sphere_chord(s3_relative(ray.origin, s.center), a, ray.direction, sr * sr, cr, entry, exit_t)) {
        return false;
    }
    // Select exit only when strictly inside (cos d > cos r); outside and boundary
    // origins must never skip the entry interface and report the far exit.
    t = a > cr ? exit_t : entry;
    return t > 0.0;
}

// A small ball cuts a great circle in one arc. Cutting that arc at an
// interior origin splits it in two, so the enclosing interval is a full
// circuit. Large balls can contain the whole circle without any roots.
bool sphere_bound_interval(Ray ray, Sphere s, out float t0, out float t1) {
    float radius = s.radius + MARCH_EPSILON_MAX + FP_UNCERTAINTY_REL;
    if (radius >= 0.5 * PI) {
        t0 = 0.0;
        t1 = TWO_PI;
        return true;
    }
    if (!sphere_interval(ray, Sphere(s.center, radius), t0, t1)) return false;
    if (t0 == 0.0) t1 = TWO_PI;
    return true;
}

vec2 sphere_uv(Point p, Sphere s) {
    vec3 d = ambient_direction_to(s.center, p);
    return chart_sphere(d);
}

// For an exterior observer the two opposite caps have equal solid angle.
// If the ball contains the antipode every direction hits it (width = 1).
// The first hit from inside is an exit. This query measures entry directions.
float s3_cap_width(float a, float sd2, float sr, float cr, out bool onSurface) {
    // Compare both sine and cosine so small balls near either pole stay distinct.
    float sd = sqrt(sd2);
    onSurface = max(abs(a - cr), abs(sd - sr)) <= FP_UNCERTAINTY_REL;
    if (onSurface) return 1.0;
    if (sd * cr < a * sr) return 0.0;  // sin(d - r) < 0
    float sr2 = sr * sr;
    if (sd2 <= sr2) return 1.0;
    float s2 = sr2 / sd2;
    return s2 / (1.0 + sqrt(1.0 - s2));
}

// Entry from the surface after travelling outward. The root after
// t=0 satisfies cos(r) sin(t/2) = dot(c,wi) cos(t/2).
bool s3_sphere_return(vec3 c, Direction wi, float cr, out float t) {
    float b = dot(c, wi);
    if (b >= 0.0) return false;
    t = 2.0 * atan(-b, -cr);
    return true;
}
