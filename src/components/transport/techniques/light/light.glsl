// T2 — LIGHT SAMPLING / NEE, surface site (included when NEE is on).
// Both edge endpoints known immediately: sample, shadow-test, score — all local.
// Provides: light_sample_direct().
// Depends on: PathState core, combiner_w_light (generated), lighting_sample,
//             shadow_transmittance, shadow_crossings_left (generated), material_has_nondelta_lobes,
//             interaction_surface_eval, ambient_shadow_segment, ambient_dot.

void light_sample_direct(inout PathState s, Hit hit, int mat, Direction wo, MaterialProperties props) {
    // Pure-delta materials skip NEE: their eval is zero, the march would be wasted.
    if (!material_has_nondelta_lobes(mat)) return;
    LightSample ls = lighting_sample(light_query_surface(mat, hit), random2(), hit.wl);
    if (!(ls.pdf > 0.0) || spectrum_is_black(ls.radiance)) return;
    // Evaluate BSDF & cosine BEFORE tracing the shadow ray: skips occluded/below-horizon
    // and TIR samples without paying for a shadow traversal.
    float cos_i = light_surface_cos(ls.wi, hit);                         // transport applies the cosine (metric)
    if (!(cos_i > 0.0)) return;
    Spectrum f = interaction_surface_eval(mat, ls.wi, wo, hit, props);   // bare f (§2.2)
    if (spectrum_is_black(f)) return;
    GeodesicSegment segment = ambient_shadow_segment(hit, ls.wi, ls.distance);
    Spectrum vis = shadow_transmittance(segment, shadow_crossings_left(s));
    if (spectrum_is_black(vis)) return;
    s.radiance += s.throughput * ls.radiance * f * cos_i * vis * combiner_w_light(mat, ls, wo, hit, props) / ls.pdf;
}
