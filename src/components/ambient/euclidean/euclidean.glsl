// Euclidean Ambient Geometry
// Flat-space geometric operations
// Provides: ambient_geodesic(), ambient_frame(), ambient_dot(), ambient_parallel_transport(),
//           ambient_direction_to()

Point ambient_geodesic(Point origin, Direction dir, float t) {
    return origin + dir * t;
}

// The METRIC-SEAM frame builder: curved-space occupants replace this wholesale.
// Uses Duff et al. 2017 ("Building an Orthonormal Basis, Revisited"): branchless,
// sqrt-free tangent completion (right-handed: cross(t, b) = nn).
Frame ambient_frame(Point p, Direction n) {
    Direction nn = normalize(n);
    float s = nn.z < 0.0 ? -1.0 : 1.0;
    float a = -1.0 / (s + nn.z);
    float b_xy = nn.x * nn.y * a;
    Direction t = Direction(1.0 + s * nn.x * nn.x * a, s * b_xy, -s * nn.x);
    Direction b = Direction(b_xy, s + nn.y * nn.y * a, -nn.y);
    return Frame(p, t, b, nn);
}

float ambient_dot(Direction v1, Direction v2, Point p) {
    return dot(v1, v2);
}

Direction ambient_parallel_transport(Direction v, Point from_p, Point to_p) {
    return v;
}

// The unit direction at `from` of the geodesic to `to` (the normalized log map). Shadow rays
// are aimed with it at their light point.
Direction ambient_direction_to(Point from, Point to) {
    return normalize(to - from);
}
