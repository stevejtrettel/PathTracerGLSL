// The cone is relative to the geometric normal at the aperture point.
// A draw outside the cone has zero radiance but keeps its density.
LightSample softbeam_light_sample(SoftbeamLight l, Point p, vec2 xi) {
    Disk d = Disk(l.position, l.radius, l.direction);
    ApertureDraw draw = aperture_sample(d, p, xi);
    return aperture_light(draw, l.radiance * step(l.cos_divergence, draw.cosine));
}

float softbeam_light_pdf(SoftbeamLight l, Point p, Point light_p, Direction wi) {
    return aperture_pdf(Disk(l.position, l.radius, l.direction), p, light_p, wi);
}
