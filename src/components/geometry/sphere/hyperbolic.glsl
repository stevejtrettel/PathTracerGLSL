// A geodesic sphere. Center is a hyperboloid point, radius an intrinsic length.
float sphere_sdf(Point p, Sphere s) {
    return ambient_distance(p, s.center) - s.radius;
}

Direction sphere_normal(Point p, Sphere s) {
    return -ambient_direction_to(p, s.center);
}

Direction sphere_sdf_normal(Point p, Sphere s) {
    return sphere_normal(p, s);
}

// Work in the ray origin's rest frame. The transverse component of
// the center has length sinh(distance to the complete geodesic).
// cosh(radius) = cosh(perpendicular distance) * cosh(half chord).
// Both intersection and lamp sampling already know the centre in this frame.
bool h3_sphere_chord(vec3 c, Direction d, float sr2, out float entry, out float exit_t) {
    float along = dot(c, d);
    // If the foot is behind an exterior origin the whole forward ray misses.
    // This also avoids subtracting two nearly equal distances on escape.
    if (along <= 0.0 && dot(c, c) >= sr2) return false;
    vec3 transverse = c - along * d;
    float perp2 = dot(transverse, transverse);
    float disc = sr2 - perp2;
    if (disc < 0.0) return false;
    float scale = inversesqrt(1.0 + perp2);
    float closest = sign(along) * asinh(abs(along) * scale);
    float halfLength = asinh(sqrt(disc) * scale);
    entry = closest - halfLength;
    exit_t = closest + halfLength;
    return exit_t > 0.0;
}

bool sphere_chord(Ray ray, Sphere s, out float entry, out float exit_t) {
    float sr = sinh(s.radius);
    return h3_sphere_chord(h3_relative(ray.origin, s.center), ray.direction, sr * sr, entry, exit_t);
}

bool sphere_intersect(Ray ray, Sphere s, out float t) {
    float a, b;
    if (!sphere_chord(ray, s, a, b)) return false;
    // An origin on the boundary must never skip the entry and report an exit.
    t = a < 0.0 ? b : a;
    return t > 0.0;
}

bool sphere_interval(Ray ray, Sphere s, out float t0, out float t1) {
    if (!sphere_chord(ray, s, t0, t1)) return false;
    t0 = max(t0, 0.0);
    return true;
}

bool sphere_bound_interval(Ray ray, Sphere s, out float t0, out float t1) {
    // Include the marcher's acceptance band and the positional uncertainty
    // of the two hyperboloid points. Keep exp(2r) below 2^128 in float32.
    float radius = s.radius + MARCH_EPSILON_MAX + fp_uncertainty(ray.origin) + fp_uncertainty(s.center);
    if (radius >= 64.0 * log(2.0)) {
        t0 = 0.0;
        t1 = MAX_DIST;
        return true;
    }
    return sphere_interval(ray, Sphere(s.center, radius), t0, t1);
}

vec2 sphere_uv(Point p, Sphere s) {
    vec3 d = ambient_direction_to(s.center, p);
    return chart_sphere(d);
}

// Solid angle of a geodesic ball in the observer's orthonormal frame.
// sin(theta_max) = sinh(radius) / sinh(distance). Rationalize 1-cos for small caps.
float h3_cap_width(float sr2, float sd2) {
    float s2 = sr2 / sd2;
    return s2 / (1.0 + sqrt(max(0.0, 1.0 - s2)));
}
