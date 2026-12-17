// Unit quaternions (xyz,w). A direction d at p means the R4 tangent p*(d,0).
// Every point has unit norm, including the pole where xyz vanishes.
// Reconstructing a hit by sin/cos has angular error at that same scale.
float spawn_eps_fp(Point p, Direction n) { return FP_UNCERTAINTY_REL; }

vec3 s3_relative(Point p, Point q) {
    return p.w * q.xyz - q.w * p.xyz - cross(p.xyz, q.xyz);
}

Point ambient_geodesic(Point p, Direction d, float t) {
    vec4 v = vec4(p.w * d + cross(p.xyz, d), -dot(p.xyz, d));
    return normalize(cos(t) * p + sin(t) * v);
}

float ambient_distance(Point p, Point q) {
    float chord = length(p + q);
    return chord == 0.0 ? PI : 2.0 * atan(length(p - q), chord);
}

// Short arc between distinct, non-antipodal endpoints.
Direction ambient_direction_to(Point p, Point q) {
    return normalize(s3_relative(p, q));
}

// Re-aim from an escaped origin. The remaining travel before the
// offset selects the branch. Near a focus an offset of eps changes
// the aim by O(eps / |sin(travel)|), so keep the transported tangent.
float s3_aim_arc(Point origin, Point target, float travel, float eps, inout Direction direction) {
    float spread = sin(travel);
    if (spread * spread <= eps) return travel;
    float shortArc = ambient_distance(origin, target);
    Direction toward = ambient_direction_to(origin, target);
    bool longArc = travel > PI;
    direction = longArc ? -toward : toward;
    return longArc ? TWO_PI - shortArc : shortArc;
}

Direction s3_transport_near(Direction v, vec3 a, float c) {
    return v - cross(a, v) + cross(a, cross(a, v)) / (1.0 + c);
}

// In the left frame parallel transport rotates by minus the arc length
// about its initial direction. The short arc is ambiguous at the antipode.
Direction ambient_parallel_transport(Direction v, Point p, Point q) {
    vec3 a = s3_relative(p, q);
    float c = dot(p, q);
    // Avoid division by 1+c near the antipode. For small offsets use the
    // double cross form, which also gives identity at coincident points.
    if (c < 0.0) {
        vec3 axis = normalize(a);
        return c * v - cross(a, v) + (1.0 - c) * axis * dot(axis, v);
    }
    return s3_transport_near(v, a, c);
}

// Along p*exp(t*d), the derivative in the left frame is always d,
// even at t=pi and after a complete circuit.
Direction ambient_ray_tangent(Direction d, Point p, Point q) {
    return d;
}

Direction ambient_spawn_direction(Direction wi, Point p, Point escaped) {
    // The normal escape is always a short step, so 1 + cos(t) is near 2.
    return normalize(s3_transport_near(wi, s3_relative(p, escaped), dot(p, escaped)));
}

// Resolve the axes exactly. A dot product can yield negative zero, and
// SwiftShader can return pi for atan(-0, positive) at a sphere centre.
float s3_angle(float y, float x) {
    if (y == 0.0) return x < 0.0 ? PI : 0.0;
    return x == 0.0 ? sign(y) * (0.5 * PI) : atan(y, x);
}
// Short logarithm. At the exact antipode choose +X, preserving the
// radius pi even though there is no preferred direction.
vec3 ambient_log(Point p) {
    float r = length(p.xyz);
    if (r == 0.0) return vec3(p.w < 0.0 ? PI : 0.0, 0, 0);
    return p.xyz * (s3_angle(r, p.w) / r);
}
vec4 chart_point(Point p) { return p; }
vec4 chart_relative(Point c, Point p) { return vec4(s3_relative(c, p), dot(c, p)); }
float chart_axis(vec4 v) { return s3_angle(v.y, v.w); }
float chart_level(float x, float w, float h) { return x * cos(h) - w * sin(h); }
// Rotate the plane foot back to the pole. The signed fourth component
// distinguishes radii on opposite sides of the equator.
vec2 chart_plane(vec2 lateral, float x, float w, float h) {
    return ambient_log(vec4(lateral, 0.0, w * cos(h) + x * sin(h))).xy;
}
float chart_radius(float r) { return sin(r); }

// Signed transverse length per radian along a unit-speed geodesic.
float ambient_transverse_scale(float t) { return sin(t); }
