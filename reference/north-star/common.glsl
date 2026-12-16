#version 300 es
precision highp float;
precision highp int;

// Hand-authored comparison shaders, independent of the compiler. RGB in Euclidean space.
out vec4 fragColor;
uniform vec3 u_cameraPosition, u_cameraForward, u_cameraRight, u_cameraUp;
uniform float u_aspect, u_tanFov;
uniform vec2 u_imageSize, u_pixelOffset;
uniform int u_resetSalt, u_sampleCount;
uniform sampler2D u_previous;

const float PI = 3.14159265359;
const float FAR = 1000.0, BACKOFF = 0.002;
struct Ray { vec3 origin, dir; };

// Pin the same PCG stream as sampler/pcg32 so individual paths can be compared.
uint state;

void seed(uvec2 pixel) {
    uvec4 v = uvec4(pixel, u_sampleCount, u_resetSalt);
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.w;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    v.w += v.y * v.z;
    v ^= v >> 16u;
    v.x += v.y * v.w;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    v.w += v.y * v.z;
    state = v.x;
}

float random() {
    uint s = state;
    state = s * 747796405u + 2891336453u;
    uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
    return float(((w >> 22u) ^ w) >> 8u) * (1.0 / 16777216.0);
}

vec2 random2() {
    return vec2(random(), random());
}

// The signed distance along a unit ray to the first positive sphere root.
// Use the product of the roots to avoid cancellation near the surface.
float sphere(Ray ray, vec3 center, float radius) {
    vec3 p = ray.origin - center;
    float b = dot(p, ray.dir);
    vec3 perp = p - b * ray.dir;
    float disc = radius * radius - dot(perp, perp);
    if (disc < 0.0) return FAR;
    float c = dot(p, p) - radius * radius;
    float q = b >= 0.0 ? -b - sqrt(disc) : -b + sqrt(disc);
    if (q == 0.0) return FAR;
    float t = c < 0.0 ? max(q, c / q) : min(q, c / q);
    return t > 0.0 ? t : FAR;
}

Ray spawn(vec3 p, vec3 n, vec3 wi) {
    float scale = max(abs(p.x), max(abs(p.y), abs(p.z)));
    float eps = max(1.52587890625e-5, 3.0517578125e-5 * scale);
    return Ray(p + n * (dot(wi, n) >= 0.0 ? eps : -eps), wi);
}

// Duff's orthonormal basis with polar axis n.
vec3 polar(vec3 n, float cosine, float sine, float phi) {
    float s = n.z < 0.0 ? -1.0 : 1.0;
    float a = -1.0 / (s + n.z);
    float xy = n.x * n.y * a;
    vec3 t = vec3(1.0 + s * n.x * n.x * a, s * xy, -s * n.x);
    vec3 b = vec3(xy, s + n.y * n.y * a, -n.y);
    return t * (sine * cos(phi)) + b * (sine * sin(phi)) + n * cosine;
}

// Cosine-weighted direction. The Lambertian weight reduces to albedo.
vec3 lambert(vec3 n, vec2 u, out float pdf) {
    float c = sqrt(u.y);
    pdf = c * (1.0 / PI);
    return polar(n, c, sqrt(1.0 - u.y), 2.0 * PI * u.x);
}

float maximum(vec3 v) {
    return max(v.x, max(v.y, v.z));
}

bool survive(inout vec3 weight, int bounce, float probability) {
    if (bounce < 3) return true;
    if (probability <= 0.0 || random() > probability) return false;
    weight /= probability;
    return true;
}
