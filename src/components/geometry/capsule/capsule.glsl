float capsule_sdf(vec3 p, Capsule s) {
    vec3 q = p;
    q.y -= clamp(q.y, -s.halfHeight, s.halfHeight);
    return length(q) - s.radius;
}
