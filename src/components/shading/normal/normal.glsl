vec3 normal_shade(Hit hit, Direction view) {
    return 0.5 + 0.5 * hit.frame.n;
}
