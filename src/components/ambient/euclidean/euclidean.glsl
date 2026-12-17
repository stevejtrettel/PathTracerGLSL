// In Euclidean space the orthonormal basis is the same at every point.

float spawn_eps_fp(Point p, Direction n) { return fp_uncertainty(p); }

Point ambient_geodesic(Point origin, Direction dir, float t) {
    return origin + dir * t;
}

Direction ambient_parallel_transport(Direction v, Point from_p, Point to_p) {
    return v;
}

Direction ambient_ray_tangent(Direction d, Point p, Point q) {
    return ambient_parallel_transport(d, p, q);
}

Direction ambient_spawn_direction(Direction wi, Point p, Point escaped) {
    return wi;
}

// The unit direction at `from` of the geodesic to `to` (the normalized log map). Shadow rays
// are aimed with it at their light point.
Direction ambient_direction_to(Point from, Point to) {
    return normalize(to - from);
}

float ambient_distance(Point a, Point b) {
    return length(b - a);
}

// Radial coordinates in the current rigid frame.
vec3 ambient_log(Point p) { return p; }
vec4 chart_point(Point p) { return vec4(p, 1.0); }
vec4 chart_relative(Point c, Point p) { return chart_point(p - c); }
float chart_axis(vec4 v) { return v.y; }
float chart_level(float x, float w, float h) { return x - h; }
vec2 chart_plane(vec2 lateral, float x, float w, float h) { return lateral; }
float chart_radius(float r) { return r; }

// Signed transverse length per radian along a unit-speed geodesic.
float ambient_transverse_scale(float t) { return t; }

// For a unique connection with monotone spreading, this vector supplies
// both its initial direction and its transverse scale without a round trip.
vec3 ambient_spread_vector(Point p, Point q) { return q - p; }
float ambient_distance_from_spread(float s) { return s; }
