// Follow the transmitted ray whenever it exists. At total internal reflection
// there is only one outgoing ray. Both events consume one interface crossing.
Direction glass_direction(Hit hit, Direction view) {
    float ni = ior_of(hit.region_from, hit.p, hit.wl);
    float nt = ior_of(hit.region_to, hit.p, hit.wl);
    float eta = ni / nt;
    Direction n = hit.frame.n;
    float ci = clamp(ambient_dot(view, n, hit.p), 0.0, 1.0);
    float sin2t = eta * eta * (1.0 - ci * ci);
    if (sin2t >= 1.0) return normalize(2.0 * ci * n - view);
    float ct = sqrt(1.0 - sin2t);
    return normalize((eta * ci - ct) * n - eta * view);
}
