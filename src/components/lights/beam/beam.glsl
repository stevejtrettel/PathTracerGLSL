// Beam light: a collimated beam with a finite cross-section, the idealized laser. A source that
// is a delta in both position and direction cannot be rendered by an unbiased tracer (the eye
// path would have to meet the beam line exactly, a set of measure zero), so the beam is a disk
// APERTURE (`position` = center, `radius`) emitting in exactly one direction. From any point p
// inside the forward cylinder exactly one emitted ray arrives, so the sample is a pure
// evaluation and reads no random numbers. Outside the cylinder the sample has pdf 0, which the
// NEE techniques treat as an invalid sample.
// A delta light in direction: never hit by BSDF rays, per-light pdf 1, MIS weight 1. Nothing
// folds into `radiance` (E, W/m²): collimated light does not spread, so transmittance is its
// only attenuation, and the shadow walker supplies it. The shadow target is the aperture point
// p - s·direction, so occluders and media between the aperture and p attenuate it and nothing
// behind the aperture blocks it; there is no range parameter, since occlusion ends the beam.
// A visible beam in fog needs nothing extra: distance sampling puts medium vertices on the eye
// ray, and those inside the cylinder connect. Vertex placement ignores the beam, so a thin
// beam in thin fog is noisy at low sample counts.
// The cross-section is a hard-edged disk.
// Its emission is confined to one direction, so the equiangular medium sampler cannot use it
// (no deltaQuery; the Validator rejects it under 'equiangular').
// Light samplers use raw dot() on world-space directions on purpose: they are Euclidean closed
// forms, and a curved ambient space would need its own sampler bodies.
// The BeamLight struct is generated from the descriptor's rows (beam.ts).

LightSample beam_light_sample(BeamLight l, Point p, vec2 xi) {
    LightSample ls;
    vec3  rel    = p - l.position;
    float s      = dot(rel, l.direction);              // axial distance along the beam
    vec3  radial = rel - s * l.direction;
    if (s <= 0.0 || dot(radial, radial) > l.radius * l.radius) {
        ls.pdf = 0.0;                                  // outside the forward cylinder: invalid sample
        return ls;
    }
    ls.wi       = -l.direction;                        // back toward the aperture
    ls.distance = s;                                   // shadow target = the aperture point p - s*direction
    ls.radiance = l.irradiance;                        // nothing folds: collimated (transmittance is the walker's job)
    ls.pdf      = 1.0;                                 // per-light pdf; the dispatcher multiplies in selection
    ls.flags    = LIGHT_DELTA;
    ls.light_id = -1;                                  // the dispatcher sets the real id
    return ls;
}
