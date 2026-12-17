// H^3 of curvature -1. Point x represents (x, sqrt(1+|x|²)).
// Directions are coefficients in the frame obtained by the boost B(x) from the pole.
// Metric products and tangent frame construction therefore use orthonormal.glsl.
float h3_time(Point x) {
    return sqrt(1.0 + dot(x, x));
}

// On the hyperboloid (x, w) with w = sqrt(1 + |x|²), the induced metric is
// ds² = |dx_perp|² + |dx_par|² / w². By Lagrange's identity, the worst-case
// intrinsic normal error from a coordinate error |dx| <= e along unit normal n
// is e * sqrt(1 + |x x n|²) / w, mapped to intrinsic arc length via asinh.
float spawn_eps_fp(Point p, Direction n) {
    vec3 c = cross(p, n);
    float err = fp_uncertainty(p) * (sqrt(1.0 + dot(c, c)) / h3_time(p));
    return max(FP_UNCERTAINTY_ABS, asinh(err));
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

// Spatial part of B(x)^-1 Y, of length sinh(distance(X, Y)).
// Matches CPU hyperbolicRelative: outward steps (x·y <= 0) add with the same sign;
// inward steps (x·y > 0) decompose along x/|x| and rationalize w - r = 1/(w + r) and
// t - y_par = (1 + |perp|²)/(t + y_par) so O(e^{2r}) terms never cancel.
vec3 h3_relative(Point x, Point y) {
    vec3 d = y - x;
    if (dot(d, d) == 0.0) return vec3(0.0);
    float xy = dot(x, y);
    float w = h3_time(x);
    float t = h3_time(y);
    if (xy <= 0.0) {
        return y - x * (t - xy / (1.0 + w));
    }
    float r = length(x);
    vec3 dir = x / r;
    float yh = xy / r;
    bool near = dot(d, d) < dot(y, y);
    float kd = near ? dot(dir, d) : yh;
    vec3 u = (near ? d : y) - kd * dir;
    float perp2 = dot(u, u);
    float tMinusYpar = (1.0 + perp2) / (t + yh);
    float axial = near
        ? (kd * (1.0 + t / (w + r) + r * tMinusYpar) - r * perp2) / (w + t)
        : yh / (w + r) - r * tMinusYpar;
    return u + dir * axial;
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
    // Between boost frames, transport is a rotation whose axis times tan(angle/2) is k.
    // Expanding (1 + w_x)(1 + w_y) - x·y as 1 + w_x + w_y + cosh(d) keeps the denominator
    // strictly positive even when w_x*w_y rounds to x·y at large radius.
    float denom = 1.0 + h3_time(x) + h3_time(y) + h3_time(h3_relative(x, y));
    vec3 k = cross(y - x, x) / denom;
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
