// Uniform disk area converted to solid angle at p.
ApertureDraw aperture_sample(Disk d, Point p, vec2 xi) {
    Point y = disk_point(d, d.radius * concentric_disk(xi));
    vec3 v = ambient_spread_vector(p, y);
    float d2 = dot(v, v);
    if (d2 <= 0.0) return aperture_miss();
    ApertureDraw draw;
    draw.wi = v * inversesqrt(d2);
    float cosine = dot(d.normal, -draw.wi);
    if (cosine <= 0.0) return aperture_miss();
    draw.distance = ambient_distance_from_spread(sqrt(d2));
    draw.cosine = cosine;
    draw.pdf = d2 / (disk_area_from_chart_radius(d.radius) * cosine);
    return draw;
}

float aperture_pdf(Disk d, Point p, Point light_p, Direction wi) {
    float cosine = dot(d.normal, -wi);
    if (cosine <= 0.0) return 0.0;
    vec3 v = ambient_spread_vector(p, light_p);
    return dot(v, v) / (disk_area_from_chart_radius(d.radius) * cosine);
}
