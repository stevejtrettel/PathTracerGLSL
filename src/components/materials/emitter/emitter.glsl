// Pure emitter surface — emits radiance mp.emission and absorbs all incident light.
// Paths terminate after scoring emission (transport skips NEE and continuation via
// material_terminates). eval/sample/pdf are zero stubs satisfying the uniform material ABI.
// Provides: emitter_eval(), emitter_sample(), emitter_pdf(), emitter_emission(), emitter_albedo().

Spectrum emitter_eval(Direction wi, Direction wo, Hit hit, MaterialProperties mp) {
    return SPECTRUM_ZERO;
}

InteractionSample emitter_sample(Direction wo, Hit hit, MaterialProperties mp, float uc, vec2 u) {
    InteractionSample s;
    s.wi     = wo;
    s.weight = SPECTRUM_ZERO;
    s.pdf    = 0.0;
    s.flags  = 0u;
    return s;
}

float emitter_pdf(Direction wi, Direction wo, Hit hit, MaterialProperties mp) {
    return 0.0;
}

Spectrum emitter_emission(Direction wo, Hit hit, MaterialProperties mp) {
    return mp.emission;
}

Spectrum emitter_albedo(Hit hit, MaterialProperties mp) {
    return SPECTRUM_ZERO;
}
