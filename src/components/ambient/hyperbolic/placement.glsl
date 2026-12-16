// Inverse boost to the anchor, then express the result in object axes.
// The boost sends the geodesic through p and c to a radial geodesic.
// Along it, the boost-frame coordinates are parallel.
Point intrinsic_local(Point p, Point c, mat3 axes) {
    return transpose(axes) * h3_relative(c, p);
}

Direction intrinsic_local_direction(Point p, Direction d, Point c, mat3 axes) {
    return transpose(axes) * ambient_parallel_transport(d, p, c);
}

Direction intrinsic_world_normal(Point p, Direction n, Point c, mat3 axes) {
    return ambient_parallel_transport(axes * n, c, p);
}
