// In E³ and H³, transverse scale increases strictly with distance.
// One relative vector gives both the initial tangent and the scale.
Aim ambient_aim(Point p, Point q) {
    vec3 w = ambient_spread_vector(p, q);
    float j = dot(w, w);
    Direction v = j > 0.0 ? w * inversesqrt(j) : vec3(0.0);
    return Aim(v, ambient_distance_from_spread(sqrt(j)), j);
}
