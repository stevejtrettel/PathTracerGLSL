// Direction components are measured in an orthonormal basis at the point.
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

