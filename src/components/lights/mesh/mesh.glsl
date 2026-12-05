// Mesh area light: a triangle mesh sampled uniformly by area over the whole mesh. A triangle is
// chosen from a cumulative-area table (one entry per triangle), then a point uniformly inside it,
// and the pdf is converted to solid angle at the shading point.
// The struct holds `radiance` (Le) and `area`, the mesh's total WORLD area. The data the sampler
// reads lives in the shared data textures, at offsets the compiler passes as literal arguments:
// the triangle indices (the mesh's index region, at tbase), the vertex positions already placed
// in world space (at wposBase), and the normalized cumulative world-area table (at cdfBase).
// The table is in the order the mesh's BVH stores its triangles, the same order as the index
// region.
// ONE-SIDED: emits from the cross(b − a, c − a) side. A placement is a similarity with positive
// scale and no reflection, so it preserves the winding and the side a ray hits agrees.
// Because the sampling is uniform over the total area, the pdf does not depend on which triangle
// was picked: d² / (A_total · cos θ_l). mesh_light_pdf must reproduce mesh_light_sample's density
// exactly, or the MIS weights stop summing to 1; the two functions sit side by side so they are
// read and changed together.
// `radiance` carries NO 1/d² (the falloff is the measure conversion). Samples and queries behind
// the emitting face return pdf 0.
// Light samplers use raw dot() on world-space directions on purpose: they are Euclidean closed
// forms, and a curved ambient space would need its own sampler bodies.
// Uses data_texel1d (glsl/core/data_texture.glsl).

LightSample mesh_light_sample(MeshLight l, sampler2D idxTex, sampler2D wposTex, sampler2D cdfTex, int tbase, int wposBase, int cdfBase, int triCount, Point p, vec2 xi) {
    // Binary search the normalized cumulative-area CDF: smallest tri with cdf[tri] > xi.x.
    // STRICTLY greater: a zero-area triangle has cdf[k] = cdf[k−1] and so can never be picked.
    // (With >=, ξ = 0 would pick triangle 0 whatever its area, and a degenerate one would
    // normalize a zero vector into a NaN sample.)
    int lo = 0, hi = triCount - 1;
    while (lo < hi) {
        int mid = (lo + hi) / 2;
        if (texelFetch(cdfTex, data_texel1d(uint(cdfBase + mid)), 0).x <= xi.x) lo = mid + 1;
        else hi = mid;
    }
    int tri = lo;
    // Rescale xi.x within the triangle's CDF span. The raw selection random must not be reused
    // for the point: it is correlated with the choice of triangle.
    float c0 = tri > 0 ? texelFetch(cdfTex, data_texel1d(uint(cdfBase + tri - 1)), 0).x : 0.0;
    float c1 = texelFetch(cdfTex, data_texel1d(uint(cdfBase + tri)), 0).x;
    float xr = clamp((xi.x - c0) / max(c1 - c0, 1.0e-12), 0.0, 0.9999999);

    // Uniform point in the triangle (the sqrt trick), on WORLD vertices.
    uvec3 t = uvec3(texelFetch(idxTex, data_texel1d(uint(tbase + tri)), 0).xyz);
    vec3 a = texelFetch(wposTex, data_texel1d(uint(wposBase) + t.x), 0).xyz;
    vec3 b = texelFetch(wposTex, data_texel1d(uint(wposBase) + t.y), 0).xyz;
    vec3 c = texelFetch(wposTex, data_texel1d(uint(wposBase) + t.z), 0).xyz;
    float su = sqrt(xr);
    Point q = a * (1.0 - su) + b * (su * (1.0 - xi.y)) + c * (su * xi.y);

    vec3 d = q - p;
    float d2 = dot(d, d);

    LightSample ls;
    ls.wi       = d * inversesqrt(d2);
    ls.distance = sqrt(d2);
    ls.radiance = l.radiance;               // no distance falloff: it is in the pdf
    ls.flags    = 0u;                       // non-delta: hittable, MIS-eligible
    ls.light_id = -1;                       // the dispatcher sets the real id

    vec3 gn = cross(b - a, c - a);          // the emitting side, by winding
    float cos_l = dot(normalize(gn), -ls.wi);
    // Behind the face, or a triangle degenerate in f32 (a zero cross product normalizes to
    // NaN, and NaN fails every comparison): an invalid sample either way.
    if (!(cos_l > 0.0)) { ls.pdf = 0.0; return ls; }

    // Uniform-area over the WHOLE mesh: pdf_area = 1/A_total, converted to solid angle.
    ls.pdf = d2 / (l.area * cos_l);
    return ls;
}

// The density with which mesh_light_sample(l, p, ·) produces wi toward the hit point. Uniform
// sampling over the total area makes it independent of which triangle was hit: it needs only the
// hit geometry and the total area. light_n must be the hit triangle's GEOMETRIC normal (Hit.ng), the
// normal the sampler uses; a smooth mesh's interpolated shading normal would give a
// different cosine, and the MIS weights would no longer sum to 1.
float mesh_light_pdf(MeshLight l, Point p, Point light_p, Direction light_n, Direction wi) {
    float cos_l = dot(light_n, -wi);
    if (cos_l <= 0.0) return 0.0;
    vec3 d = light_p - p;
    return dot(d, d) / (l.area * cos_l);
}
