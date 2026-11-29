// Directional (distant) light — the delta-in-DIRECTION class's first occupant
// (impl-plan-directional-beam): uniform irradiance E from a fixed direction — the sun.
// Delta light: never hittable, per-light pdf = 1, MIS weight 1 (§6.4). NOTHING folds
// into radiance — a distant source has no 1/d² and no angular falloff; `irradiance` is
// E (W/m², measured ⊥ to the propagation direction — the dimensional ladder's delta-direction
// rung) and the BSDF's cosine supplies surface obliquity as always. distance = MAX_DIST,
// like the environment (sampler_cdf.glsl): the sun sits at the far clip, the declared
// scene-scale truncation — geometry and an ambient medium beyond MAX_DIST are cut, so an
// ambient medium attenuates the sun over MAX_DIST exactly as it does the sky beside it
// (witness `sun-haze`).
// ANISOTROPIC delta — deliberately NO deltaQuery fact (there is no position to place
// the equiangular pivot at; the Validator rejects under 'equiangular', spot's path).
// METRIC EXEMPTION (trace-loop contract): raw dot() on world-space physical directions is
// deliberate — light samplers are Euclidean closed forms; curved spaces get new bodies (§5.3).
// Provides (struct GENERATED from descriptor rows): directional_light_sample().
// Depends on: LightSample, LIGHT_DELTA, Point, Spectrum.

LightSample directional_light_sample(DirectionalLight l, Point p, vec2 xi) {
    LightSample ls;
    ls.wi       = -l.direction;    // direction = PROPAGATION (spot's convention); wi points back at the source
    ls.distance = MAX_DIST;        // the far clip, as for the environment
    ls.radiance = l.irradiance;    // nothing folds (no falloff; transmittance is the walker's job)
    ls.pdf      = 1.0;             // per-light pdf; selection pdf applied by the dispatcher
    ls.flags    = LIGHT_DELTA;
    ls.light_id = -1;              // dispatcher sets the real id
    return ls;
}
