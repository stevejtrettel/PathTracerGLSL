float tube_sdf(Point p, Tube s) {
    return asinh(length(p.xz)) - s.radius;
}
