float tube_sdf(Point p, Tube s) {
    return asin(clamp(length(p.xz), -1.0, 1.0)) - s.radius;
}
