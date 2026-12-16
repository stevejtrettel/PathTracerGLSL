// The unit Lorentz normal is (cosh(h) n, -sinh(h)), h the signed
// distance at the pole. In the ray frame write that normal as (v, -A).
// Then the plane along the ray has level A cosh(t) + B sinh(t).
bool plane_intersect(Ray ray, Plane pl, out float t) {
    vec3 x = ray.origin;
    float w = h3_time(x);
    float ch = cosh(pl.offset);
    float sh = sinh(pl.offset);
    float a = dot(pl.normal, x);
    float A = ch * a + sh * w;
    if (a * sh < 0.0) {
        // Rationalize the difference near the plane using w² - a² = 1 + |x_perp|².
        vec3 x_perp = x - a * pl.normal;
        A = (sh * sh * (1.0 + dot(x_perp, x_perp)) - a * a) / (sh * w - ch * a);
    }
    vec3 v = ch * pl.normal + x * ((A + sh) / (1.0 + w));
    float B = dot(v, ray.direction);
    if (A * B >= 0.0) return false;

    // B² - A² = 1 - |v_perp|². This keeps distant hits finite even when
    // tanh(t) would round to one. Zero corresponds to an ideal endpoint.
    vec3 v_perp = v - B * ray.direction;
    float gap = 1.0 - dot(v_perp, v_perp);
    if (gap <= 0.0) return false;
    t = asinh(abs(A) * inversesqrt(gap));
    return t > 0.0;
}

// At a hit A = 0. Divide the boosted spatial normal by cosh(h) before normalizing.
Direction plane_normal(Point p, Plane pl) {
    return normalize(pl.normal + p * (tanh(pl.offset) / (1.0 + h3_time(p))));
}
