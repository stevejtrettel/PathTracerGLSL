float slab_sdf(Point p, Slab s) {
    return asinh(abs(p.y)) - s.halfWidth;
}
