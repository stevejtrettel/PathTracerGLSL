// A Lambertian aperture emits the same radiance in every front direction.
LightSample disk_light_sample(DiskLight l, Point p, vec2 xi) {
    Disk d = Disk(l.center, l.radius, l.normal);
    return aperture_light(aperture_sample(d, p, xi), l.radiance);
}

float disk_light_pdf(DiskLight l, Point p, Point light_p, Direction wi) {
    return aperture_pdf(Disk(l.center, l.radius, l.normal), p, light_p, wi);
}
