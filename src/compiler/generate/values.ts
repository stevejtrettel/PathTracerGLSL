// compiler/generate/values.ts
// THE ONE PLACE the SCENE_VALUE constant/driven split is decided (Model B, owner-locked Jul 18 2026).
//
//   CONSTANT value  → baked inline as a literal.
//   DRIVEN {param}  → a `u_`-prefixed uniform read. The `u_` prefix is the "this is LIVE"
//                     marker — a specializing compiler shows what it baked vs parameterized,
//                     so the distinction stays visible at every use site.
//
// ── The decision procedure (which mechanism does a quantity use?) ──────────────────────────
// "constant vs uniform" is not one decision; it is a classification over categories, each with
// ONE canonical mechanism. Classify any quantity the shader needs, in order:
//   1. Changes the SHAPE of the computation (which objects/models/loop/projection)? → STRUCTURAL
//      (codegen literals / #define selector — recompile to change).
//   2. A coordinate FRAME on the geometry query?                                    → FRAME_PLACEMENT
//      (fold when constant / rigid-frame uniform pair when driven — Planner).
//   3. A camera control (the measuring instrument)?                                 → INSTRUMENT
//      (always a uniform — features/camera.ts).
//   4. Engine plumbing (RNG / sample count / resolution / image size)?              → ENGINE_BUILTIN
//      (always a uniform).
//   5. DERIVED from other params once per frame (CDF, camera basis, cos/sin, aspect)? → DERIVED
//      (a CPU `compute` closure → uniform / float[] — NEVER recomputed per-thread on the GPU).
//   6. Otherwise an authored SCENE value (albedo, emission, ior, sky color)          → SCENE_VALUE
//      (THIS file — emitValue / mintValueUniform).
//
// Every family that emits a SCENE_VALUE (materials, media, lights, the constant-env color, the
// region-indexed ior) routes its use sites through emitValue and its declarations through
// mintValueUniform — enforced by tests/compiler/valuesSplitPoint.test.ts. One DERIVED exception
// keeps its own idiom because it is not a name swap: the light selection CDF (a float[] fed by
// computeSelectPdf). The environment's intensity/rotation are the deliberate always-live controls.

import type { DiagnosticBag } from '../../errors/core/DiagnosticBag.js';
import { declareParameter } from './parameters.js';
import { isValueParam, isGlslExpression, type Vec3, type ValueParam, type GlslExpression, type NamedSpectrumValue, type ParameterMetadata } from '../types.js';
import { isAttributeValue, type PlannedUniform, type AttributeValue } from '../plan/types.js';
import { paramToUniform } from '../../components/glsl-format.js';
import { attributeFetch } from '../../components/intersection/instancing/instancing.js';
import { namedKindOf } from '../../components/color/spectra/index.js';
import type { SpectrumRole } from '../../components/descriptors.js';
import { rgbStandIn } from '../../components/color/values.js';
import { sharedCalculation } from '../../components/param.js';

/** A parameter-surface value: constant, driven ({param}), a spatial expression (surface
 *  properties and medium coefficients) or a per-instance attribute. */
export type ParamValue = Vec3 | number | GlslExpression | ValueParam<Vec3 | number> | NamedSpectrumValue | AttributeValue;

/** Where a value is being emitted: how to write an expression (the default is its source), and
 *  the GLSL expression of the instance index when one is in scope (a per-instance value needs
 *  it). */
export interface EmitValueOptions {
    exprFormat?: (e: GlslExpression) => string;
    instance?: string;
}

/**
 * USE SITE. What the emitted GLSL reads for a value:
 *   driven       → its `u_` uniform name (live),
 *   expr         → `exprFormat(e)` (default: the raw source; media coefficients override it
 *                  to clamp; media phase params override it to throw — expressions are
 *                  Validator-rejected there),
 *   per instance → its attribute record at `instance` (attributeFetch),
 *   const        → the baked literal via `format`.
 */
export function emitValue(v: ParamValue, format: (x: never) => string, options: EmitValueOptions = {}): string {
    if (isAttributeValue(v)) {
        if (options.instance === undefined) {
            throw new Error('emitValue: a per-instance value reached a site with no instance index in scope');
        }
        const { base, slot, count, shape } = v.attribute;
        const fetch = attributeFetch(options.instance, slot, count, base);
        return shape === 'vec3' ? `${fetch}.xyz` : `${fetch}.x`;
    }
    if (namedKindOf(v)) {
        // Backstop: named spectrum kinds (blackbody, index formulas) are emitted by their
        // kind, through emitSpectrum or emitIndex. Reaching a plain-value site is a bug.
        throw new Error(`emitValue: a ${namedKindOf(v)!.label} value reached a plain-value site — spectrum slots emit through their kind`);
    }
    if (isValueParam(v)) return paramToUniform(v.param);
    if (isGlslExpression(v)) return (options.exprFormat ?? ((e) => e.source))(v);
    return format(v as never);
}

function standIn(params: Record<string, unknown>, prop: ParamValue, role: SpectrumRole) {
    return rgbStandIn(prop, role, params);
}

/** Spectrum properties accept an achromatic scalar even on live updates. */
function broadcast(params: Record<string, unknown>, path: string, fallback: number | number[] | undefined) {
    const value = params[path] ?? fallback;
    return typeof value === 'number' ? [value, value, value] : value as number[];
}

/**
 * DECLARATION + slider. Mint the uniform and ParameterMetadata for a DRIVEN value (or the
 * declared params of an EXPRESSION). Check every live declaration. Uniform names
 * are deduplicated only once, by mergeContributions, after all readers are known.
 */
export function mintValueUniform(
    prop: ParamValue,
    glslType: 'vec3' | 'float',
    metaType: 'color' | 'float',
    uniforms: PlannedUniform[],
    parameters: Record<string, ParameterMetadata>,
    bag: DiagnosticBag,
    /** E2: radiometric-magnitude marker — callers pass true for emission/σ/ε-class
     *  quantities so the panel renders chroma × intensity, never an LDR swatch. */
    hdr = false,
    color: 'rgb' | 'spectral' = 'rgb',
    /** The setting's role; a named kind in an RGB program needs it for its stand-in. */
    role?: SpectrumRole,
): void {
    // Expression-declared params (heterogeneous D4): each declared slider becomes a live FLOAT
    // uniform named from its path, exactly like a ValueParam — the expression source references
    // the derived name (u_fog_gain).
    if (isGlslExpression(prop)) {
        for (const p of prop.params ?? []) {
            uniforms.push({ name: paramToUniform(p.param), type: 'float', parameterPath: p.param, default: p.default });
            const seg = p.param.split('.');
            declareParameter(parameters, p.param, {
                type: 'float', default: p.default, name: capitalize(seg[seg.length - 1]),
                group: seg.length > 1 ? seg[0] : undefined, triggersReset: true,
                ...(p.min !== undefined && p.max !== undefined ? { range: [p.min, p.max] } : {}),
            }, bag);
        }
        return;
    }
    const kind = namedKindOf(prop);
    if (kind) {
        // Both representations share the controls. Only spectral programs
        // read the kind's wavelength uniforms.
        const bindings = color === 'spectral' ? uniforms : [];
        kind.mint?.(prop, {
            uniforms: bindings,
            declareParameter: (path, meta) => declareParameter(parameters, path, meta, bag),
            mint: (value, t, m, h) => mintValueUniform(value as ParamValue, t, m, bindings, parameters, bag, h),
        });
        if (color === 'spectral') return;

        const deps = kind.liveParams(prop);
        if (deps.length === 0) return;   // a constant stand-in is a literal
        if (role === undefined) throw new Error(`mintValueUniform: a live ${kind.label} value in an RGB program needs its setting's role`);
        const name = standInUniform(prop, role);
        uniforms.push({
            name, type: role === 'index' ? 'float' : 'vec3',
            parameterPath: deps[0], parameterPaths: deps,
            default: rgbStandIn(prop, role),
            compute: sharedCalculation(standIn, prop, role),
        });
        return;
    }
    if (!isValueParam(prop)) return;
    const path = prop.param;

    uniforms.push({
        name: paramToUniform(path),
        type: glslType,
        parameterPath: path,
        default: prop.default as number | number[] | undefined,
        ...(glslType === 'vec3' ? { compute: sharedCalculation(broadcast, path, prop.default) } : {}),
    });

    const seg = path.split('.');
    declareParameter(parameters, path, {
        type: metaType,
        ...(hdr && metaType === 'color' ? { hdr: true } : {}),
        default: prop.default,
        name: capitalize(seg[seg.length - 1]),
        group: seg.length > 1 ? seg[0] : undefined,
        triggersReset: true,
        ...(prop.min !== undefined && prop.max !== undefined ? { range: [prop.min, prop.max] } : {}),
    }, bag);
}

function capitalize(s: string): string {
    return s.length ? s[0].toUpperCase() + s.slice(1) : s;
}

/** The uniform that carries a slider-driven stand-in in an RGB program, recomputed on the CPU
 *  when one of the kind's sliders moves. Named from the value and the role, so identical values
 *  share it. */
export function standInUniform(value: unknown, role: SpectrumRole): string {
    return `u_standin_${fnv1a(`${role}:${JSON.stringify(value)}`)}`;
}

/** 32-bit FNV-1a of a string, as 8 hex digits. */
function fnv1a(s: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
}
