// Signed sinh of the distance to the disk's supporting plane.
float h3_disk_level(Point p, Disk d) {
    return dot(h3_relative(d.center, p), d.normal);
}

// In the equal-area chart below a disk of radius r has Euclidean
// chart radius S(r/2). Each unit of chart area covers four surface units.
float disk_area_from_chart_radius(float halfScale) { return 4.0 * PI * halfScale * halfScale; }

// A geodesic leaving the plane has level sinh(t) times its initial
// normal component. Reverse that identity for a known connection.
float disk_incidence_cosine(float level, float spread2) { return level * inversesqrt(spread2); }

// Equal-area coordinates u = sinh(ρ/2) (cos φ, sin φ) in the centre frame.
// The double-angle formulas give sinh(ρ) and cosh(ρ) without solving for ρ.
Point h3_disk_point(Disk d, vec2 u) {
    vec3 t, b;
    build_basis(d.normal, t, b);
    float s2 = dot(u, u);
    vec3 v = 2.0 * sqrt(1.0 + s2) * (u.x * t + u.y * b);
    return h3_boost(d.center, vec4(v, 1.0 + 2.0 * s2));
}

// Boost the centre-frame plane normal to the ray frame.
vec3 disk_normal_at(Point p, Disk d, float level) {
    float b = dot(d.center, d.normal);
    vec3 n = d.normal + d.center * (b / (1.0 + h3_time(d.center)));
    return n + p * ((level - b) / (1.0 + h3_time(p)));
}

Direction disk_normal(Point p, Disk d) {
    return normalize(disk_normal_at(p, d, 0.0));
}

bool disk_intersect(Ray ray, Disk d, out float t) {
    float a = h3_disk_level(ray.origin, d);
    vec3 n = disk_normal_at(ray.origin, d, a);
    float b = dot(n, ray.direction);
    if (a * b >= 0.0) return false;
    vec3 transverse = n - b * ray.direction;
    float gap = 1.0 - dot(transverse, transverse);
    if (gap <= 0.0) return false;
    t = asinh(abs(a) * inversesqrt(gap));
    return ambient_distance(d.center, ambient_geodesic(ray.origin, ray.direction, t)) <= d.radius;
}

vec2 disk_uv(Point p, Disk d) {
    vec3 t, b;
    build_basis(d.normal, t, b);
    vec3 v = h3_relative(d.center, p);
    float angle = chart_angle(vec2(dot(v,t), dot(v,b)));
    return vec2(ambient_distance(d.center, p) / d.radius, angle / TWO_PI + 0.5);
}
