// Walk a sampled connection across null interfaces. Every other surface
// blocks direct visibility, including a refractive boundary. Each crossing
// spends the same path budget as a continuation ray.
Spectrum shadow_transmittance(GeodesicSegment segment, int crossings_left) {
    Spectrum T = SPECTRUM_ONE;
    int medium = scene_region_at(segment.ray.origin);
    for (int crossed = 0; crossed <= crossings_left; crossed++) {
        // The backoff only limits the boundary search. Even a flight
        // shorter than the backoff attenuates all the way to the lamp.
        float limit = segment.distance - SHADOW_BACKOFF;
        Hit h;
        bool hit_boundary = limit > 0.0 && scene_intersect(segment.ray, h) && h.t < limit;
        float seg_len = hit_boundary ? h.t : segment.distance;

        int med_mat = material_of(medium);
        if (material_has_medium(med_mat)) {
            T *= medium_transmittance(med_mat, segment.ray, seg_len);
        }

        if (!hit_boundary) return T;                              // reached the light
        if (!is_null_interface(material_of(h.region_owner))) {
            return SPECTRUM_ZERO;                                 // opaque or dielectric: blocked (§6.3 v1)
        }
        medium = h.region_to;                                     // pass through the null interface
        segment = ambient_resume_segment(segment, h);
    }
    return SPECTRUM_ZERO;   // one more crossing than the path's budget: outside the measured set
}
