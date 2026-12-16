// Transverse area per steradian converts intensity to incident irradiance.
LightSample point_light_sample(PointLight l, Point p, vec2 xi) {
    Aim a = sample_light_connection(ambient_aim(p, l.position), xi);
    LightSample ls;
    ls.wi = a.direction;
    ls.distance = a.distance;
    if (a.spread2 <= 0.0) { ls.pdf = 0.0; return ls; }
    ls.radiance = l.intensity / a.spread2;
    ls.pdf = light_connection_pmf();
    ls.flags = LIGHT_DELTA;
    ls.light_id = -1;
    return ls;
}
