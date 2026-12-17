// compiler/types/compiled.ts
// Compiled renderer contract: shaders, uniforms, parameters, pipeline, exports, and ICompiler.

import type { SceneDataPlan } from '../sceneData.js';
import type { SceneDescription } from './scene.js';
import type { RenderStrategy } from './strategy.js';

/**
 * GLSL shader program (vertex + fragment)
 */
export interface ShaderProgram {
    vertex: string;
    fragment: string;
}

/**
 * Supported GLSL uniform types
 */
export type UniformType =
    | 'float'
    | 'float[]'   // GLSL `float u_x[N]`, uploaded via uniform1fv (driven-lights CDF arrays)
    | 'int'
    | 'bool'
    | 'vec2'
    | 'vec3'
    | 'vec4'
    | 'mat3'
    | 'mat4'
    | 'sampler2D'
    | 'samplerCube';

/**
 * Binding between shader uniform and application parameters.
 * Part of the compiled contract the engine executes (CompiledRenderer.uniforms);
 * defined HERE with the rest of it — engine/types.ts re-exports (import direction
 * is App → Engine → Compiler, never the reverse).
 */
export interface UniformBinding {
    uniform: string;
    parameters: string[];
    type: UniformType;
    compute: (params: Record<string, any>) => any;
}

/**
 * Parameter-namespace reservations (naming batch N2 — audit P3 made explicit).
 * The compiler never invents parameter names (fable-transforms §6), but the ENGINE
 * and APP mint these; an authored {param} colliding with them would silently fight
 * the builtin channel. The Validator rejects authored params matching either list.
 *
 * - engine.*      — per-frame engine builtins (resolution, sampleCount, resetSalt, …)
 * - env.*         — environment-feature-minted (env.selectProb, env.rotation)
 * - debug.* / renderer.* — display-mode extension channels
 * - camera.position / camera.target — OrbitControls' live channel (+ authored pose
 *   defaults); camera.frame additionally carries a HIDDEN Float32Array coercion in
 *   ParameterStore.restore. camera.fov is deliberately NOT reserved — it is the
 *   authored fixture convention.
 */
export const RESERVED_PARAM_PREFIXES = ['engine.', 'env.', 'debug.', 'renderer.'] as const;
export const RESERVED_PARAM_PATHS = ['camera.position', 'camera.target', 'camera.frame'] as const;

/**
 * Parameter metadata for UI generation and validation
 *
 * Defines how module parameters behave and how they should be displayed.
 * Travels with CompiledRenderer.parameters — same contract, same home.
 */
export interface ParameterMetadata {
    // Required
    type: 'float' | 'int' | 'bool' | 'vec2' | 'vec3' | 'vec4' | 'color';
    /** RADIOMETRIC magnitude (E2): the panel renders chroma × intensity (HdrColorInput)
     *  instead of an LDR swatch, so editing can never clamp an emission of 40 to ≤1.
     *  Plain 'color' without this flag stays a swatch (albedo/f0 — genuinely [0,1]). */
    hdr?: boolean;
    default: any;

    // For numeric types
    range?: [number, number];
    step?: number;
    values?: number[];
    options?: string[];  // Named options for discrete int values

    // UI hints
    name?: string;
    unit?: string;
    group?: string;
    help?: string;

    // Behavior
    triggersReset?: boolean;
}

/**
 * Texture format for framebuffer attachments
 */
export type FramebufferFormat = 'rgba32f' | 'rgba16f' | 'rgba8' | 'r32f';

/**
 * Framebuffer configuration
 *
 * Defines a GPU framebuffer and its associated texture(s)
 */
export interface FramebufferConfig {
    /** Unique identifier for this framebuffer */
    id: string;

    /**
     * Framebuffer type:
     * - 'screen': default framebuffer (canvas)
     * - 'texture': single framebuffer with one texture
     * - 'double_buffer': ping-pong pair for accumulation
     */
    type: 'screen' | 'texture' | 'double_buffer';

    /**
     * Fixed pixel size (owner-approved contract EXTENSION, env-as-light T4): a framebuffer
     * with `size` allocates at exactly [width, height] and is EXEMPT from canvas resize.
     * Absent = canvas-sized (all pre-T4 behavior unchanged). Use case: bake targets whose
     * dimensions are data (an equirect table), not display geometry.
     */
    size?: [number, number];

    /**
     * Texture format(s)
     *
     * Single attachment:
     * - format: 'rgba32f' → single texture at COLOR_ATTACHMENT0
     *
     * Multiple Render Targets (MRT):
     * - format: ['rgba32f', 'rgba8', 'rgba16f'] → attachments at locations 0, 1, 2
     *
     * Array index corresponds to attachment location (COLOR_ATTACHMENT0 + index)
     *
     * Supported formats:
     * - rgba32f: 32-bit float RGBA (HDR accumulation)
     * - rgba16f: 16-bit float RGBA (HDR intermediate)
     * - rgba8: 8-bit RGBA (LDR display)
     * - r32f: 32-bit float single channel
     */
    format?: FramebufferFormat | FramebufferFormat[];
}

/**
 * Buffer swap instruction
 *
 * Describes how to swap framebuffers after rendering
 */
export interface SwapInstruction {
    /**
     * Swap type:
     * - 'swap': flip current/previous for double_buffer (ping-pong)
     * - 'rotate': rotate through queue (for temporal history)
     */
    type: 'swap' | 'rotate';

    /** Buffer IDs to swap/rotate */
    buffers: string[];
}

/**
 * Render pass execution specification
 */
export interface RenderPass {
    /** Unique identifier for this pass */
    id: string;

    /** Which shader to execute */
    shader: string;

    /**
     * Input resources (textures, etc.)
     *
     * For MRT framebuffers, use ':N' syntax to specify attachment:
     * - 'u_previous': 'accumulation_previous' → reads attachment 0
     * - 'u_albedo': 'accumulation_previous:1' → reads attachment 1
     * - 'u_normal': 'accumulation_previous:2' → reads attachment 2
     */
    inputs?: {
        textures?: Record<string, string>;  // uniform name → texture id (with optional :N)
    };

    /**
     * Output framebuffer id(s)
     *
     * Single output:
     * - output: 'accumulation_current' → writes to attachment 0
     *
     * Multiple Render Targets (MRT) - use array with ':N' syntax:
     * - output: ['accumulation_current:0', 'accumulation_current:1', 'accumulation_current:2']
     *
     * For MRT, fragment shader must declare multiple outputs:
     * layout(location = 0) out vec4 o_radiance;
     * layout(location = 1) out vec4 o_albedo;
     *
     * Note: All MRT outputs must reference the same base framebuffer
     */
    output: string | string[];

    /** Execution control */
    execution: {
        /**
         * Execution type:
         * - 'once': execute once per frame
         * - 'loop': execute multiple times (iterations specified)
         */
        type: 'once' | 'loop';

        /** Number of iterations (for 'loop' type) */
        iterations?: number;

        /**
         * Clear framebuffer before rendering
         * For MRT, clears all attachments
         */
        clearBeforeRender?: boolean;
    };
}

/**
 * Render pipeline specification
 *
 * Complete description of GPU work to execute.
 * Engine executes this blindly without knowing about scene/strategy.
 */
export interface RenderPipeline {
    /** Framebuffer definitions */
    framebuffers: FramebufferConfig[];

    /** Render passes in execution order */
    passes: RenderPass[];

    /** Post-frame operations (buffer swaps, etc.) */
    postFrame?: {
        swaps?: SwapInstruction[];
    };
}

/**
 * Block-level source map for error reporting.
 * Maps line ranges in assembled GLSL back to source blocks.
 */
export interface SourceMap {
    /** Which shader this source map is for */
    shaderId: string;

    /** Ordered block mappings covering all lines */
    blocks: SourceBlockMapping[];

    /** Full assembled GLSL source for error context display */
    assembledSource?: string;
}

/**
 * A line range in assembled GLSL mapped to its source block.
 */
export interface SourceBlockMapping {
    /** Origin label: 'glsl/core/structs.glsl' or 'generated:sdf-dispatch' */
    origin: string;

    /** First line in assembled output (1-based) */
    startLine: number;

    /** Last line in assembled output (1-based, inclusive) */
    endLine: number;
}

/**
 * Export target specification
 *
 * Defines how to export a specific output (HDR, LDR, AOVs, etc.)
 * from a rendered frame.
 */
/** How a picture is shown: 'tonemap' = the strategy's exposure, tone curve and display
 *  encoding (radiometric pictures); 'unit' = a value in [0, 1] (clamped), sRGB-encoded;
 *  'signed' = a value in [−1, 1] shown as 0.5·x + 0.5 (clamped), not sRGB-encoded. */
export type PictureView = 'tonemap' | 'unit' | 'signed';

/** The file formats a picture can be saved in: 'hdr' = its raw floats as Radiance RGBE (which
 *  cannot store negative values), 'png' = 8-bit through its view mapping. */
export type PictureFormat = 'hdr' | 'png';

/** One per-pixel picture: its export name, the fragment output that writes it, the sampler
 *  that reads its previous-frame value (bound only when the mode reads history), the display
 *  program's sampler for it, how it is shown, and how it can be saved. Declared by the
 *  component that adds the picture; the compiler builds the picture list, layout, exports
 *  and display from these facts. */
export interface PictureFacts {
    name: string;
    output: string;
    previous: string;
    display: string;
    view: PictureView;
    formats: PictureFormat[];
}

export interface ExportTarget {
    /** Which framebuffer to read from */
    bufferId: string;

    /** Data format to read */
    format: 'float' | 'byte';

    /** Optional: number of channels (1=depth, 3=RGB, 4=RGBA). Default: 4 */
    channels?: 1 | 3 | 4;

    /** Present when this export is one of the program's per-pixel pictures: how it is shown
     *  (`view`) and the file formats it can be saved in (`formats`). The export targets that
     *  carry it ARE the pictures, in planned order; the first is the main picture. */
    picture?: { view: PictureView; formats: PictureFormat[] };

    /**
     * Which color attachment to read (for MRT framebuffers)
     * Defaults to 0 if not specified
     *
     * Example:
     * - attachment: 0 → reads from COLOR_ATTACHMENT0 (radiance)
     * - attachment: 1 → reads from COLOR_ATTACHMENT1 (albedo)
     * - attachment: 2 → reads from COLOR_ATTACHMENT2 (normal)
     */
    attachment?: number;
}

/**
 * Compiled renderer output
 *
 * Complete output from Compiler, input to Engine.
 * Contains everything Engine needs to execute rendering.
 */
export interface CompiledRenderer {
    /** Unique identifier for this renderer */
    id: string;

    /** Compiled GLSL shaders (shader id → program) */
    shaders: Map<string, ShaderProgram>;

    /** Execution pipeline specification */
    pipeline: RenderPipeline;

    /** Parameter → uniform bindings for parameter system */
    uniforms: UniformBinding[];

    /** Source maps for error reporting (shader id → source map) */
    sourceMaps?: Map<string, SourceMap>;

    /** Optional: parameter metadata for UI */
    parameters?: Record<string, ParameterMetadata>;

    /**
     * Optional: export targets for reading rendered outputs
     *
     * Standard exports:
     * - 'radiance': HDR radiance (float, RGBA)
     * - 'ldr': LDR display (byte, RGBA)
     *
     * Custom exports (AOVs):
     * - 'albedo', 'normal', 'depth', etc.
     */
    exportTargets?: Record<string, ExportTarget>;

    /** ON-DEMAND LDR recipe (engine-app pass E5 — a CONTRACT EXTENSION, owner-approved
     *  Jul 19 2026): everything the engine needs to run the display pass into the LDR
     *  scratch buffer for PNG export, shipped as DATA. The engine had memorized four
     *  compiler names ('display-pass', 'u_radiance', 'accumulation_previous', 'ldr') —
     *  a silent-runtime-breakage class on any compiler rename; now the compiler, which
     *  owns those names, declares them. Absent ⇒ the renderer has no display pass
     *  (bake renderers) and renderView errors honestly. */
    ldrRecipe?: {
        /** The pipeline pass to re-run (the display pass's id). */
        passId: string;
        /** Texture-input overrides for the re-run (display's radiance input → the
         *  post-swap accumulation buffer, so LDR matches what HDR export reads). */
        inputs: Record<string, string>;
        /** The framebuffer to render into (the byte-format LDR scratch target). */
        output: string;
    };
}

/**
 * The OPTIONAL scene-data structures a set of programs reads. Each is built (and given
 * space in the shared data textures) only when some program on the scene reads it; the
 * geometry every program needs includes meshes, instance placements and their TLAS.
 * See docs/claude-data-exact-linkage.md.
 */
export interface DataReads {
    /** The compressed wide BVH over instance batches (instanceAccel 'cwbvh'). */
    cwbvh: boolean;
    /** The light tree (lightSelection 'bvh'). */
    lightTree: boolean;
    /** World-space vertices and triangle-area CDFs for sampled mesh emitters. */
    meshLights: boolean;
    /** The object table: its TLAS, records and region→material ids (objectDispatch 'table'). */
    sceneTable: boolean;
}

/**
 * The renderers of one scene, compiled together. All of them share one set of scene-data
 * textures, laid out for `dataReads` — the union of what the renderers read — so the App
 * builds exactly the data these renderers use, and every program's baked texture offsets
 * match the bytes it uploads.
 */
export interface CompiledScene {
    /** One renderer per strategy, in the order given. */
    renderers: CompiledRenderer[];
    dataReads: DataReads;
    /** What to build into the shared scene-data textures, and where (the App executes it). */
    sceneData: SceneDataPlan;
    /** Warnings from every stage, deduplicated (scene rules run once per strategy). A
     *  successful compile used to drop them, so "this field is ignored" / "this knob does
     *  nothing" reached no one unless the compile also failed. */
    warnings: string[];
}

/**
 * Compiler interface
 *
 * Compiles scene description + render strategy into executable renderer
 */
export interface ICompiler {
    /**
     * Compile a scene + strategy into a renderer
     *
     * @param scene - Scene description (geometry, materials, lights)
     * @param strategy - Rendering strategy (algorithms, settings)
     * @returns Compiled renderer ready for Engine execution
     */
    compile(scene: SceneDescription, strategy: RenderStrategy): CompiledRenderer;

    /** Compile all of a scene's renderers against one shared data layout (see CompiledScene). */
    compileScene(scene: SceneDescription, strategies: RenderStrategy[]): CompiledScene;
}
