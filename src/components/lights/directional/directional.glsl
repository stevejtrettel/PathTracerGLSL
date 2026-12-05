// Directional (distant) light: uniform irradiance E (W/m², measured perpendicular to the beam)
// arriving from one direction, like the sun. A delta light in direction: never hit by BSDF rays,
// per-light pdf 1, MIS weight 1. Nothing folds into `radiance`: a distant source has no 1/d²
// and no angular falloff, and the BSDF's cosine supplies the obliquity at the surface.
// `direction` is the PROPAGATION direction (the way the light travels, as for spot lights), so
// wi = -direction.
// distance = MAX_DIST, the far clip, as for the environment: the sun sits at the declared
// scene-scale truncation, so geometry and ambient media beyond MAX_DIST neither shadow nor
// attenuate it.
// It has no position, so the equiangular medium sampler cannot use it (no deltaQuery; the
// Validator rejects it under 'equiangular').
// Light samplers use raw dot() on world-space directions on purpose: they are Euclidean closed
// forms, and a curved ambient space would need its own sampler bodies.
// The DirectionalLight struct is generated from the descriptor's rows (directional.ts).

LightSample directional_light_sample(DirectionalLight l, Point p, vec2 xi) {
    LightSample ls;
    ls.wi       = -l.direction;    // direction is the propagation direction; wi points back at the source
    ls.distance = MAX_DIST;        // the far clip, as for the environment
    ls.radiance = l.irradiance;    // nothing folds: no falloff; transmittance is the shadow walker's job
    ls.pdf      = 1.0;             // per-light pdf; the dispatcher multiplies in selection
    ls.flags    = LIGHT_DELTA;
    ls.light_id = -1;              // the dispatcher sets the real id
    return ls;
}
