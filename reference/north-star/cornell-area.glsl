// Vacuum Cornell room, area-light MIS, at most ten scattering events.
vec3 trace(Ray ray) {
    vec3 sum = vec3(0), weight = vec3(1);
    vec3 previous = ray.origin;
    float pdf = 0.0;
    for (int bounce = 0; bounce <= 10; ++bounce) {
        Hit h;
        if (!intersect(ray, h)) break;
        if (h.object == LAMP) {
            sum += weight * emitterWeight(h, ray, bounce, previous, pdf) * EMISSION;
            break;
        }
        if (bounce == 10) break;
        vec3 color = albedo(h.object);
        sum += directSurface(h, weight, color, 0.0);
        previous = h.p;
        if (!scatterSurface(ray, h, color, bounce, weight, pdf)) break;
    }
    return sum;
}
