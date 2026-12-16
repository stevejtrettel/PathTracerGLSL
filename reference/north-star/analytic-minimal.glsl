// One plane, one unit sphere and one point source. No light selection or MIS.
uniform float u_envIntensity;
const vec3 SKY = vec3(0.1, 0.2, 0.45);
const vec3 LIGHT = vec3(3, 4, 2);

float floorDistance(Ray ray) {
    if (abs(ray.dir.y) < 1e-8) return FAR;
    float t = -(ray.origin.y + 1.0) / ray.dir.y;
    return t > 0.0 ? t : FAR;
}

bool intersect(Ray ray, out vec3 p, out vec3 n, out vec3 albedo) {
    float ground = floorDistance(ray);
    float ball = sphere(ray, vec3(0), 1.0);
    float t = min(ground, ball);
    if (t >= FAR) return false;

    p = ray.origin + ray.dir * t;
    if (ball < ground) {
        n = normalize(p);
        albedo = vec3(0.9, 0.2, 0.2);
    } else {
        n = vec3(0, 1, 0);
        albedo = vec3(0.6);
    }
    if (dot(ray.dir, n) >= 0.0) n = -n;
    return true;
}

vec3 directLight(vec3 p, vec3 n, vec3 weight, vec3 albedo) {
    vec3 d = LIGHT - p;
    float d2 = dot(d, d);
    vec3 wi = d * inversesqrt(d2);
    float cosine = dot(wi, n);
    if (cosine <= 0.0) return vec3(0);

    Ray shadow = spawn(p, n, wi);
    vec3 segment = LIGHT - shadow.origin;
    float dist = length(segment);
    shadow.dir = segment / dist;
    if (sphere(shadow, vec3(0), 1.0) < dist - BACKOFF) return vec3(0);
    if (floorDistance(shadow) < dist - BACKOFF) return vec3(0);
    return weight * (vec3(30) / d2) * (albedo * (1.0 / PI)) * cosine;
}

vec3 trace(Ray ray) {
    vec3 sum = vec3(0), weight = vec3(1);
    for (int bounce = 0; bounce <= 8; ++bounce) {
        vec3 p, n, albedo;
        if (!intersect(ray, p, n, albedo)) {
            sum += weight * (SKY * u_envIntensity);
            break;
        }
        if (bounce == 8) break;
        if (dot(ray.dir, n) < 0.0) sum += directLight(p, n, weight, albedo);
        float pdf;
        vec3 wi = lambert(n, random2(), pdf);
        weight *= albedo;
        if (!survive(weight, bounce, min(0.95, maximum(weight)))) break;
        ray = spawn(p, n, wi);
    }
    return sum;
}
