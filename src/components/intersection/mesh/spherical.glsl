// In the chart centred at c, projection divides xyz by w, for w > 0 only.
// w(t) peaks at phase a. On that hemisphere z(t) = base + slope*tan(t-a).
// An observer inside it can visit twice, once on each side of the seam t=0.
bool mesh_chart_ray(Ray ray, Point c, float radius, float limit, int arc,
                    out vec3 ro, out vec3 rd, out float bound, out vec2 clockData) {
    vec3 x = s3_relative(c, ray.origin);
    float w = dot(c, ray.origin);
    vec3 y = w * ray.direction + cross(x, ray.direction);
    float b = -dot(x, ray.direction);
    float r2 = w*w + b*b;
    if (r2 * (1.0 + radius*radius) < 1.0) return false;
    float a = (w == 0.0 ? sign(b) * 0.5 * PI : atan(b, w)) + float(arc) * TWO_PI;
    float span = atan(radius);
    float lo = max(0.0, a - span);
    float hi = min(min(TWO_PI, limit), a + span);
    if (hi <= lo) return false;
    rd = (w*y - b*x) / r2;
    float start = tan(lo - a);
    ro = (w*x + b*y) / r2 + rd * start;
    bound = tan(hi - a) - start;
    clockData = vec2(a, start);
    return true;
}

float mesh_arc_length(vec2 clockData, float s, vec3 z) {
    return clockData.x + atan(clockData.y + s);
}

// Pull the chart plane (n, -dot(n,z)) back through the tangent basis at p.
vec3 mesh_chart_normal(Point c, Point p, vec3 z, vec3 n) {
    vec3 x = s3_relative(c, p);
    return normalize(dot(c, p)*n + cross(n, x) + dot(n, z)*x);
}
