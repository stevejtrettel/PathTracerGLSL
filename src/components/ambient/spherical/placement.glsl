// A pose acts by an SO(3) rotation of the imaginary coordinates followed
// by left multiplication by c. Left translation preserves tangent coefficients.
Point intrinsic_local(Point p, Point c, mat3 axes) {
    return vec4(transpose(axes) * s3_relative(c, p), dot(c, p));
}

Direction intrinsic_local_direction(Point p, Direction d, Point c, mat3 axes) {
    return transpose(axes) * d;
}

Direction intrinsic_world_normal(Point p, Direction n, Point c, mat3 axes) {
    return axes * n;
}
