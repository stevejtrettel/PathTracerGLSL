// Boost the ray into the chart at c. Divide its spatial part by its time
// coordinate to get a straight Klein ray. Its affine parameter is
// s(t) = sinh(t) / (w * (w*cosh(t) + b*sinh(t))).
bool mesh_chart_ray(Ray ray, Point c, float radius, float limit, int arc,
                    out vec3 ro, out vec3 rd, out float bound, out vec2 clockData) {
    vec3 x = h3_relative(c, ray.origin);
    float w = h3_time(x);
    float dw = dot(ray.origin, ray.direction);
    vec3 v = ray.direction + ray.origin * (dw / (1.0 + h3_time(ray.origin)));
    vec3 y = v + c * (dot(c, v) / (1.0 + h3_time(c)) - dw);
    float b = dot(x, y) / w;
    ro = x / w;
    rd = w*y - b*x;
    // tanh(10) already rounds to 1 in float32. Avoid overflow on drivers
    // that evaluate tanh(MAX_DIST) with positive exponentials.
    float u = limit >= 10.0 ? 1.0 : tanh(limit);
    bound = u / (w * max(w + b*u, 1e-10));
    clockData = vec2(w, 0.0);
    // The intrinsic ball about c projects to a Euclidean ball here.
    // Minimize on the finite chart segment, including its endpoints.
    // The chart derivative need not be unit or even well resolved.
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

// Lift the chart plane, boost to world, then express in the hit frame.
vec3 mesh_chart_normal(Point c, Point p, vec3 z, vec3 n) {
    vec3 N = n + c * (dot(c, n) / (1.0 + h3_time(c)) + dot(n, z));
    float w = h3_time(p);
    return normalize(N - p * (dot(N, p) / (w * (1.0 + w))));
}
