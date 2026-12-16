// Geometry and MIS shared by the two Cornell rooms.
uniform vec3 u_clay_albedo;
const vec3 BOX_CENTER = vec3(-0.5, 0.6, -0.5);
const vec3 BOX_HALF = vec3(0.3, 0.6, 0.3);
const vec3 BALL = vec3(0.5, 0.4, 0.3);
const vec3 EMISSION = vec3(15.0);
const int BLOCK = 6, CLAY = 7, LAMP = 8;

struct Hit {
    float t;
    int object;
    vec3 p, n;
    bool front;
};

float boxDistance(Ray ray, vec3 inv) {
    vec3 a = (BOX_CENTER - BOX_HALF - ray.origin) * inv;
    vec3 b = (BOX_CENTER + BOX_HALF - ray.origin) * inv;
    vec3 lo = min(a, b), hi = max(a, b);
    float entry = max(max(lo.x, lo.y), lo.z);
    float exitT = min(min(hi.x, hi.y), hi.z);
    if (exitT < entry) return FAR;
    float t = entry < 0.0 ? exitT : entry;
    return t > 0.0 ? t : FAR;
}

vec3 boxNormal(vec3 p) {
    vec3 q = (p - BOX_CENTER) / BOX_HALF;
    vec3 a = abs(q);
    if (a.x >= a.y && a.x >= a.z) return vec3(sign(q.x), 0, 0);
    if (a.y >= a.z) return vec3(0, sign(q.y), 0);
    return vec3(0, 0, sign(q.z));
}

float lampDistance(Ray ray, float invY) {
    if (abs(ray.dir.y) < 1e-8) return FAR;
    float t = (1.98 - ray.origin.y) * invY;
    vec2 q = ray.origin.xz + t * ray.dir.xz;
    return t > 0.0 && all(lessThanEqual(abs(q), vec2(0.5))) ? t : FAR;
}

void candidate(inout Hit hit, float t, int object, vec3 normal) {
    if (t > 0.0 && t < hit.t) {
        hit.t = t;
        hit.object = object;
        hit.n = normal;
    }
}

bool intersect(Ray ray, out Hit hit) {
    hit.t = FAR;
    hit.object = -1;
    vec3 inv = 1.0 / ray.dir;
    vec3 p = ray.origin;
    if (abs(ray.dir.y) >= 1e-8) {
        candidate(hit, -p.y * inv.y, 0, vec3(0, 1, 0));
        candidate(hit, (2.0 - p.y) * inv.y, 1, vec3(0, -1, 0));
    }
    if (abs(ray.dir.z) >= 1e-8) {
        candidate(hit, -(p.z + 2.0) * inv.z, 2, vec3(0, 0, 1));
        candidate(hit, (5.0 - p.z) * inv.z, 5, vec3(0, 0, -1));
    }
    if (abs(ray.dir.x) >= 1e-8) {
        candidate(hit, -(p.x + 1.5) * inv.x, 3, vec3(1, 0, 0));
        candidate(hit, (1.5 - p.x) * inv.x, 4, vec3(-1, 0, 0));
    }
    candidate(hit, boxDistance(ray, inv), BLOCK, vec3(0));
    candidate(hit, sphere(ray, BALL, 0.4), CLAY, vec3(0));
    candidate(hit, lampDistance(ray, inv.y), LAMP, vec3(0, -1, 0));
    if (hit.object < 0) return false;

    hit.p = p + ray.dir * hit.t;
    if (hit.object == BLOCK) hit.n = boxNormal(hit.p);
    if (hit.object == CLAY) hit.n = normalize(hit.p - BALL);
    hit.front = dot(ray.dir, hit.n) < 0.0;
    if (!hit.front) hit.n = -hit.n;
    return true;
}

vec3 albedo(int object) {
    if (object == 3) return vec3(0.65, 0.05, 0.05);
    if (object == 4) return vec3(0.12, 0.45, 0.15);
    if (object == CLAY) return u_clay_albedo;
    return vec3(0.73);
}

// A segment to the inset lamp stays in this convex room only if it starts
// inside. Test the actual shadow origin, including its floating-point offset.
bool occluded(Ray ray, float extent) {
    vec3 p = ray.origin;
    if (abs(p.x) > 1.5 || p.y < 0.0 || p.y > 2.0 || p.z < -2.0 || p.z > 5.0) return true;
    return boxDistance(ray, 1.0 / ray.dir) < extent || sphere(ray, BALL, 0.4) < extent;
}

float powerHeuristic(float a, float b) {
    float a2 = a * a;
    if (a2 >= 1e38) return 1.0;
    return a2 / max(1e-20, a2 + b * b);
}

// Unit area with downward normal. Convert area density to solid angle.
struct LightSample { vec3 wi; float distance, pdf; };

LightSample sampleLight(vec3 p, vec2 u) {
    vec3 d = vec3(u.x - 0.5, 1.98, u.y - 0.5) - p;
    float d2 = dot(d, d);
    vec3 wi = d * inversesqrt(d2);
    return LightSample(wi, sqrt(d2), wi.y > 0.0 ? d2 / wi.y : 0.0);
}

// Score a hit from the previous vertex, before applying the bounce limit.
// All continuation densities in this room are continuous.
float emitterWeight(Hit hit, Ray ray, int bounce, vec3 previous, float pdf) {
    if (!hit.front) return 0.0;
    if (bounce == 0) return 1.0;
    vec3 d = hit.p - previous;
    return powerHeuristic(pdf, dot(d, d) / ray.dir.y);
}

vec3 directSurface(Hit h, vec3 weight, vec3 color, float extinction) {
    LightSample light = sampleLight(h.p, random2());
    float cosine = dot(light.wi, h.n);
    if (light.pdf <= 0.0 || cosine <= 0.0) return vec3(0);
    Ray shadow = spawn(h.p, h.n, light.wi);
    vec3 segment = h.p + light.wi * light.distance - shadow.origin;
    float d = length(segment);
    shadow.dir = segment / d;
    float extent = max(0.0, d - BACKOFF);
    if (occluded(shadow, extent)) return vec3(0);
    float mis = powerHeuristic(light.pdf, cosine * (1.0 / PI));
    return weight * EMISSION * (color * (1.0 / PI)) * cosine
        * exp(-extinction * extent) * mis / light.pdf;
}

bool scatterSurface(inout Ray ray, Hit hit, vec3 color, int bounce,
                    inout vec3 weight, out float pdf) {
    vec3 wi = lambert(hit.n, random2(), pdf);
    if (maximum(color) <= 0.0) return false;
    weight *= color;
    if (!survive(weight, bounce, min(0.95, maximum(weight)))) return false;
    ray = spawn(hit.p, hit.n, wi);
    return true;
}
