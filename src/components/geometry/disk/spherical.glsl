vec4 disk_pole(Disk d) {
    return vec4(d.center.w * d.normal + cross(d.center.xyz, d.normal), -dot(d.center.xyz, d.normal));
}

Direction disk_normal(Point p, Disk d) {
    return normalize(s3_relative(p, disk_pole(d)));
}

// Along a great circle the plane level is a cos(t) + b sin(t).
// Solve for the first positive root directly, avoiding subtraction of
// nearly equal angles for a crossing close to the ray origin.
bool s3_disk_crossing(Point p, Direction wi, Disk d, float a, float b, out float t) {
    if (a == 0.0 && b == 0.0) return false;
    t = a == 0.0 ? PI : s3_angle(abs(a), -sign(a) * b);
    Point q = a == 0.0 ? -p : ambient_geodesic(p, wi, t);
    if (ambient_distance(d.center, q) <= d.radius) return true;
    // The other plane crossing is antipodal and may be inside the disk.
    t += PI;
    return ambient_distance(d.center, -q) <= d.radius;
}

bool disk_intersect(Ray ray, Disk d, out float t) {
    vec4 n = disk_pole(d);
    float a = dot(ray.origin, n);
    float b = dot(ray.direction, s3_relative(ray.origin, n));
    return s3_disk_crossing(ray.origin, ray.direction, d, a, b, t);
}

vec2 disk_uv(Point p, Disk d) {
    vec3 t, b;
    build_basis(d.normal, t, b);
    vec3 v = s3_relative(d.center, p);
    float angle = chart_angle(vec2(dot(v,t), dot(v,b)));
    return vec2(ambient_distance(d.center, p) / d.radius, angle / TWO_PI + 0.5);
}

// If p or -p lies on the disk, a roundoff residual in its plane level
// can swap a full lap with a zero-length hit, or the two sides at π.
// Only the original query gets a tolerance. Spawned rays are offset.
float s3_disk_query_level(Disk d, Point p, vec4 n) {
    float a = dot(p, n);
    if (abs(a) <= spawn_eps_fp(p, d.normal) && abs(dot(d.center, p)) >= cos(d.radius)) return 0.0;
    return a;
}

// Plane crossings alternate between the two faces. At a focus
// the initial slope selects the incident side of the first crossing.
bool s3_disk_front(float level, float slope, float travel) {
    bool firstFront = level == 0.0 ? slope > 0.0 : level > 0.0;
    return (travel <= PI) == firstFront;
}
