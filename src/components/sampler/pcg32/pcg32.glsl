// RNG — stateful PCG-RXS-M-XS-32 seeded once per (pixel, sample, reset) via pcg4d mix.
// Provides: rng_init(), random(), random2()
//
// 4 ALU ops per draw (vs 20 for per-draw pcg4d), full 2^32 period, passes TestU01 Crush.
// Counter-based pcg4d remains available in components/sampler/pcg4d for dimension-addressed QMC.

uint rng_state;

void rng_init(uvec2 pixel, uint sampleCount, uint resetSalt) {
    // One Jarzynski-Olano pcg4d mix decorrelates adjacent pixels, samples, and reset salts.
    uvec4 v = uvec4(pixel, sampleCount, resetSalt);
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
    v ^= v >> 16u;
    v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
    rng_state = v.x;
}

uint rng_u32() {
    uint state = rng_state;
    rng_state = state * 747796405u + 2891336453u;
    uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
}

// Top 24 bits scaled by 2^-24: exactly representable, guaranteed in [0, 1).
float random() {
    return float(rng_u32() >> 8u) * (1.0 / 16777216.0);
}

vec2 random2() {
    return vec2(random(), random());
}
