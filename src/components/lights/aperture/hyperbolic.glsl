// Uniform intrinsic area, converted to solid angle at the receiver.
float h3_disk_density(float cosine, float halfScale, float sd2) {
    return sd2 / (disk_area_from_chart_radius(halfScale) * cosine);
}

ApertureDraw aperture_sample(Disk disk, Point p, vec2 xi) {
    float level = h3_disk_level(p, disk);
    if (level <= 0.0) return aperture_miss();

    // Uniform intrinsic area since dA = sinh(ρ) dρ dφ = 4 du.x du.y.
    float halfScale = ambient_transverse_scale(0.5 * disk.radius);
    Point y = h3_disk_point(disk, halfScale * concentric_disk(xi));
    vec3 toLight = ambient_spread_vector(p, y);
    float sd2 = dot(toLight, toLight);
    if (sd2 <= 0.0) return aperture_miss();
    float cosine = disk_incidence_cosine(level, sd2);
    ApertureDraw draw;
    draw.wi = toLight * inversesqrt(sd2);
    draw.distance = ambient_distance_from_spread(sqrt(sd2));
    draw.cosine = cosine;
    draw.pdf = h3_disk_density(cosine, halfScale, sd2);
    return draw;
}

// Reconstruct the unique segment from the original query and actual hit.
// The continuation ray's direction lives at its offset origin.
float aperture_pdf(Disk disk, Point p, Point light_p, Direction wi) {
    float level = h3_disk_level(p, disk);
    vec3 toLight = ambient_spread_vector(p, light_p);
    float sd2 = dot(toLight, toLight);
    if (level <= 0.0 || sd2 <= 0.0) return 0.0;
    return h3_disk_density(disk_incidence_cosine(level, sd2), ambient_transverse_scale(0.5 * disk.radius), sd2);
}
