// Boost the ray into the chart at c. By Lorentz polar decomposition,
// B(c)^-1 B(P) = B(X) R_{P->c}, where X = (x, w) is the boosted origin and
// u = R_{P->c} d is the ray direction parallel-transported to c. Splitting
// u = u_perp + u_par along x gives the Klein ray derivative
// rd = w*u_perp + u_par = u + (w - 1)*u_perp with zero O(e^{2r}) cancellation,
// and affine parameter s(t) = sinh(t) / (w * (w*cosh(t) + b*sinh(t))).
bool mesh_chart_ray(Ray ray, Point c, float radius, float limit, int arc,
                    out vec3 ro, out vec3 rd, out float bound, out vec2 clockData) {
    vec3 x = h3_relative(c, ray.origin);
    float w = h3_time(x);
    Direction u = ambient_parallel_transport(ray.direction, ray.origin, c);
    float r2 = dot(x, x);
    float r = sqrt(r2);
    float xu = dot(x, u);
    vec3 u_perp = r > 0.0 ? u - (xu / r2) * x : u;
    ro = x / w;
    rd = u + (r2 / (w + 1.0)) * u_perp;
    // tanh(10) already rounds to 1 in float32. Avoid overflow on drivers
    // that evaluate tanh(MAX_DIST) with positive exponentials.
    float tl = limit >= 10.0 ? 1.0 : tanh(limit);
    float oneMinusTl = limit >= 10.0 ? 0.0 : 2.0 / (exp(2.0 * limit) + 1.0);
    float denom;
    if (xu >= 0.0) {
        denom = w + xu * tl;
    } else {
        float cosIn = -xu / r;
        denom = 1.0 / (w + r) + r * (oneMinusTl + tl * dot(u_perp, u_perp) / (1.0 + cosIn));
    }
    bound = tl / (w * max(denom, 1e-10));
    clockData = vec2(w, 0.0);
    // The intrinsic ball about c projects to a Euclidean ball here.
    // Minimize on the finite chart segment, including its endpoints.
    float speed2 = dot(rd, rd);
    if (speed2 > 0.0) {
        vec3 nearest = ro + clamp(-dot(ro, rd) / speed2, 0.0, bound) * rd;
        if (dot(nearest, nearest) > radius * radius) return false;
    }
    return true;
}

float mesh_arc_length(vec2 clockData, float s, vec3 z) {
    return asinh(s * clockData.x * inversesqrt(max(1.0 - dot(z,z), 1e-12)));
}

// Pull the Klein plane covector (n, n·z) into the local boost frame at z,
// then rotate into the world boost frame at p via B(p)^-1 B(c) = R_{c->p} B(X_loc)^-1.
vec3 mesh_chart_normal(Point c, Point p, vec3 z, vec3 n) {
    vec3 localN = normalize(n - (dot(n, z) / (1.0 + sqrt(max(1.0 - dot(z, z), 0.0)))) * z);
    return ambient_parallel_transport(localN, c, p);
}
