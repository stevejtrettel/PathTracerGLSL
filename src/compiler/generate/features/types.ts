// compiler/generate/features/types.ts
//
// FeatureContribution — the unit each feature planner returns (contracts §2.10).
// A feature owns everything it contributes to the shader in one place: its code
// (fixed .glsl snippets AND generated-per-scene blocks), its #defines, its
// uniforms, its parameter metadata, and any external textures. The Generator
// concatenates all contributions into the single flat CompiledRenderer.

import type { ShaderBlock } from '../ShaderIR.js';
import type { PlannedUniform } from '../../plan/types.js';
import type { ParameterMetadata } from '../../types.js';

/** An external texture a feature's shader needs (e.g. an environment map). */
export interface PlannedTexture {
    /** Sampler uniform name, e.g. 'u_envMap'. */
    name: string;
    /** Resource reference, e.g. 'extern:env_map' (resolved by the engine registry). */
    source: string;
    /** Sampler declaration type. Default sampler2D; 'usampler2D' = an INTEGER texture
     *  (RGBA32UI — the cwbvh node channel, fable-accel-cwbvh §6). Integer samplers
     *  have no default precision in ES 3.00, so the builder declares them highp. */
    samplerType?: 'usampler2D';
    /** Precision of sampled values; numerical tables can require float32 reads. */
    precision?: 'highp';
}

/** The precision is part of the type we link and emit. Integer samplers always use highp. */
export function samplerDeclaration(t: PlannedTexture): string {
    const precision = t.samplerType === 'usampler2D' || t.precision === 'highp' ? 'highp ' : '';
    return precision + (t.samplerType ?? 'sampler2D');
}

/**
 * A cross-feature GLSL seam this feature's blocks DEFINE (impl-plan-decision-hoist T4).
 * Declared seams are forward-declared in the generated interface header — declaration
 * order stops mattering across features — and validated against every `requires`.
 * `signature` is the full prototype without the trailing ';' and must match the
 * definition's parameter/return types exactly (glslang enforces this — T3).
 */
export interface ProvidedSeam {
    name: string;
    signature: string;
    /** The definition arrives inside a whole self-authored component file (wholesale
     *  inclusion — the pinned declared cost), so its presence is not individually gated:
     *  the seam-unused check skips it. Generated seams never set this. */
    componentScoped?: boolean;
}

export interface FeatureContribution {
    /** Feature name — diagnostics + the interface header's grouping comments. */
    feature: string;
    /** Shader code — fixed snippets and/or generated-per-scene blocks. */
    blocks: ShaderBlock[];
    /** #define NAME value. */
    defines: Record<string, string>;
    /** Feature-declared uniforms (+ their parameter paths / defaults). */
    uniforms: PlannedUniform[];
    /** UI/behavior metadata for parameter-driven uniforms, keyed by param path. */
    parameters: Record<string, ParameterMetadata>;
    /** External textures, declared and bound from this list. */
    textures: PlannedTexture[];
    /** Samplers declared in the feature's blocks and wired by the framebuffer plan. */
    framebufferInputs?: string[];
    /** Cross-feature seams this feature's blocks define (T4). */
    provides: ProvidedSeam[];
    /** Names of seams this feature's blocks call but do not define — merge validates
     *  every one is provided by some feature (structural link check, T4). */
    requires: string[];
}

/** An empty contribution — convenient base for features that only add some fields. */
export function emptyContribution(feature: string): FeatureContribution {
    return { feature, blocks: [], defines: {}, uniforms: [], parameters: {}, textures: [], provides: [], requires: [] };
}
