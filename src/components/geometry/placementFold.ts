// components/geometry/placementFold.ts
// Constant-placement folding, canonicalization, params-tier eligibility, and residual
// classification for primitive shapes (fable-transforms §5, impl-plan-placement-fold).

import type { PrimitiveDescriptor, PrimitiveValues } from '../descriptors.js';
import {
    IDENTITY_QUAT,
    IDENTITY_SIMILARITY,
    isIdentityRotation,
    isIdentityTranslation,
    quatRotate,
    similarityApplyDirection,
    similarityApplyPoint,
    similarityApplyVector,
    type Similarity,
    type Vec3Tuple,
} from './similarity.js';
import { PRIMITIVES, primitive } from './registry.js';
import { resolvePrimitiveValues } from './sdfCodegen.js';

/** The kind-derived fold (T2): each row transforms independently by its declared
 *  geometric kind. Correct exactly for SEPARABLE parameter sets — a coupled rule
 *  (plane's offset) declares a descriptor `fold` override instead. */
export function derivedFold(d: PrimitiveDescriptor, v: PrimitiveValues, g: Similarity): PrimitiveValues {
    const out: PrimitiveValues = { ...v };
    for (const f of d.params) {
        const value = v[f.name];
        if (value === undefined) continue;
        switch (f.kind) {
            case 'point':
                out[f.name] = similarityApplyPoint(g, value as Vec3Tuple);
                break;
            case 'vector':
                out[f.name] = similarityApplyVector(g, value as Vec3Tuple);
                break;
            case 'direction':
                out[f.name] = similarityApplyDirection(g, value as Vec3Tuple);
                break;
            case 'length':
                out[f.name] = Array.isArray(value)
                    ? value.map((x) => g.scale * x)
                    : g.scale * (value as number);
                break;
            case 'angle':
            case 'scalar':
                break;   // similarity-invariant: no rotation or scale changes an angle or a ratio
            case 'area':
                out[f.name] = g.scale * g.scale * (value as number);   // surface measure: ×s²
                break;
        }
    }
    return out;
}

/** Can a translation fold into this primitive's rows? Point rows absorb T directly;
 *  a coupled `fold` override (plane: offset absorbs T through the normal) also can. */
function foldsTranslation(d: PrimitiveDescriptor): boolean {
    return d.fold !== undefined || d.params.some((p) => p.kind === 'point');
}

/** Resolution + canonicalization at a Planner entry point (the plane/disk unit-normal
 *  rule). Every Planner path passes through it so downstream descriptor functions
 *  receive complete, canonical values. */
export function canonicalizePrimitiveParameters(type: string, parameters: PrimitiveValues): PrimitiveValues {
    const d = PRIMITIVES[type];
    if (d === undefined) return parameters;
    const resolved = resolvePrimitiveValues(d, parameters);
    return d.canonicalize !== undefined ? d.canonicalize(resolved) : resolved;
}

/**
 * Constant-placement lowering into canonical parameters (fable-transforms §5.1/§5.2).
 * Total for `similarityClosed` primitives; for non-closed primitives exact only when
 * rotation is identity (a rotated non-closed placement throws — route through
 * `classifyPlacement`).
 */
export function foldPlacementIntoParameters(
    type: string,
    parameters: PrimitiveValues,
    g: Similarity,
): PrimitiveValues {
    const d = primitive(type);
    if (!d.similarityClosed && !isIdentityRotation(g.rotation)) {
        throw new Error(`geometry: '${type}' is not similarityClosed — a rotated placement cannot fold into its parameters (route through classifyPlacement)`);
    }
    if (!foldsTranslation(d) && !isIdentityTranslation(g.translation)) {
        throw new Error(`geometry: '${type}' is CANONICAL (no position row — fable-sdf-contract §2) — a translated placement cannot fold into its parameters (route through classifyPlacement)`);
    }
    const resolved = resolvePrimitiveValues(d, parameters);
    const canonical = d.canonicalize !== undefined ? d.canonicalize(resolved) : resolved;
    return d.fold ? d.fold(canonical, g) : derivedFold(d, canonical, g);
}

/** Params-tier record width in FLOATS (impl-plan-placement-fold stage 3), or null when
 *  the shape cannot take the params tier. */
export function paramsRecordFloats(type: string): number | null {
    const d = PRIMITIVES[type];
    if (d === undefined || !d.similarityClosed || !d.provides.analytic) return null;
    if (d.derivedCtorFields !== undefined || (d.derivedFields?.length ?? 0) > 0) return null;
    if (d.params.some((p) => p.kind !== 'point' && p.kind !== 'length')) return null;
    let n = 0;
    for (const p of d.params) n += p.shape === 'vec3' ? 3 : 1;
    return n <= 4 ? n : null;
}

/** A maximally-folded constant placement: canonical parameters with everything the
 *  rows can absorb folded in, plus the residual similarity the emitted wrapper must
 *  still apply (fable-transforms §5.2). */
export interface ClassifiedPlacement {
    parameters: PrimitiveValues;
    residual: Similarity;
}

/**
 * The maximal constant fold, both backends (ONE truth for Planner and App):
 * `g·Shape(v) = residual · Shape(parameters)` exactly.
 */
export function classifyPlacement(type: string, parameters: PrimitiveValues, g: Similarity): ClassifiedPlacement {
    const d = primitive(type);
    if ((d.similarityClosed || isIdentityRotation(g.rotation))
        && (foldsTranslation(d) || isIdentityTranslation(g.translation))) {
        return { parameters: foldPlacementIntoParameters(type, parameters, g), residual: IDENTITY_SIMILARITY };
    }
    const resolved = resolvePrimitiveValues(d, parameters);
    const canonical = d.canonicalize !== undefined ? d.canonicalize(resolved) : resolved;
    const pointRows = d.params.filter((p) => p.kind === 'point');
    const orientationRows = d.params.some((p) => p.kind === 'direction' || p.kind === 'vector');
    if (pointRows.length === 0 && !orientationRows && d.fold === undefined) {
        const folded = derivedFold(d, canonical, { rotation: IDENTITY_QUAT, translation: [0, 0, 0], scale: g.scale });
        return { parameters: folded, residual: { rotation: g.rotation, translation: g.translation, scale: 1 } };
    }
    if (pointRows.length !== 1 || orientationRows) {
        return { parameters: canonical, residual: g };
    }
    const folded = derivedFold(d, canonical, g);
    const c = folded[pointRows[0].name] as Vec3Tuple;
    const rc = quatRotate(g.rotation, c);
    return {
        parameters: folded,
        residual: { rotation: g.rotation, translation: [c[0] - rc[0], c[1] - rc[1], c[2] - rc[2]], scale: 1 },
    };
}
