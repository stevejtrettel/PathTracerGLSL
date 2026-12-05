// Point light: all of its power at one position, with radiant intensity I (W/sr) in every
// direction. A delta light: the sample below is the only direction that receives light, the
// 1/d² falloff is folded into `radiance`, and the per-light pdf is 1 (the dispatcher multiplies
// in the selection probability). A BSDF ray can never hit it, so it has no pdf function and MIS
// gives its sample weight 1.
// Light samplers use raw dot() on world-space directions on purpose: they are Euclidean closed
// forms, and a curved ambient space would need its own sampler bodies.
// The PointLight struct is generated from the descriptor's rows (point.ts).

LightSample point_light_sample(PointLight l, Point p, vec2 xi) {
    vec3 d = l.position - p;
    float d2 = dot(d, d);

    LightSample ls;
    ls.wi       = d * inversesqrt(d2);
    ls.distance = sqrt(d2);
    ls.radiance = l.intensity / d2;    // delta light: the 1/d² falloff is part of the radiance
    ls.pdf      = 1.0;                 // per-light pdf; the dispatcher multiplies in selection
    ls.flags    = LIGHT_DELTA;
    ls.light_id = -1;                  // the dispatcher sets the real id
    return ls;
}
