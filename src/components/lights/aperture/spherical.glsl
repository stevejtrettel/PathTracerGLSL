// The centre ball encloses the disk. Viewed from outside both that
// ball and its antipode, its short-arc directions fit in one cone.
// Only one arc enters the emitting face. On the long arc the ray
// crosses -y before y, so only radii smaller than pi-r can be visible.
// Width is 1-cos(alpha), with 2 denoting the whole sky.
float s3_disk_width(Disk d, float level, float sd2) {
    float sr = ambient_transverse_scale(d.radius);
    if (level == 0.0 || sd2 <= sr * sr || (d.radius >= 0.5 * PI && level > 0.0)) return 2.0;
    float s2 = sr * sr / sd2;
    return s2 / (1.0 + sqrt(1.0 - s2));
}

ApertureDraw aperture_sample(Disk d, Point p, vec2 xi) {
    vec4 n = disk_pole(d);
    float level = s3_disk_query_level(d, p, n);
    vec3 c = s3_relative(p, d.center);
    float sd2 = dot(c, c);
    float width = s3_disk_width(d, level, sd2);
    vec3 axis = width == 2.0 ? vec3(0.0, 0.0, 1.0)
        : (level < 0.0 ? -c : c) * inversesqrt(sd2);
    vec3 u, v;
    build_basis(axis, u, v);
    float h = width * xi.x;
    float phi = TWO_PI * xi.y;
    ApertureDraw draw;
    draw.wi = normalize((1.0 - h) * axis + sqrt(h * (2.0 - h)) * (u * cos(phi) + v * sin(phi)));

    // One draw, no retries. A miss or an earlier back face has zero
    // contribution. At a focus the crossing still gives oriented travel.
    float slope = dot(draw.wi, s3_relative(p, n));
    if (!s3_disk_crossing(p, draw.wi, d, level, slope, draw.distance)) return aperture_miss();
    if (!s3_disk_front(level, slope, draw.distance)) return aperture_miss();
    draw.pdf = 1.0 / (TWO_PI * width);
    // At a zero of a cos(t) + b sin(t), the magnitude of its derivative
    // is sqrt(a² + b²). This is the normal component on either arc.
    draw.cosine = sqrt(level * level + slope * slope);
    return draw;
}

// A known emitting hit already passed the first-crossing and side tests.
// Every supported direction has the original, unconditional cone density.
float aperture_pdf(Disk d, Point p, Point light_p, Direction wi) {
    vec3 c = s3_relative(p, d.center);
    float width = s3_disk_width(d, s3_disk_query_level(d, p, disk_pole(d)), dot(c, c));
    return 1.0 / (TWO_PI * width);
}
