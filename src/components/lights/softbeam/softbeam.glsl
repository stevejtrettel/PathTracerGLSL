// Soft beam: a disk aperture emitting into a cone of half-angle δ, a laser with finite
// divergence. It is the hittable counterpart of the delta `beam` kind. A delta beam has zero
// solid angle, so a BSDF-sampled path can never reach it; a soft beam is an ordinary area
// emitter, so a path through curved mirrors or glass can end on the aperture inside the cone
// and score, the way area lights are seen through glass. The chance of that scales with the
// cone's solid angle, so the noise grows as δ → 0, the delta beam's unreachable limit.
//
// It is the disk light with two changes (concentric sampling and the area-to-solid-angle pdf
// are the same):
//   1. The axis `direction` is also the one-sided emitting normal.
//   2. The cone gate multiplies the RADIANCE only. The pdf stays the plain geometric density of
//      sampling the disk: a sample outside the cone is a valid sample with zero radiance, and
//      gating the pdf would make it disagree with the BSDF-side MIS weight. The hit-side
//      emission uses the same step(cos_divergence, axis·ω) gate, through the descriptor's
//      emissionCone fact, so hitting the beam and sampling it see the same emitter.
// `radiance` is Le inside the cone. The irradiance across the aperture is E = Le·π·sin²δ and
// the power Φ = Le·π²·r²·sin²δ.
// softbeam_light_pdf must reproduce softbeam_light_sample's density exactly, or the MIS weights
// stop summing to 1; the two functions sit side by side so they are read and changed together.
// Light samplers use raw dot() on world-space directions on purpose: they are Euclidean closed
// forms, and a curved ambient space would need its own sampler bodies.
// The SoftbeamLight struct is generated from the descriptor's rows (softbeam.ts).
// Uses concentric_disk and build_basis (core math).

LightSample softbeam_light_sample(SoftbeamLight l, Point p, vec2 xi) {
    vec3 t, b;
    build_basis(l.direction, t, b);
    vec2 u = l.radius * concentric_disk(xi);
    Point q = l.position + u.x * t + u.y * b;
    vec3 d = q - p;
    float d2 = dot(d, d);

    LightSample ls;
    ls.wi       = d * inversesqrt(d2);
    ls.distance = sqrt(d2);
    ls.flags    = 0u;                       // non-delta: hittable, MIS-eligible
    ls.light_id = -1;                       // the dispatcher sets the real id

    float cos_l = dot(l.direction, -ls.wi); // emitter-side cosine (the axis is the one-sided normal)
    if (cos_l <= 0.0) { ls.pdf = 0.0; ls.radiance = SPECTRUM_ZERO; return ls; }

    // Cone gate on the radiance; the measure conversion is the disk light's.
    ls.radiance = l.radiance * step(l.cos_divergence, cos_l);
    ls.pdf = d2 / (PI * l.radius * l.radius * cos_l);
    return ls;
}

// The density with which softbeam_light_sample(l, p, ·) produces direction wi: geometric only,
// and deliberately blind to the cone, because the sampler samples the whole disk.
float softbeam_light_pdf(SoftbeamLight l, Point p, Point light_p, Direction wi) {
    float cos_l = dot(l.direction, -wi);
    if (cos_l <= 0.0) return 0.0;
    vec3 d = light_p - p;
    return dot(d, d) / (PI * l.radius * l.radius * cos_l);
}
