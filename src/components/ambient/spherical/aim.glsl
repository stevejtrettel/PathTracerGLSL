// In the left frame the vector part of p⁻¹q is sin(d) times the
// initial tangent. Its norm alone cannot distinguish d from π − d.
Aim ambient_aim(Point p, Point q) {
    vec3 w = s3_relative(p, q);
    float j = dot(w, w);
    Direction v = j > 0.0 ? w * inversesqrt(j) : vec3(0.0);
    return Aim(v, ambient_distance(p, q), j);
}

// Reversing the initial direction changes the travel, but not sin²(d).
Aim ambient_other_aim(Aim first) {
    return Aim(-first.direction, TWO_PI - first.distance, first.spread2);
}
