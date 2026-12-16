float tube_sdf(vec3 p, Tube s) {
    return length(p.xz) - s.radius;
}
