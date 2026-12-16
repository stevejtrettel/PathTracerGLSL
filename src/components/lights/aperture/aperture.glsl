// wi lives at the query. The cosine is measured at the emitting point.
// Ordinary disk lamps do not read the cosine field and lowering removes it.
struct ApertureDraw {
    Direction wi;
    float distance;
    float pdf;
    float cosine;
};

ApertureDraw aperture_miss() {
    ApertureDraw draw;
    draw.wi = vec3(0.0);
    draw.distance = 0.0;
    draw.pdf = 0.0;
    draw.cosine = 0.0;
    return draw;
}

LightSample aperture_light(ApertureDraw draw, Spectrum radiance) {
    LightSample ls;
    ls.wi = draw.wi;
    ls.distance = draw.distance;
    ls.pdf = draw.pdf;
    ls.radiance = radiance;
    ls.flags = 0u;
    ls.light_id = -1;
    return ls;
}
