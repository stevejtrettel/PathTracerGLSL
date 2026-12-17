// components/transport/flags.ts
// The decisions the transport family reads — extracted ONCE from the link map (T2) and
// shared by the integrator, both techniques, and the combiner, so no part re-derives a
// decision (ProgramDescription is the complete link map; features cannot re-decide).

import type { ProgramDescription } from '../../compiler/plan/types.js';
import { modelTransmission } from '../materials/index.js';

export function flags(p: ProgramDescription) {
    const lighting = p.estimator.lighting;
    return {
        nee: lighting !== null,
        mis: lighting?.method === 'mis',
        media: p.media.present,
        /** Camera origin needs scene_region_at(ray.origin) to determine starting medium.
         *  False when containment === 'none' (only uniform ambientMedium exists → -1). */
        cameraMediumProbe: p.media.present && p.intersection.containment !== 'none',
        /** Uniform ambient medium with no bounded volume regions and no transmissive
         *  interfaces: every segment is always in region -1, so s.current_medium is constant. */
        uniformAmbientOnly: p.media.present && p.intersection.containment === 'none',
        /** Nested containment: back-face hits can enter another volume region whose material
         *  differs from the hit surface's owner material. */
        nestedContainment: p.intersection.containment === 'nested',
        scattering: p.media.scatteringArms,
        /** Some scattering medium settles absorption by WEIGHT rather than by the tracking
         *  lottery, so a per-collision survival probability is owed and the interior
         *  termination rule exists (docs/fable-subsurface.md §6). Gates BOTH the emitted
         *  roulette_interior body and its call site; medium_survival() is its source. */
        weightedAbsorption: p.media.weightedAbsorptionArms,
        /** Emissive media exist (impl-plan-medium-emission): the walk adds ms.radiance. */
        mediumEmission: p.media.emission,
        nulls: p.media.nullInterfaces,
        /** A deflecting (GRIN) medium exists (fable-variable-ior): the walk handles the
         *  ms.deflected outcome — spawn the bent exit ray, recompute current_medium. */
        deflecting: p.media.deflecting,
        dispersion: p.dispersion !== null && p.dispersion.regions.length > 0,
        transmission: p.materials.models.some(modelTransmission),
        /** η² radiance-compression tracker for Russian roulette: tracks both dielectric
         *  crossings and GRIN interior (n₀/n)² scaling whenever RR is enabled. */
        trackEtaScale: (p.materials.models.some(modelTransmission) || p.media.deflecting) && p.estimator.russianRoulette !== null,
        /** Some material can be lit from below its shading normal (fable-rough-dielectric
         *  §3.1): light_query_surface asks material_two_sided at runtime instead of
         *  folding the constant `false`. A DECISION read from the link map, never
         *  re-derived here. */
        twoSided: p.materials.twoSidedShading,
        /** Some mesh carries smooth vertex normals, so hit.frame.n can point opposite to wo. */
        smoothNormals: p.intersection.smoothNormals === true,
        /** Some material terminates paths immediately after scoring emission (e.g. 'emitter'). */
        terminatesOnHit: p.materials.terminatesOnHit,
        envSamplable: p.environmentSamplable,
        /** The env-vs-finite selection draw is live (u_envSelectProb exists); false in
         *  env-only programs, where BOTH selection sides fold to the constant 1. */
        envSelectLive: p.environmentSelectionLive,
        emitters: p.emitters.samplable,
        emittersPdf: p.emitters.lightingPdf,
        /** Some light is a delta emitter (point/spot/directional/beam). */
        deltaLights: p.emitters.deltaLights === true,
        /** Some non-camera event can be delta (delta BSDF lobe or GRIN deflection); when
         *  false, post-delta status equals `bounce == 0` and PathState omits prev_was_delta. */
        deltaEvents: p.materials.deltaLobes === true || p.media.deflecting,
        rr: p.estimator.russianRoulette,
        /** T2's medium placement (impl-plan-equiangular): per-segment equiangular vs
         *  at-the-scatter-vertex. Only ever true when nee ∧ scattering. */
        equiangular: lighting !== null && p.media.scatteringArms
            && p.estimator.mediumLightSampling === 'equiangular',
    };
}
export type Flags = ReturnType<typeof flags>;
