float cylinder_sdf(Point p, Cylinder s) {
    vec3 v = s3_relative(s.center, p);
    float cap = abs(v.y) * cos(s.halfHeight) - dot(s.center, p) * sin(s.halfHeight);
    return max(asin(clamp(cap, -1.0, 1.0)), asin(clamp(length(v.xz), -1.0, 1.0)) - s.radius);
}
