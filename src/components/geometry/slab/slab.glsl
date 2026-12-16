float slab_sdf(vec3 p, Slab s) {
    return abs(p.y) - s.halfWidth;
}
