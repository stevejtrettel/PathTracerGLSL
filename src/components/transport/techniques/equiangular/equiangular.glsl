// Sample a scattering distance toward an isotropic point source. The
// space provides the angular change of variables and the spreading at
// that distance. The technique owns the draw and the transport weights.
void equiangular_sample_direct(inout PathState s, int med_mat, float t_max) {
    Point o = s.ray.origin;
    Direction d = s.ray.direction;
    Point pos; Spectrum intensity;
    float select_pdf = lighting_query_delta(random(), pos, intensity, s.ray.wl);

    float pdf_t;
    float t = ambient_equiangular_distance(o, d, t_max, pos, random(), pdf_t);
    if (!(pdf_t > 0.0) || !(select_pdf > 0.0)) return;
    Point p_evt = ambient_geodesic(o, d, t);
    MediumProperties m_evt = scene_medium_properties(med_mat, p_evt, s.ray.wl);
    if (spectrum_is_black(m_evt.sigma_s)) return;

    // Transmittance from the start of the homogeneous segment to the event.
    Spectrum T_seg = spectrum_exp(-(m_evt.sigma_a + m_evt.sigma_s) * t);

    Direction wi;
    float spreading = ambient_equiangular_connection(p_evt, pos, wi);
    GeodesicSegment segment = ambient_target_segment(make_ray(p_evt, wi, s.ray.wl), pos);
    Spectrum vis = shadow_transmittance(segment, shadow_crossings_left(s));
    if (spectrum_is_black(vis)) return;

    // Phase evaluation has no surface cosine. This independent placement
    // requires the scattering coefficient and the point source spreading.
    Direction wo_med = -ambient_ray_tangent(d, o, p_evt);
    s.radiance += s.throughput * T_seg * m_evt.sigma_s * interaction_medium_eval(wi, wo_med, m_evt)
        * (intensity / spreading) * vis / (pdf_t * select_pdf);
}
