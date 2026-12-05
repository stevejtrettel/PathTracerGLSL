// Disk area light: sampled uniformly by area with the concentric map (pbrt-v4's
// SampleUniformDiskConcentric, which keeps stratification better than the √u polar map), with
// the pdf converted to solid angle at the shading point: pdf = d² / (π r² · cos θ_l). The area
// π r² is one multiply, written out identically in the sampler and the pdf query.
// `radiance` is Le and carries NO 1/d²: for an area light the falloff is the measure
// conversion. Samples and queries behind the emitter return pdf 0.
// ONE-SIDED: emits from the +normal side. l.normal is normalized by the same unitVec3 the
// analytic disk uses, so the side the light samples and the side a ray hits agree exactly.
// disk_light_pdf must reproduce disk_light_sample's density exactly, or the MIS weights stop
// summing to 1; the two functions sit side by side so they are read and changed together.
// Light samplers use raw dot() on world-space directions on purpose: they are Euclidean closed
// forms, and a curved ambient space would need its own sampler bodies.
// The DiskLight struct is generated from the descriptor's rows (disk.ts).
// Uses concentric_disk and build_basis (core math).

LightSample disk_light_sample(DiskLight l, Point p, vec2 xi) {
    vec3 t, b;
    build_basis(l.normal, t, b);
    vec2 u = l.radius * concentric_disk(xi);
    Point q = l.center + u.x * t + u.y * b;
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

    // pdf_area = 1/(π r²), converted to solid angle at p.
    ls.pdf = d2 / (PI * l.radius * l.radius * cos_l);
    return ls;
}

// The density with which disk_light_sample(l, p, ·) produces direction wi toward the hit point
// light_p. Must match the sampler above. Back side: 0.
float disk_light_pdf(DiskLight l, Point p, Point light_p, Direction wi) {
    float cos_l = dot(l.normal, -wi);
    if (cos_l <= 0.0) return 0.0;
    vec3 d = light_p - p;
    return dot(d, d) / (PI * l.radius * l.radius * cos_l);
}
