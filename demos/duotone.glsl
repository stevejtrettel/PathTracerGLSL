vec3 duotone_shade(Hit hit, Direction view) {
    float facing = ambient_dot(view, hit.frame.n, hit.p);
    if (facing < 0.15) return vec3(0.03);
    vec3 pigment = surface_color(hit);
    return facing > 0.6 ? pigment : 0.5 * pigment;
}
