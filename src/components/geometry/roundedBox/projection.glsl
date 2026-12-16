// In the positive octant the projective box is 0 <= z <= a. The nearest
// point maximizes (S³) or minimizes (H³) the ambient inner product
// (w + K*x·z) / sqrt(1 + K*z·z). On a face the free coordinates are x/t,
// where t depends only on the pinned coordinates. Pin the largest violating
// ratio first, then repeat for an edge and possibly a vertex.
vec3 roundedBox_project(vec3 x, float w, vec3 a, float K) {
    vec3 ratio = x / a;
    float t = w;
    float denom = 1.0;
    for (int i = 0; i < 3; ++i) {
        int j = ratio.x >= ratio.y ? 0 : 1;
        if (ratio.z > ratio[j]) j = 2;
        if (ratio[j] <= t) break;
        float weight = K * a[j] * a[j];
        t = (t * denom + weight * ratio[j]) / (denom + weight);
        denom += weight;
        ratio[j] = -1e30;
    }
    return t <= 0.0 ? a : min(a, x / t);
}

