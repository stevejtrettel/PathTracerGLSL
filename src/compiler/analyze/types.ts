// compiler/analyze/types.ts
//
// The scene census, SLIMMED to exactly its consumers — census fields exist to feed
// Validator/Planner decisions, not to be a second model of the scene. A new decision adds
// its field WITH its reader.

export type AmbientSpaceType = string;   // AMBIENT_SPACES registry key (an open set)

export interface SceneFeatures {
    ambientSpace: AmbientSpaceType;

    geometry: {
        /** Mesh objects present. */
        hasMeshes: boolean;
    };

    lighting: {
        /** Every AUTHORED light (registered kind or not — authoring INTENT, so the
         *  no-lights check never stacks on a kind rejection) + samplable emitters. */
        totalLightCount: number;
    };

    media: {
        /** Any material declares a medium block, or the scene names an ambientMedium. */
        hasMedia: boolean;
        /** Any medium has σ_s nonzero or {param}-driven — transport needs the scattering arms. */
        hasScatteringMedia: boolean;
        /** Any medium has ε possibly nonzero (impl-plan-medium-emission) — the emission
         *  machinery (lookup field, collection lines, walk radiance line) is needed. */
        hasEmissiveMedia: boolean;
        /** Any material has model 'none' (§3.6) — transport needs the null-crossing branch. */
        hasNullInterfaces: boolean;
    };

    environment: {
        /**
         * The env participates in NEE/MIS as a light: `image` unless
         * sampleAsLight: false; `constant` only when sampleAsLight: true (opt-in). Satisfies the
         * NEE-needs-lights check and drives ENV_SAMPLABLE + the selection codegen.
         */
        samplable: boolean;
    };
}
