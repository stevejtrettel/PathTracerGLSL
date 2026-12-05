// Spot light: a point light whose intensity falls off smoothly across a cone (pbrt-v4's
// SpotLight): I(ω) = I · smoothstep(cos_falloff_end, cos_falloff_start, cos θ), θ measured from
// the axis `direction`. A delta light, like the point light: the falloff and the 1/d² both fold
// into `radiance`, the per-light pdf is 1, and there is no pdf function.
// cos_falloff_start > cos_falloff_end strictly (the Validator requires falloffStart < angle);
// smoothstep is undefined when its edges are equal.
// Its intensity depends on direction, so the equiangular medium sampler, which reads one
// intensity per light, cannot use it; the descriptor declares no deltaQuery and the Validator
// rejects spot lights under 'equiangular'.
// Light samplers use raw dot() on world-space directions on purpose: they are Euclidean closed
// forms, and a curved ambient space would need its own sampler bodies.
// The SpotLight struct is generated from the descriptor's rows (spot.ts).

LightSample spot_light_sample(SpotLight l, Point p, vec2 xi) {
    vec3 d = l.position - p;
    float d2 = dot(d, d);

    LightSample ls;
    ls.wi       = d * inversesqrt(d2);
    ls.distance = sqrt(d2);
    // Emission direction is -wi; the cone falloff rides the axis cosine.
    float cos_theta = dot(l.direction, -ls.wi);
    float falloff = smoothstep(l.cos_falloff_end, l.cos_falloff_start, cos_theta);
    ls.radiance = l.intensity * (falloff / d2);   // delta light: falloff and 1/d² fold into radiance
    ls.pdf      = 1.0;                 // per-light pdf; the dispatcher multiplies in selection
    ls.flags    = LIGHT_DELTA;
    ls.light_id = -1;                  // the dispatcher sets the real id
    return ls;
}
