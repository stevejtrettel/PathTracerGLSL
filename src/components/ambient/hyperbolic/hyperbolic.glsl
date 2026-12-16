// H^3 of curvature -1. Point x represents (x, sqrt(1+|x|²)).
// Directions are coefficients in the frame obtained by the boost B(x) from the pole.
// Metric products and tangent frame construction therefore use orthonormal.glsl.
float spawn_eps_fp(Point p) { return fp_uncertainty(p); }

float h3_time(Point x) {
    return sqrt(1.0 + dot(x, x));
}

// A unit plane normal gives level = sinh(signed distance). Some WebGL
// implementations evaluate asinh(x) via log(x + sqrt(1+x²)), which can
// lose even the sign for large negative levels along an escaping ray.
float h3_plane_distance(float level) {
    return sign(level) * asinh(abs(level));
}

// Apply B(x) to a local hyperboloid point whose time coordinate is known.
Point h3_boost(Point x, vec4 local) {
    return local.xyz + x * (local.w + dot(x, local.xyz) / (1.0 + h3_time(x)));
}

// Spatial part of B(x)^-1 Y, of length sinh(distance(X,Y)). Apply the
// inverse boost to Y-X instead of subtracting two large boosted positions.
vec3 h3_relative(Point x, Point y) {
    vec3 delta = y - x;
    float w = h3_time(x);
    float dw = dot(delta, y + x) / (h3_time(y) + w);
    return delta + x * (dot(x, delta) / (1.0 + w) - dw);
}

float ambient_distance(Point x, Point y) {
    return asinh(length(h3_relative(x, y)));
}

Direction ambient_direction_to(Point x, Point y) {
    return normalize(h3_relative(x, y));
}

Point ambient_geodesic(Point x, Direction d, float t) {
    // Spatial part of cosh(t) X + sinh(t) B(x)(d,0).
    vec3 tangent = d + x * (dot(x, d) / (1.0 + h3_time(x)));
    return cosh(t) * x + sinh(t) * tangent;
}

Direction ambient_parallel_transport(Direction v, Point x, Point y) {
    // Between boost frames, transport is a rotation. Its axis times
    // tan(angle/2) is k. This form also works for coincident points.
    vec3 k = cross(y, x) / ((1.0 + h3_time(x)) * (1.0 + h3_time(y)) - dot(x, y));
    return v + (2.0 / (1.0 + dot(k, k))) * cross(k, v + cross(k, v));
}

Direction ambient_ray_tangent(Direction d, Point p, Point q) {
    return ambient_parallel_transport(d, p, q);
}

Direction ambient_spawn_direction(Direction wi, Point p, Point escaped) {
    // Trigonometric samplers can return |wi| off by ~2e-4 on WebGL.
    // Geodesic arclength and the perpendicular projection require a unit vector.
    return normalize(ambient_parallel_transport(wi, p, escaped));
}

// The spatial radius is sinh(distance). The two transverse components
// survive a boost along a plane normal unchanged.
float h3_log_scale(float r) { return r == 0.0 ? 1.0 : asinh(r) / r; }
vec3 ambient_log(Point p) { return h3_log_scale(length(p)) * p; }
vec4 chart_point(Point p) { return vec4(p, h3_time(p)); }
vec4 chart_relative(Point c, Point p) { return chart_point(h3_relative(c, p)); }
float chart_axis(vec4 v) { return asinh(v.y / sqrt(1.0 + dot(v.xz, v.xz))); }
float chart_level(float x, float w, float h) { return x * cosh(h) - w * sinh(h); }
vec2 chart_plane(vec2 lateral, float x, float w, float h) {
    return h3_log_scale(length(lateral)) * lateral;
}
float chart_radius(float r) { return sinh(r); }

// Signed transverse length per radian along a unit-speed geodesic.
float ambient_transverse_scale(float t) { return sinh(t); }

// For a unique connection with monotone spreading, this vector supplies
// both its initial direction and its transverse scale without a round trip.
vec3 ambient_spread_vector(Point p, Point q) { return h3_relative(p, q); }
float ambient_distance_from_spread(float s) { return asinh(s); }
