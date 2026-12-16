// One first arrival in each direction. xi.x was used for lamp selection.
float light_connection_pmf() { return 0.5; }

Aim sample_light_connection(Aim first, vec2 xi) {
    if (xi.y < light_connection_pmf()) return first;
    return ambient_other_aim(first);
}
