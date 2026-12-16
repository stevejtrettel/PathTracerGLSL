float slab_sdf(Point p, Slab s) {
    return asin(clamp(abs(p.y), -1.0, 1.0)) - s.halfWidth;
}
