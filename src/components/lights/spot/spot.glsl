// A spot emits within a cone in the tangent space at the lamp. Reverse
// the arriving tangent there to measure the outgoing angle. The direction
// at the receiver belongs to a different frame.
LightSample spot_light_sample(SpotLight l, Point p, vec2 xi) {
    Aim a = sample_light_connection(ambient_aim(p, l.position), xi);
    LightSample ls;
    ls.wi = a.direction;
    ls.distance = a.distance;
    if (a.spread2 <= 0.0) { ls.pdf = 0.0; return ls; }
    Direction outgoing = -ambient_ray_tangent(a.direction, p, l.position);
    float cosine = ambient_dot(l.direction, outgoing, l.position);
    float falloff = smoothstep(l.cos_falloff_end, l.cos_falloff_start, cosine);
    ls.radiance = l.intensity * (falloff / a.spread2);
    ls.pdf = light_connection_pmf();
    ls.flags = LIGHT_DELTA;
    ls.light_id = -1;
    return ls;
}
