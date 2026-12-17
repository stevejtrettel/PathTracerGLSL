// Geometry primitive registry barrel (impl-plan-geometry-descriptors).
// Re-exports the built-in primitive registry (`registry.ts`), schema-derived codegen &
// SDF marching/normal emitters (`sdfCodegen.ts`), and constant-placement folding
// (`placementFold.ts`).

export type { PrimitiveDescriptor, PrimitiveEmitCtx, PrimitiveValues, PrimitiveParamSpec } from '../descriptors.js';
export { canonicalPlane } from './plane/plane.js';
export { quadCross, quadNormal } from './quad/quad.js';
export { sphereSurfaceIntegral } from './sphere/sphere.js';
export { diskSurfaceIntegral, unitVec3 } from './disk/disk.js';

export {
    PRIMITIVES,
    orderedPrimitiveTypes,
    primitive,
    marchBoundFor,
    primitiveIsBounded,
    primitiveBounds,
    resolveBackend,
} from './registry.js';

export {
    structName,
    resolvePrimitiveValues,
    emitCtor,
    emitSdfCall,
    emitAnalyticTest,
    emitNormalCall,
    emitSignedDistance,
    emitSdfIntersect,
    marchPoint,
    emitSdfNormal,
} from './sdfCodegen.js';

export {
    derivedFold,
    canonicalizePrimitiveParameters,
    foldPlacementIntoParameters,
    paramsRecordFloats,
    type ClassifiedPlacement,
    classifyPlacement,
} from './placementFold.js';
