// The sample selects the path. Stop short of the emitting surface.
Spectrum shadow_transmittance(GeodesicSegment segment, int crossings_left) {
    float maxDist = segment.distance - SHADOW_BACKOFF;
    return scene_intersect_any(segment.ray, maxDist) ? SPECTRUM_ZERO : SPECTRUM_ONE;
}
