// compiler/types/scene.ts
// Scene description, geometry objects, transforms, material/medium properties, and lights.

export { isValueParam, hasConstantNonzeroEmission } from "../../components/color/values.js";
import { emissionMayBeNonzero } from "../../components/color/values.js";
import type { SpectrumRole, RadiometricRole } from "../../components/descriptors.js";

// ============================================================================
// Utility types
// ============================================================================

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Vec4 = [number, number, number, number];

// ============================================================================
// Scene Description
// ============================================================================

export interface SceneDescription {
    id: string;
    name?: string;
    ambientSpace: AmbientSpaceDescription;
    objects: ObjectDescription[];
    materials: Record<string, MaterialDescription>;
    lights: LightDescription[];
    /** What a ray sees when it hits nothing. Defaults to `none` (black). */
    environment?: EnvironmentDescription;
    /**
     * Material name of the AMBIENT medium (§2.4) — what region −1 is filled with; absent =
     * vacuum. A foggy world is just `ambientMedium: 'fog'`. material_of(-1) resolves to it.
     */
    ambientMedium?: string;
    /**
     * Data provenance (fable-instance-clouds §7): for scenes built from external data
     * files, the `.inst` header provenance string(s) — (scene id, strategy) alone no
     * longer determines the image, so exports stamp this too. Never affects compilation.
     */
    provenance?: string;
}

/** Scene positions are exponential coordinates at the space's origin.
 *  Directions and intrinsic lengths are supplied separately. */
export interface AmbientSpaceDescription {
    type: 'euclidean' | 'hyperbolic' | 'spherical';
    parameters?: { curvature?: number };
}

// --- Environment (what a missed ray sees) ---
//
// Two families (see docs): ANALYTIC (`none`, `constant`) — closed-form radiance,
// no texture/CDF; and TABULATED (`procedural`, `image`) — radiance from an equirect
// table + a CDF built from it for importance sampling. A procedural sky is a recipe
// for a table (evaluate the formula, uniforms optionally live); for a fixed render it
// freezes into an image. Only the analytic pair is implemented so far.

export type EnvironmentDescription =
    | { type: 'none' }
    | {
          type: 'constant';
          /** Sky radiance — a SCENE_VALUE (Model B): a constant bakes inline, a `{param}` becomes
           *  a live path-named uniform. (`intensity`/`rotation` are always-live controls.) */
          color: SpectrumValue;
          intensity?: number;
          /** T3 opt-in (default FALSE — preserves pre-T3 witnesses): uniform-sphere NEE. */
          sampleAsLight?: boolean;
      }
    | {
          type: 'procedural';
          /**
           * GLSL expression in `dir` (unit vec3, world-space) → vec3 radiance. V1 pin: a
           * PURE function of dir — no live {param} uniforms (a live uniform desyncs the
           * direct-eval'd radiance from the frozen CDF; rebake-on-change is deferred).
           */
          glsl: GlslExpression;
          intensity?: number;
          /** Rotation about +Y in radians (live; applied in direction space, table unrotated). */
          rotation?: number;
          /** Importance-table resolution for the bake (plan O3). Default [512, 256]. */
          tableSize?: [number, number];
          /** T4: joins NEE/MIS via the baked CDF. Default TRUE for tabulated envs. */
          sampleAsLight?: boolean;
      }
    | {
          type: 'image';
          /** Radiance .hdr file (equirect). Loaded by the app into the extern registry. */
          url: string;
          intensity?: number;
          /** Rotation about +Y in radians (live uniform; the chart applies it). */
          rotation?: number;
          /** T3: joins NEE/MIS via the CDF machinery. Default TRUE for tabulated envs. */
          sampleAsLight?: boolean;
      };

// --- Objects ---
// SHAPE, NOT BACKEND (B1, owner-decided Jul 17 2026): an object describes geometry;
// the COMPILER picks the engine — analytic if the primitive provides it, sdf
// otherwise. Backend choice is computation (both engines converge to the same image
// — the cross-backend twins verify it), so it left the measurement description; the
// optional `backend` pin remains as per-object research/coverage annotation
// (computation metadata riding in the scene like `name` does).

export type ObjectDescription = PrimitiveObject | MeshObject | InstancedObject;

export interface PrimitiveObject {
    /** Primitive type — registry-validated (unknown types get a diagnostic listing
     *  the available set; adding a primitive touches NO type union). */
    type: string;
    parameters: Record<string, number | number[]>;
    material: string;
    transform?: Transform;
    /** Provenance only (never identity): diagnostics label + emitted symbol names;
     *  `flattenGroups` stamps the authoring-tree node path here (fable-transforms §3). */
    name?: string;
    /** RESEARCH PIN: force an engine (Validator-rejected if the primitive does not
     *  provide it). Absent = auto — analytic if provided, else sdf. Used by the
     *  cross-backend coverage twins (minimal, submerged) to keep the marcher
     *  exercised on primitives that would otherwise resolve analytic. */
    backend?: 'sdf' | 'analytic';
}

/** Object-kind guards (three kinds now: primitive has no `kind`, mesh, instanced). Use these
 *  instead of the ambiguous `'kind' in obj` where mesh vs instanced matters. */
export function isMeshObject(o: ObjectDescription): o is MeshObject { return 'kind' in o && o.kind === 'mesh'; }
export function isInstancedObject(o: ObjectDescription): o is InstancedObject { return 'kind' in o && o.kind === 'instanced'; }
export function isPrimitiveObject(o: ObjectDescription): o is PrimitiveObject { return !('kind' in o); }

/**
 * A triangle mesh (impl-plan-meshes). Built from incoming data (OBJ → authoring loader).
 * v0: thin surface (no interior containment — §3), single material per mesh (one region),
 * ray-into-local placement (positions stay object-LOCAL; the transform conjugates the ray).
 * Arrays are flat typed buffers — the BVH/packer (components/intersection/mesh) turns them
 * into the data textures the traversal texelFetches.
 */
export interface MeshObject {
    kind: 'mesh';
    /** Vertex positions, xyz per vertex (length 3·V), OBJECT-LOCAL space. */
    positions: Float32Array;
    /** Triangle vertex indices, 3 per triangle (length 3·T). */
    indices: Uint32Array;
    /** Optional per-vertex normals (length 3·V) for smooth shading; absent = flat
     *  geometric normals (per-face cross product, computed in-shader). */
    normals?: Float32Array;
    /** Optional vertex UVs (2·V). Missing coordinates read as zero with a compiler warning. */
    uvs?: Float32Array;
    material: string;
    transform?: Transform;
    /**
     * This mesh bounds a SOLID region (fable-mesh-containment): it joins scene_region_at
     * (dielectric/interior-media capable) and leaves the thin set. AUTHORED INTENT,
     * validated as FACT — the Validator proves watertightness, consistent winding, and
     * outward orientation (signed volume > 0), reject-not-degrade. Absent/false = the v0
     * thin surface (open geometry like the teapot stays thin; both kinds coexist).
     */
    closed?: boolean;
    /** Provenance only (never identity) — see PrimitiveObject.name. */
    name?: string;
}

/**
 * An INSTANCED batch (impl-plan-instancing): one prototype geometry placed at N transforms,
 * sharing the geometry (one upload/emit, one region/material). Stays flat — the placement LIST
 * is array data, not a tree (like MeshObject's vertex arrays). v1: mesh + analytic prototypes,
 * constant placements, one shared material (the prototype's), opaque/surface-only. The prototype
 * is LOCAL geometry — its own `transform` is ignored (owner-decided: the prototype owns no
 * placement; the `placements` are the world similarities). SDF prototypes are Validator-rejected
 * (SDF instancing is the deferred domain-repetition generalization).
 */
export interface InstancedObject {
    kind: 'instanced';
    /** The geometry to replicate. Its `material` becomes the batch material; its `transform`
     *  (if any) is ignored — placements carry all world placement. */
    prototype: PrimitiveObject | MeshObject;
    /** N world similarities, one per instance. Constant in v1 (baked into the placement
     *  texture). Two forms: `Transform[]` (the hand-authoring arm) or the PACKED
     *  struct-of-arrays form (fable-instance-clouds — `.inst` data flows as typed arrays
     *  end to end; 300k Transform objects are never manufactured just to be torn down). */
    placements: Transform[] | PackedPlacements;
    /**
     * Per-instance values for schema rows of the prototype material's model — the FOURTH
     * property storage class (fable-instance-attributes: constant | driven | expression |
     * ATTRIBUTE). Each array is parallel to `placements` (length N; Spectrum rows accept
     * scalar broadcast per entry). A `Float32Array` is the packed arm: length N for float
     * rows, 3N interleaved for Spectrum rows (fable-instance-clouds §4). Excluded rows
     * (Validator): the region-table row (ior — batches are thin); emission is allowed on
     * params-tier SPHERE batches only (fable-light-bvh §7.1 — the light tree's per-instance
     * Φ is the selection structure per-instance emission needs). The batch's material
     * must not be shared with other objects. Read at shading via Hit.element → the
     * instance_k_attrs data-rail texture.
     */
    attributes?: Record<string, number[] | [number, number, number][] | Float32Array>;
    /** Preserve rigid instance frames for direct hit.uv or hit.localP shaders.
     * Surface materials needing these coordinates select this tier automatically. */
    placementRecord?: 'frame';
    /** Provenance only (never identity) — see PrimitiveObject.name. */
    name?: string;
}

/**
 * PACKED constant placements (fable-instance-clouds §4): the struct-of-arrays twin of
 * `Transform[]`, sized for 10⁵–10⁶-instance data clouds. World-space; arrays are parallel.
 * Absent sizes → 1.0; absent orientations → identity. Quats are [x, y, z, w] (Hamilton,
 * matching similarity.ts); sizes are the uniform similarity scale, strictly > 0.
 */
export interface PackedPlacements {
    count: number;
    positions: Float32Array;      // 3N
    sizes?: Float32Array;         // N
    orientations?: Float32Array;  // 4N
}

// The value-side helpers (isPackedPlacements/placementCount) live in
// components/intersection/instancing/instancing.ts — components import compiler TYPES
// only (purity), and everyone imports components.

/** Axis-angle rotation (radians). The axis need not be unit; zero axis is rejected.
 *  The angle may be `{param}`-driven (stage 4) — the slider-friendly driven rotation. */
export interface AxisAngle {
    axis: Vec3;
    angle: Value<number>;
}

/** Unit quaternion [x, y, z, w] (normalized by the compiler within tolerance). */
export type Quaternion = [number, number, number, number];

/**
 * Curved meshes scale their intrinsic bounding radius about the local pivot.
 * Rotate at the pole, then transport the frame along the radial path to position.
 * Scale does not affect intrinsic ray length.
 *
 * Euclidean placement (docs/fable-transforms.md §2) is a similarity, authored as
 * TRS with local→parent = T·R·S (scale, then rotate, then translate). PINNED (§1):
 * `scale` is a strictly positive scalar — reflections are rejected and nonuniform scale
 * is unrepresentable (an ellipsoid is a primitive, not a transform).
 *
 * Stage 4 (§6): every field is a `Value<>` — a constant bakes/folds away; any `{param}`
 * makes the leaf's placement LIVE (per-object uniforms, recomputed on parameter change).
 * `Value<Quaternion>` on rotation is the graph runtime's port (decomposed similarities
 * arrive as quat params). Transforms NEVER accept GlslExpression (§6.1 pin 4): a
 * spatially-varying transform is deformation — a different feature with different math.
 */
export interface Transform {
    position?: Value<Vec3>;
    /** Axis-angle (radians, angle may be driven) or a quaternion (constant or driven). */
    rotation?: AxisAngle | Value<Quaternion>;
    scale?: Value<number>;
}

// --- Value<T>: constant or uniform-driven parameter (contracts §2.8) ---

/**
 * A property that is either a constant `T` (baked into the shader) or a reference
 * to a live parameter (`{ param }`) that the compiler turns into a uniform +
 * ParameterMetadata. Any numeric property may be a `Value<T>`.
 */
export type Value<T> = T | ValueParam<T>;

export interface ValueParam<T> {
    /** Parameter path, e.g. 'camera.fov'. The uniform is named from this. */
    param: string;
    default?: T;
    min?: number;
    max?: number;
}

// --- Materials ---

/** A parameter declared BY a GLSL expression (heterogeneous-media D4; general to any
 * expression property). Each becomes a live float uniform + slider through the same
 * machinery as ValueParam — the expression source references the derived uniform name
 * (`fog.gain` → `u_fog_gain`). v1: float params only. */
export interface GlslExpressionParam {
    /** Parameter path, e.g. 'fog.gain'. Reserved-prefix + collision rules apply. */
    param: string;
    default: number;
    min?: number;
    max?: number;
}

export interface GlslExpression {
    kind: 'glsl';
    source: string;
    /** Live parameters this expression reads (as `u_<derived>` in `source`). */
    params?: GlslExpressionParam[];
}

/** Scalar-valued authored property. Kept distinct from spectra so TypeScript catches a
 * vector roughness/IOR before the runtime Validator has to report serialized JS input. */
export type ScalarProperty = Value<number> | GlslExpression;

/** Normal-dispersion Cauchy index. Wavelength units for B/C are micrometres²/⁴.
 * A > 0, B >= 0, C >= 0; coefficients are constant. */
export interface CauchyIndex { cauchy: [number, number, number?]; }
/** Three-term Sellmeier index: n² = 1 + sum(B_i lambda² / (lambda² - C_i)).
 * B is dimensionless, C uses micrometres²; coefficients are constant. */
export interface SellmeierIndex { sellmeier: { B: Vec3; C: Vec3 }; }
export type SpectralIndex = CauchyIndex | SellmeierIndex;
export type IndexProperty = ScalarProperty | SpectralIndex;

/** Spectrum-valued authored property. A scalar is an intentional achromatic broadcast,
 * including a scalar ValueParam default; the Planner resolves it to a vec3 uniform default. */
export type SpectrumProperty = number | Vec3 | GlslExpression | ValueParam<number> | ValueParam<Vec3> | NamedSpectrumValue;

/** A spectrum given by a named kind (components/color/spectra/) rather than as a plain value. */
export type NamedSpectrumValue = BlackbodyValue | GaussianValue;

/** Authored temperature and reference brightness, preserved through scene planning.
 * RGB evaluates the signed projection of the same normalized Planck spectrum. */
export interface BlackbodyValue {
    blackbody: {
        kelvin: Value<number>;
        /** Fixed reference CIE Y of the emission, in renderer-relative units. Default 1. */
        scale?: Value<number>;
    };
}

/** A Gaussian reflectance band, wavelengths in nm: floor + (peak − floor)·exp(−½((λ − center)/width)²).
 *  `width` is the standard deviation; floor and peak lie in [0, 1] (floor above peak is a notch).
 *  Reflectance only; constants. */
export interface GaussianValue {
    gaussian: { center: number; width: number; peak: number; floor?: number };
}

/** A Spectrum VALUE — constant or `{param}`-driven, NO spatial expression (SpectrumProperty
 * minus GlslExpression). The Model B split surface for radiometric values that are read at a
 * point but never vary spatially: light emission and the constant-env color. */
export type SpectrumValue = number | Vec3 | ValueParam<number> | ValueParam<Vec3> | BlackbodyValue;

/** Union used by generic planner helpers. Public fields use the narrower aliases above. */
export type MaterialProperty = ScalarProperty | SpectrumProperty | SpectralIndex;

export function isGlslExpression(v: unknown): v is GlslExpression {
    return v != null && typeof v === 'object' && (v as GlslExpression).kind === 'glsl';
}

/** The keys a formula may have. */
export const GLSL_EXPRESSION_KEYS = ['kind', 'source', 'params'] as const;

/** Heterogeneous-medium predicate (fable-heterogeneous-media.md; extended by
 * impl-plan-medium-emission P5): any expression coefficient — σ_a, σ_s, OR ε.
 * Classification is by AUTHORED TYPE — an expression that happens to evaluate to a
 * constant still routes to the null-collision arms (that is F-HET-CONST's whole
 * point). Shaped to accept authored MediumDescription and PlannedMedium alike. */
export function isHeterogeneousMedium(med: { sigma_a?: unknown; sigma_s?: unknown; emission?: unknown }): boolean {
    return isGlslExpression(med.sigma_a) || isGlslExpression(med.sigma_s) || isGlslExpression(med.emission);
}

/** The medium emits: ε may be nonzero at runtime (a positive constant, a {param} or an
 *  expression), by the same rule as any spectrum value. Authored and planned shapes alike. */
export function isEmissiveMedium(med: { emission?: unknown }): boolean {
    return emissionMayBeNonzero(med.emission);
}

/** The medium scatters under this measurement: it may scatter (mediumMayScatter) and the
 *  measurement computes scattering ('full'; under 'ignored' it renders absorbing-only). The
 *  Planner records the answer per medium (ProgramDescription.media.scatteringMedia), which is
 *  what generators read; the Validator, which runs before the Planner, calls this directly. */
export function mediumScatters(med: { sigma_s?: unknown }, scattering: 'full' | 'ignored'): boolean {
    return scattering === 'full' && mediumMayScatter(med);
}

/** The medium may scatter: σ_s may be nonzero at runtime, by the same rule as ε. */
export function mediumMayScatter(med: { sigma_s?: unknown }): boolean {
    return emissionMayBeNonzero(med.sigma_s);
}

/** DEFLECTING (gradient-index / GRIN) medium: an authored refractive index makes the region
 *  bend rays along the ray ODE instead of the straight scatter/absorb walk (fable-variable-ior).
 *  Presence of `ior` is the marker — a constant `ior` is a valid (bending-free) degenerate case. */
export function mediumIsDeflecting(med: { ior?: unknown }): boolean {
    return med.ior !== undefined;
}

/** The medium routes to the null-collision arms (heterogeneous 2×2, extended by
 * emission P5): any expression coefficient, or an emissive medium that SCATTERS under
 * the current measurement (the analytic channel-MIS arm has no source term; its σ̄ is
 * auto-derived for constants). `scatters` = σ_s may be nonzero AND scattering is
 * computed — the caller resolves the measurement side. */
export function mediumRoutesToTracking(
    med: { sigma_a?: unknown; sigma_s?: unknown; emission?: unknown; ior?: unknown },
    scatters: boolean,
): boolean {
    // DEFLECTING media never route to the null-collision arms — the GRIN dispatch owns them
    // (impl-plan-grin-media: the walker paces by the ODE, not σ̄; expression ε/σ_a there are
    // majorant-free by the Validator carve, so the tracking route's σ̄ machinery must not fire).
    if (mediumIsDeflecting(med)) return false;
    return isHeterogeneousMedium(med) || (isEmissiveMedium(med) && scatters);
}

/**
 * The medium settles absorption by WEIGHTING the path throughput rather than by a collision
 * LOTTERY — the analytic channel-MIS arm and the GRIN arc-length arm, as against the tracking
 * arms. The ONE predicate behind the interior termination rule, shared by the Planner (which
 * records it as `media.weightedAbsorptionArms`) and the Generator (which emits `medium_survival`
 * with exactly this routing), so the two cannot drift.
 *
 * WHY IT IS THE DECIDING FACT (docs/fable-subsurface.md §6, as amended Aug 2026). A weighted arm
 * multiplies the throughput by a factor and hands back a path that is still alive but dimmer, so
 * a survival probability is genuinely owed and can be chosen to match the physical absorption
 * rate exactly. A tracking arm has ALREADY killed the path on absorption before the walk sees it
 * (Kutz Alg. 4's lottery), so nothing is owed and applying an absorption-shaped roulette on top
 * would just be extra variance. `scatters` is the caller's resolved measurement side, exactly as
 * for mediumRoutesToTracking.
 */
export function mediumWeightsAbsorption(
    med: { sigma_a?: unknown; sigma_s?: unknown; emission?: unknown; ior?: unknown },
    scatters: boolean,
): boolean {
    return scatters && !mediumRoutesToTracking(med, scatters);
}

/**
 * Surface material model — REGISTRY-VALIDATED, like primitive/phase/light-kind ids
 * (the B1 treatment: adding a model touches no type union; unknown models get a
 * Validator diagnostic listing the registered set). Two non-registry words carry
 * structural meaning: 'none' = no optical surface (§3.6, null interface — requires a
 * medium block, Validator-enforced) and 'emissive' is rejected with a migration
 * message (review C4) — use emission on a surface model instead.
 */
export type MaterialModel = string;

/**
 * Medium of the region's INTERIOR (§3.5) — "materials of the interior". Coefficients are
 * constants, {param}, or — with a declared `majorant` — GLSL expressions of position `p`
 * (heterogeneous media, fable-heterogeneous-media.md). Segment behavior behind the
 * volumetric-component seams (fable-volumetric-component.md).
 */
export interface MediumDescription {
    /** Absorption coefficient σ_a (per unit arc length). Default 0 (e.g. a pure GRIN lens or a
     *  purely scattering medium declares none). */
    sigma_a?: SpectrumProperty;
    /** Scattering coefficient σ_s. Default 0 (absorbing-only, e.g. tinted glass interior). */
    sigma_s?: SpectrumProperty;
    /** Density ceiling σ̄ (heterogeneous D1): the rendered medium IS the proportionally
     *  clamped field min-scaled so max-channel σ_t ≤ σ̄. REQUIRED with expression
     *  coefficients (finite, > 0); inert (warned) on all-constant media. Also paces
     *  emission sampling in the tracking arms (impl-plan-medium-emission). */
    majorant?: number;
    /** Volume emission coefficient ε (impl-plan-medium-emission P1 — B2's dimensional
     *  ladder): radiance added per unit path length, W·sr⁻¹·m⁻³; dL/ds = ε(x). Deep
     *  uniform glow saturates to ε/σ_t (the source function). Decoupled from σ_a —
     *  glow needs no absorption (Kirchhoff coupling is authoring sugar: ε = σ_a·Le).
     *  The D1 scale applies to ε too (P2: clamped regions preserve ε/σ_t). */
    emission?: SpectrumProperty;
    /** Refractive index n(x) — a scalar FORMULA over `p` (or a constant) making the region a
     *  gradient-index (GRIN) DEFLECTING medium: rays bend along the ODE geodesic of the optical
     *  metric n²·δ instead of scattering (fable-variable-ior.md). Presence marks the medium
     *  deflecting. The region's wall material decides its boundary: `model: 'none'` is a
     *  continuous pass-through (the author asserts n → 1 at the wall), `model: 'dielectric'` a
     *  hard interface with the local n (grin.md, "Scope and knobs"). The formula must be finite
     *  and smooth within about GRIN_GRAD_EPS (grin.glsl) OUTSIDE the region too: the walker's
     *  ∇n stencil reaches there at the walls (grin.glsl, grin_grad_n). Absent = a normal (straight-ray)
     *  scattering/absorbing medium. */
    ior?: ScalarProperty;
    /** Henyey–Greenstein anisotropy g ∈ (−1, 1). Default 0 (isotropic). Read only by 'hg'. */
    phase_g?: ScalarProperty;
    /** The volume's scattering model (which phase function). Default 'hg'. 'rayleigh' is
     *  parameter-free (molecular/sky; its λ⁻⁴ color is σ_s). Registry: volume_scattering/. */
    /** Volume scattering model — registry-validated (A2: unknown models get a
     *  Validator diagnostic; adding a phase model touches no union). Default 'hg'. */
    model?: string;
}

/** The roles of the spectrum settings that no descriptor row declares: a medium's absorption,
 *  scattering, glow and index; the sky's radiance (a constant color, an image or a formula);
 *  and the emission of a material whose model has no emission row. Every reader of these
 *  settings takes their roles from here. */
export const SETTING_ROLES = {
    medium: { sigma_a: 'coefficient', sigma_s: 'coefficient', emission: 'emission', ior: 'index' },
    sky: 'emission',
    materialEmission: 'emission',
} as const satisfies {
    medium: Record<'sigma_a' | 'sigma_s' | 'emission' | 'ior', SpectrumRole>;
    sky: RadiometricRole; materialEmission: RadiometricRole;
};

/** A medium setting's role, or undefined for a key that is not a spectrum setting. */
export function mediumSettingRole(key: string): SpectrumRole | undefined {
    return Object.hasOwn(SETTING_ROLES.medium, key) ? SETTING_ROLES.medium[key as keyof typeof SETTING_ROLES.medium] : undefined;
}

export interface MaterialDescription {
    model: MaterialModel;
    albedo?: SpectrumProperty;
    roughness?: ScalarProperty;       // ggx: alpha = roughness², clamped ≥ 1e-3 (mirrors are a delta model)
    f0?: SpectrumProperty;            // ggx: normal-incidence reflectance — the conductor's color
    ior?: IndexProperty;              // dielectric: region's interior IOR (→ generated ior_of table)
    transmittance?: SpectrumProperty; // dielectric: interface tint; interior absorption is the medium's job (§4.4)
    emission?: SpectrumProperty;
    /** Interior medium (§3.5/§4.4). Composes with any surface model; required for model 'none'. */
    medium?: MediumDescription;
    /**
     * §6.2 registry opt-in: an emissive material on an ANALYTIC quad/sphere object becomes a
     * samplable light (default true for those shapes; constant emission only in v1). On SDF
     * shapes `true` is a Validator error (V1-C2) — emissive SDFs stay path-only and still glow.
     */
    sampleAsLight?: boolean;
    /**
     * OPEN VOCABULARY (A6, materials-§7): the legal property keys are the model's
     * SCHEMA ROWS, not this interface — a new model's new property (`sheen: 0.7`)
     * is authored directly; the Validator warns on keys no present model declares.
     * The named fields above are the current models' properties, kept for
     * autocomplete/docs. Meta-keys (model/medium/sampleAsLight) are reserved
     * (registry-test-enforced against row-source collisions).
     */
    [key: string]: MaterialProperty | MaterialModel | MediumDescription | boolean | undefined;
}

// --- Lights ---
// ONE radiometric authoring word (B2, owner-decided Jul 17 2026): `emission`, the
// same word materials use — a Spectrum (scalar broadcasts). Area emitters author
// emitted RADIANCE Le (shared EXACTLY with the desugared region's material emission
// — the pt ≡ pt-nee invariant is now visibly one field); delta-POSITION lights author
// RADIANT INTENSITY I (W/sr; a delta has no radiance — standard convention);
// delta-DIRECTION lights (directional, beam — impl-plan-directional-beam) author
// IRRADIANCE E (W/m², ⊥ to the propagation direction) — the ladder's fourth rung.
// Human conveniences (power in watts, color temperature) belong to the AUTHORING
// layer, which knows the object: power is per-OBJECT (Φ/(π·A) needs an area), so it
// can never be a material/IR quantity. The intensity×color factoring died here.
// (The ENVIRONMENT's `intensity` is different — a LIVE runtime multiplier slider,
// not authored factoring — and deliberately survives.)

/** An authored light — the OPEN door (D2, the B1 treatment; materials' precedent).
 *  `kind` is a LIGHT_KINDS registry key; the legal fields beyond `kind`/`emission` are
 *  exactly the kind descriptor's `authoredParams` rows (Validator-enforced: unknown-key /
 *  required / shape / constraint, with row defaults framework-applied). The per-kind
 *  field documentation lives ON the descriptors, next to the math that reads it. */
export interface LightDescription {
    kind: string;
    /** ONE radiometric word (B2): Le for area kinds, radiant intensity (W/sr) for
     *  delta-position kinds, irradiance (W/m²) for delta-direction kinds; scalar
     *  broadcasts. Constant Spectrum or (driven-lights Stage A) a `{param}`
     *  slider — for hittable kinds the SAME uniform the desugared region's material
     *  emission reads. Geometry rows stay constant in v1. */
    emission: LightEmission;
    [key: string]: unknown;
}

/** Authored light radiance/intensity — the Model B split surface for a radiometric
 *  value read at a point. */
export type LightEmission = SpectrumValue;

