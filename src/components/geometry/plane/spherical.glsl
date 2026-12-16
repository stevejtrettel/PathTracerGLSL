// A great two-sphere is the intersection with the R4 hyperplane N·p = 0.
// Offset h is its signed distance at the pole for |h| <= pi/2.
vec4 s3_plane_normal(Plane pl) {
    return vec4(cos(pl.offset) * pl.normal, sin(pl.offset));
}

bool plane_intersect(Ray ray, Plane pl, out float t) {
    vec4 n = s3_plane_normal(pl);
    float a = dot(ray.origin, n);
    float b = dot(ray.direction, s3_relative(ray.origin, n));
    // a cos(t) + b sin(t) = 0. A ray in the plane has no isolated hit.
    if (a == 0.0) {
        t = PI;
        return b != 0.0;
    }
    t = b == 0.0 ? 0.5 * PI : atan(-a, b);
    if (t <= 0.0) t += PI;
    return t > 0.0;
}

Direction plane_normal(Point p, Plane pl) {
    return normalize(s3_relative(p, s3_plane_normal(pl)));
}
