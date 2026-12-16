// Same room, homogeneous gray extinction and Henyey-Greenstein scattering.
const float G = 0.6, EXTINCTION = 0.45, SURVIVAL = 8.0 / 9.0;

float phase(float cosine) {
    float d = 1.0 + G * G - 2.0 * G * cosine;
    return (1.0 - G * G) / (4.0 * PI * d * sqrt(max(d, 1e-8)));
}

// The RGB tracer takes the channel mean for a scalar density.
float phasePdf(float value) {
    return (value + value + value) * (1.0 / 3.0);
}

vec3 samplePhase(vec3 forward, vec2 u, out float pdf) {
    float q = (1.0 - G * G) / (1.0 - G + 2.0 * G * u.x);
    float c = (1.0 + G * G - q * q) / (2.0 * G);
    float s = sqrt(max(0.0, 1.0 - c * c));
    vec3 wi = normalize(polar(forward, c, s, 2.0 * PI * u.y));
    pdf = phasePdf(phase(dot(wi, forward)));
    return wi;
}

vec3 directMedium(vec3 p, vec3 forward, vec3 weight) {
    LightSample light = sampleLight(p, random2());
    if (light.pdf <= 0.0) return vec3(0);
    float extent = max(0.0, length(p + light.wi * light.distance - p) - BACKOFF);
    if (occluded(Ray(p, light.wi), extent)) return vec3(0);
    float f = phase(dot(light.wi, forward));
    float mis = powerHeuristic(light.pdf, phasePdf(f));
    return weight * EMISSION * f * exp(-EXTINCTION * extent) * mis / light.pdf;
}

vec3 trace(Ray ray) {
    vec3 sum = vec3(0), weight = vec3(1);
    vec3 previous = ray.origin;
    float pdf = 0.0;
    for (int bounce = 0; bounce <= 16; ++bounce) {
        Hit h;
        bool boundary = intersect(ray, h);
        float t = -log(1.0 - random()) / EXTINCTION;
        if (t < h.t) {
            if (bounce == 16) break;
            vec3 p = ray.origin + t * ray.dir;
            weight *= SURVIVAL;
            sum += directMedium(p, ray.dir, weight);
            previous = p;
            ray = Ray(p, samplePhase(ray.dir, random2(), pdf));
            if (!survive(weight, bounce, SURVIVAL)) break;
            continue;
        }
        if (!boundary) break;
        if (h.object == LAMP) {
            sum += weight * emitterWeight(h, ray, bounce, previous, pdf) * EMISSION;
            break;
        }
        if (bounce == 16) break;
        vec3 color = albedo(h.object);
        sum += directSurface(h, weight, color, EXTINCTION);
        previous = h.p;
        if (!scatterSurface(ray, h, color, bounce, weight, pdf)) break;
    }
    return sum;
}
