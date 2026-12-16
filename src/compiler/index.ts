// compiler/index.ts

export { insertMesh } from '../authoring/insertMesh.js';
export { Compiler } from './Compiler.js';
export { fromHyperboloid, fromPoincareBall, fromKleinBall } from '../components/ambient/hyperbolic/hyperbolic.js';
export { oneShot, pathTrace, type OneShotOptions, type PathTraceOptions } from '../authoring/strategy.js';
export { explainShading } from './plan/illustration.js';
export type {
    ICompiler,
    SceneDescription,
    RenderStrategy,
    IllustrationDescription,
    ReflectionProbe,
    CompiledRenderer,
    ShaderProgram,
    RenderPipeline,
    FramebufferConfig,
    RenderPass,
    SwapInstruction,
    SourceMap,
    SourceBlockMapping
} from './types.js';
