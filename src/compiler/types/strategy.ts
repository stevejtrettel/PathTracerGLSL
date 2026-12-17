// compiler/types/strategy.ts
// Render strategy taxonomy: measurement, estimator, view, camera, and accumulation types.

import type { Vec3, Value } from './scene.js';

// ============================================================================
// Render Strategy
// ============================================================================

/**
 * The strategy's three sections (fable-strategy-taxonomy.md — PINNED, July 2026):
 * scene + measurement define the integral; estimator defines the computation (bias-free
 * by contract — changing an estimator field must not change the converged image); view
 * defines the presentation (applied to the converged linear HDR quantity only).
 * Every new field declares its section; the section is its test contract (taxonomy §6.4).
 */
export interface RenderStrategy {
    id: string;
    measurement: MeasurementDescription;
    estimator: EstimatorDescription;
    view: ViewDescription;
}

export type ReflectionProbe = { type: 'environment' } | { type: 'firstHit'; shading: string };

/** A deterministic picture. Probes are bindings for calls in the selected GLSL,
 *  so configuring one does not by itself add a ray or a dependency. */
export interface IllustrationDescription {
    shading: string;
    /** Additional GLSL sources for this strategy alone, keyed by shader name.
     * A primary or first-hit shader selects a source by the same key. */
    shaders?: Readonly<Record<string, string>>;
    background: Vec3;
    surfaceColor?: 'albedo';
    probes?: {
        shadow?: { type: 'hard'; light: number };
        reflection?: ReflectionProbe;
    };
    interfaces?: {
        dielectric?: { type: 'refract'; totalInternalReflection: 'reflect'; maxCrossings: number };
    };
}

/**
 * Defines the integral (with the scene): camera = the measurement functional W_j; the
 * remaining fields are TRUNCATIONS — measurement fields carrying a declared exact limit
 * (taxonomy §4, the bias ledger). Changing any field here changes what the render
 * converges TO; accumulation reset is mandatory on change (taxonomy §6.2).
 */
export interface MeasurementDescription {
    camera: CameraDescription;
    /** Which functional each pixel reports. Defaults to radiance. */
    response?: 'radiance' | 'illustration';
    illustration?: IllustrationDescription;
    /** Truncation — limit: ∞. The measurement is the partial sum Σ_{n≤maxBounces} TⁿE:
     *  paths with at most this many scattering events (surface and medium events count;
     *  null-interface crossings do not). A traversal of a gradient-index (GRIN) region is one
     *  event, however long it is; the GRIN walker ends long or trapped traversals (a Maxwell
     *  fisheye orbit) by its own unbiased roulette, so no step count reaches this budget.
     *  0 = directly visible emission only; 1 = one-shot
     *  direct lighting E + TE. Every estimator counts exactly this set of paths.
     *  A non-negative integer. */
    maxBounces: number;
    /** Truncation — limit: ∞. The measurement keeps only paths with at most this many
     *  null-interface crossings (a `'none'` wall: a medium boundary with no optical surface),
     *  counted along the WHOLE path including its last segment to a light: a shadow ray cast
     *  from a vertex the path reached after k crossings may cross at most
     *  maxNullCrossings − k more. Every estimator counts exactly this set of paths, whichever
     *  technique finds the light. Crossings are not scattering events, so this budget is
     *  separate from maxBounces. Default 32. A non-negative integer. */
    maxNullCrossings?: number;
    /** Truncation — limit: 'full'. 'ignored' renders scattering media absorbing-only
     *  (the research A/B formerly expressed as volumeIntegrator 'none' on a scattering scene). */
    scattering?: 'full' | 'ignored';
    /** Truncation — limit: transparent-shadow refinement (contracts §10.2). The §6.3 v1
     *  policy (shadow rays treat dielectric interfaces as opaque), now a DECLARED bias. */
    shadows?: 'opaque-dielectrics';
    /** Truncation — limit: 'spectral' (contracts §8). RGB transport is a biased surrogate
     *  of spectral transport (projection does not commute with multiplication).
     *  Spectral currently supports the verified constant-RGB Lambert capability set. */
    color?: 'rgb' | 'spectral';
    /** Measurement response; defaults to the colour model's compatible sensor. */
    sensor?: string;
    /** First-hit pictures kept beside the main picture (components/aov registry keys, at most
     *  one each), RGB only. Each is a guide for a denoiser: a sample is the AOV's value at the
     *  first non-null surface the path reaches before any scattering event, times the path's
     *  weight on arrival, so its expected value is that value times the transmittance along
     *  the camera ray; a sample is 0 when no such surface is reached. */
    aovs?: string[];
}

/**
 * Defines the computation: an unbiased sampling scheme for the measurement. No field here
 * may change the converged image — cross-strategy convergence (§11.2) is the enforcement.
 * Estimator fields are provably safe as live uniforms (taxonomy §6.3).
 */
export interface EstimatorDescription {
    /** Wavelength proposal; changes variance, not the spectral measurement. */
    wavelengths?: 'uniform' | 'visible';
    directLighting: 'none' | 'nee' | 'mis';
    /** NEE light-selection occupant (fable-light-bvh §2 — a registry id, not a union;
     *  B1 discipline: LIGHT_SELECTIONS in components/lights gatekeeps via the Validator).
     *  'power' (default) importance-samples brighter lights via the area-aware power CDF;
     *  'uniform' is the naive baseline; 'bvh' descends the light tree stochastically —
     *  spatially-aware O(log n) selection for many-light scenes. Pure estimator: every
     *  occupant converges to the same image (§11.2 equality witnesses are the gate). */
    lightSelection?: string;
    /** OVERRIDE of the env-vs-finite selection probability P(sample env) in two-stage NEE.
     *  ESTIMATOR section, variance-only by construction (selection pdfs match on every
     *  side — sampler, lighting_pdf, miss-MIS weight — so it can never move the converged
     *  image; it trades noise between the env and finite-light techniques). Absent = the value
     *  the selection method derives (envSelectionProbability, generate/features/lighting.ts).
     *  Must be strictly inside (0, 1); Validator-enforced. */
    envSelectWeight?: number;
    /** null = off. Unbiased by construction (random termination WITH compensation) — the
     *  taxonomy's canonical estimator-side termination, vs maxBounces' measurement-side one.
     *
     *  `maxSurvival` (default 0.95) is the CEILING on the per-bounce survival probability AT
     *  SURFACE EVENTS. It does not reach medium scattering collisions: those have a local,
     *  exactly-known survival probability (the factor the volume arm applied) and use it
     *  uncapped, since a scattering collision is never lossless and the ceiling would then be
     *  the only thing ending the walk — see docs/fable-subsurface.md §6 and the
     *  `roulette_interior` emitter. The reason below is a statement about surfaces:
     *  Survival is normally the path's remaining throughput, so a dim path dies quickly —
     *  but a LOSSLESS interaction (clear glass: the transmission weight is exactly 1, the
     *  Fresnel factor having cancelled against the lobe probability) never dims, and this
     *  ceiling is then the ONLY thing ending the path. At 0.95 that is ~20 further bounces
     *  on average; at 0.7, ~3. Lowering it trades NOISE for TIME and stays exactly
     *  unbiased — survivors are divided by the same probability — which is the whole point
     *  of reaching for it instead of lowering measurement.maxBounces, whose truncation is
     *  uncompensated bias. Must be in (0, 1]; Validator-enforced. */
    russianRoulette: { startDepth: number; maxSurvival?: number } | null;
    /**
     * Volume distance-sampling method (§7.3 as amended by fable-volumetric-component.md §5),
     * consulted only when scattering is live (measurement.scattering 'full' + scattering
     * media present). 'analytic' = the closed-form homogeneous bodies (exact; constant/{param}
     * media only). 'delta-tracking' = the null-collision arms for heterogeneous media
     * (fable-heterogeneous-media.md; constant media in the same scene STAY analytic — the
     * per-medium 2×2 dispatch). v1: pt/pt-nee only — 'delta-tracking' × directLighting 'mis'
     * is rejected until the tally batch. 'raymarch' is reserved for honest biased marching;
     * 'ratio-tracking' names a distance-sampling variant we are not building — both
     * rejected-not-removed. Default 'analytic'.
     * (The old volumeIntegrator 'none' override moved to measurement.scattering: 'ignored' —
     * it changes the integral, not the sampling; taxonomy §8.)
     */
    volumeSampling?: 'analytic' | 'raymarch' | 'delta-tracking' | 'ratio-tracking';
    /**
     * WHERE the medium direct-lighting estimate places its vertex (impl-plan-equiangular):
     * 'vertex' (default) scores NEE at the transmittance-sampled scatter vertex;
     * 'equiangular' scores once per segment at a vertex drawn ∝ 1/d²-to-light
     * (Kulla–Fajardo) — the variance win for small lights in fog. Estimator section:
     * variance only, same converged image (§11.2). V1: delta lights only and nee only
     * (Validator-enforced; area-light arms + placement-MIS are the deferred exits).
     */
    mediumLightSampling?: 'vertex' | 'equiangular';
    /**
     * Environment-sampler chart (T5, plan D11 — a swappable strategy axis): 'equirect' is
     * pbrt-v3's sinθ-weighted CDF (default); 'octahedral' is pbrt-v4's equal-area mapping
     * (constant Jacobian, no pole waste). The radiance integrand is IDENTICAL under both —
     * cross-chart convergence is a controlled experiment (the X-CHART witness).
     */
    envSampler?: string;   // ENV_CHARTS registry key (C6: the open door — Validator-gated)
    /**
     * MIS compensation for the env importance table (pbrt-v4 / Karlík et al. 2019): build
     * the CDF from max(L − L̄, 0). Requires directLighting 'mis' (Validator-enforced) —
     * the deliberate pdf-0 regions are only unbiased when BSDF sampling covers them.
     */
    envCompensation?: boolean;
    /**
     * Mesh traversal engine (impl-plan-mesh-bvh — the intersection family's first swappable
     * occupant pair): 'bvh' (default) walks the binned-SAH tree; 'brute' scans every triangle.
     * Pure computation — same converged image (§11.2), so it rides the estimator section; the
     * live A/B lets you watch the cost collapse on one scene. Meaningful only when meshes are
     * present. A registry id, not a union (B1 discipline): occupants live in
     * components/intersection MESH_TRAVERSALS; the Validator gatekeeps membership. */
    meshTraversal?: string;
    /** Instance traversal (impl-plan-tlas): 'tlas' (default) walks a per-batch BVH over the instance
     *  boxes; 'linear' scans every placement. Pure computation — same converged image; the live A/B
     *  shows the cost collapse on a big batch. Meaningful only with instanced objects. Registry id
     *  (INSTANCE_ACCELS), Validator-gatekept. */
    instanceAccel?: string;
    /**
     * Object dispatch regime (fable-object-tables — Stage B): 'unrolled' (default — the
     * RESEARCH regime: params baked, named symbols, readable dumps) or 'table' (the SCALE
     * regime: bounded constant objects become typed records in `data_records`, intersected
     * through ONE scene TLAS in `data_nodes`; driven/unbounded objects ride a residual
     * unrolled arm). Pure computation — same converged image; registry id
     * (OBJECT_DISPATCHES), Validator-gatekept. */
    objectDispatch?: string;
    accumulation: AccumulationDescription;
}

/** Defines the presentation — applied to the converged linear HDR quantity only
 *  (taxonomy §10: HDR export reads pre-tonemap accumulation, which IS this line). */
export interface ViewDescription {
    tonemap: DisplayDescription;
}

export type FisheyeProjection = 'equidistant' | 'equisolid' | 'stereographic' | 'orthographic';

/**
 * Camera pose — part of the MEASUREMENT (the camera is W_j; without the pose,
 * (scene, strategy) does not determine the converged image). Shared by every
 * camera model: all occupants are look-at maps over the same frame.
 *
 * Pose is deliberately NOT a Value<>: it is ALWAYS live, as the fixed parameters
 * `camera.position` / `camera.target` (the OrbitControls/KeyboardControls contract —
 * orbiting must never recompile). Authored values here are those parameters'
 * DEFAULTS; a `{param}` spelling would only rename paths the app layer hardcodes.
 */
export interface CameraPose {
    /** Eye point. Default [0, 0, 8]. */
    position?: Vec3;
    /** Look-at point. Default [0, 0, 0]. Must differ from position. */
    target?: Vec3;
}

/** An authored camera — the OPEN door (D2): `type` is a CAMERA_MODELS registry key; the
 *  legal model fields are the descriptor's `authoredParams` rows (Validator-enforced).
 *  Numeric fields are PLAIN numbers — every camera control is always live (the
 *  instrument principle) — EXCEPT the perspective `fov`, whose `Value<number>` spelling
 *  is load-bearing: a `{param}` fov carries the slider's path and range (scenes use it).
 *  Per-model field docs live on the descriptors. */
export type CameraDescription = CameraPose & {
    type: string;
    [key: string]: unknown;
};

/** Accumulation — OPEN: `type` is an accumulator registry key ('average' / 'oneshot';
 *  'exponential' reserved-rejected). `variance: true` also records the per-pixel sample
 *  variance, a statistic that never changes the mean; only modes whose descriptor lists it
 *  support it (today `average`). */
export type AccumulationDescription = { type: string; variance?: boolean; [key: string]: unknown };

/** Tonemap — OPEN (D2): `type` is a TONEMAP_MODELS registry key; `exposure` is the
 *  shared display-glue control every curve honors. */
export type DisplayDescription = { type: string; exposure?: number; [key: string]: unknown };

