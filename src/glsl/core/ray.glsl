// Ray construction — see docs/trace-loop-contract.md.
// A Ray carries origin, unit direction and current wavelengths, with no search interval. Self-intersection
// escape is an ORIGIN OFFSET along the geodesic (ray_spawn), so a Ray's origin is already off the
// surface. Search bounds live elsewhere: nearest-hit uses hit.t; occlusion passes a maxDist argument.

Ray make_ray(Point origin, Direction dir, Wavelengths wl) {
    Ray r;
    r.origin    = origin;
    r.direction = dir;
    r.wl        = wl;
    return r;
}

// A ray stores its initial tangent. Evaluate it at the hit before orienting
// the normal, applying Snell's law or calling any surface shader.
Direction ray_tangent_at(Ray ray, Point p) {
    return ambient_ray_tangent(ray.direction, ray.origin, p);
}

// A tangent at the hit must be transported to the new origin after the offset.
Ray ray_from_offset(Point p, Point escaped, Direction wi, Wavelengths wl) {
    return make_ray(escaped, ambient_spawn_direction(wi, p, escaped), wl);
}

// Spawn a scattered/shadow ray from a hit: origin escaped to wi's SIDE of the surface along the
// geodesic (robust at grazing, curved-correct). Transmission gets the far side for free.
// "Side" means the side of the TRUE surface, so the offset runs along the geometric normal
// hit.ng, not the shading normal. With an interpolated shading normal (a smooth mesh) a
// direction sampled around the shading normal can point below the true plane; offsetting it
// along the shading normal would put the origin on the outside, and the ray would cross back
// through its own triangle — a spurious hit that, on an emitter, counts its emission under
// MIS but not under NEE (witness mesh-light-smooth). Along ng the ray starts on the side it
// actually travels into. For surfaces whose shading normal is the true normal, ng = frame.n.
// The escape distance is the HIT'S OWN positional uncertainty (hit.eps): fp-scale for analytic
// roots and triangle tests, the marcher's clearance for marched commits. This offset is the ONE
// self-intersection mechanism for analytic and triangle hits (their floors are t > 0), so the
// fill must exceed the hit's true error with margin — the null-crossing loops' progress and
// the media shadow walker both ride on it.
Ray ray_spawn(Hit hit, Direction wi) {
    float side = ambient_dot(wi, hit.ng, hit.p) >= 0.0 ? 1.0 : -1.0;
    return ray_from_offset(hit.p, ambient_geodesic(hit.p, hit.ng * side, hit.eps), wi, hit.wl);
}
