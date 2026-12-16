// A finite flight. The ray's initial tangent selects the path. Its length
// is measured from the actual (possibly offset) origin.
struct GeodesicSegment {
    Ray ray;
    float distance;
};

GeodesicSegment ambient_medium_segment(Ray ray, float travel) {
    return GeodesicSegment(ray, travel);
}
