// view points back towards the eye. Ink the silhouette and use three bands of colour.
vec3 ink_shade(Hit hit, Direction view) {
    float facing = ambient_dot(view, hit.frame.n, hit.p);
    if (facing < 0.12) return vec3(0.02);

    float band = facing > 0.75 ? 1.0 : facing > 0.40 ? 0.70 : 0.40;
    vec3 color = surface_color(hit) * band;
    if (shadow_probe(hit)) color *= 0.35;
    if (facing < 0.30) color = mix(color, reflection_probe(hit, view), 0.20);
    return color;
}
