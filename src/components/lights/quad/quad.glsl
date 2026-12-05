// Quad area light: a parallelogram sampled uniformly by area (pdf_area = 1/A), with the pdf
// converted to solid angle at the shading point: pdf = d² / (A · cos θ_l).
// `radiance` is Le and carries NO 1/d²: for an area light the falloff is the measure
// conversion, so dividing by the pdf applies d²/cos θ_l exactly once. Folding 1/d² into the
// radiance as well would count it twice.
// ONE-SIDED: emits from the cross(edge1, edge2) side. `normal` and `area` are struct fields
// computed on the CPU with the same quadNormal the analytic quad uses, so the side the light
// samples and the side a ray hits agree exactly.
// Samples and queries behind the emitter return pdf 0. (Returning pdf 1 with zero radiance
// would be wrong: a positive pdf still enters the MIS weights.)
// quad_light_pdf must reproduce quad_light_sample's density exactly, or the MIS weights stop
// summing to 1; the two functions sit side by side so they are read and changed together.
// Light samplers use raw dot() on world-space directions on purpose: they are Euclidean closed
// forms, and a curved ambient space would need its own sampler bodies.
// The QuadLight struct is generated from the descriptor's rows (quad.ts).

LightSample quad_light_sample(QuadLight l, Point p, vec2 xi) {
    Point q = l.corner + xi.x * l.edge1 + xi.y * l.edge2;
    vec3 d = q - p;
    float d2 = dot(d, d);

    LightSample ls;
    ls.wi       = d * inversesqrt(d2);
    ls.distance = sqrt(d2);
    ls.radiance = l.radiance;               // no distance falloff: it is in the pdf
    ls.flags    = 0u;                       // non-delta: hittable, MIS-eligible
    ls.light_id = -1;                       // the dispatcher sets the real id

    float cos_l = dot(l.normal, -ls.wi);    // emitter-side cosine
    if (cos_l <= 0.0) { ls.pdf = 0.0; return ls; }   // behind the emitter: invalid sample

    // pdf_area = 1/A, converted to solid angle at p.
    ls.pdf = d2 / (l.area * cos_l);
    return ls;
}

// The density with which quad_light_sample(l, p, ·) produces direction wi toward the hit point
// light_p. Must match the sampler above. Back side: 0.
float quad_light_pdf(QuadLight l, Point p, Point light_p, Direction wi) {
    float cos_l = dot(l.normal, -wi);
    if (cos_l <= 0.0) return 0.0;
    vec3 d = light_p - p;
    return dot(d, d) / (l.area * cos_l);
}
