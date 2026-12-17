// compiler/generate/features/intersection/primitives.ts
// Primitive SDF field wrappers and unified primitive_intersect / primitive_intersect_any dispatch.

import { AMBIENT_SPACES } from '../../../../components/ambient/index.js';
import { frameExpressions } from '../intrinsicFrame.js';
import type { PlannedPrimitiveObject } from '../../../plan/types.js';
import { isDrivenPlacement } from '../../../plan/types.js';
import { formatFloat, formatVec3 } from '../../../../components/glsl-format.js';
import {
    primitive,
    structName,
    emitCtor,
    emitSdfCall,
    emitAnalyticTest,
    emitSignedDistance,
    marchPoint,
} from '../../../../components/geometry/index.js';
import { isIdentityScale, type Similarity } from '../../../../components/geometry/similarity.js';
import {
    hoistedShapeName,
    frameArgs,
    emitIntrinsicPlacement,
    emitSdfPlacement,
    emitPlacementQuery,
    coordinateFill,
    primitiveHitFill,
    placementRefs,
} from './placement.js';

/** One tabled SDF object's leaf arm: region id + kind + baked record base texel. */
export interface SdfLeafArm { region: number; type: string; rbase: number }

export function generateSdfFields(
    objects: PlannedPrimitiveObject[],
    tabled: SdfLeafArm[],
    ids: Map<number, string>,
    pointType: string,
): string {
    const lines: string[] = [];
    lines.push('// Generated per-object signed fields (containment targets — impl-plan-sdf-as-shape T5)');

    const tabledTypes = [...new Set(tabled.map((s) => s.type))];
    for (const t of tabledTypes) {
        lines.push(`float sdf_leaf_field_${t}(vec3 p, uint rbase);`);
    }
    if (tabledTypes.length > 0) lines.push('');

    for (const obj of objects) {
        lines.push(`float sdf_${ids.get(obj.index)!}(${pointType} p) {`);
        if (obj.intrinsicPose) lines.push(`    p = intrinsic_local(p, ${frameArgs(obj.intrinsicPose)});`);
        if (obj.placement !== undefined && isDrivenPlacement(obj.placement)) {
            const g = obj.placement;
            lines.push(`    p = placement_rigid(${g.uniformQ}, ${g.uniformTS}, p);`);
            lines.push(`    float s = placement_scale(${g.uniformTS});`);
            lines.push(`    return ${generateSDFCall(obj, ids, 's')};`);
        } else {
            const g = obj.placement as Similarity | undefined;
            if (g !== undefined) lines.push(...emitPlacementQuery(g));
            const scalePrefix = g === undefined || isIdentityScale(g.scale) ? '' : `${formatFloat(g.scale)} * `;
            lines.push(`    return ${scalePrefix}${generateSDFCall(obj, ids, obj.intrinsicPose && frameExpressions(obj.intrinsicPose).scale)};`);
        }
        lines.push(`}`);
        lines.push('');
    }

    return lines.join('\n');
}

function generateSDFCall(obj: PlannedPrimitiveObject, ids: Map<number, string>, scaleExpr?: string): string {
    const constName = hoistedShapeName(obj, ids);
    if (constName !== null) {
        return `${obj.type}_sdf(p, ${constName})`;
    }
    return emitSdfCall(primitive(obj.type), obj.parameters, { point: 'p', scale: scaleExpr, ambient: obj.intrinsicPose?.ambient });
}

function marchedOrIntrinsicArm(
    obj: PlannedPrimitiveObject,
    ids: Map<number, string>,
    chartUv: boolean,
    bound: string | null,
    resetDeferred: boolean,
    ambient: string,
): string[] {
    const d = primitive(obj.type);
    const pl = obj.intrinsicPose ? emitIntrinsicPlacement(obj.intrinsicPose) : emitSdfPlacement(obj.placement);
    const far = bound ?? 'hit.t';
    const lines: string[] = ['    {'];
    for (const s of pl.setup) lines.push(`        ${s}`);
    const rayRef = pl.local ? 'lray' : 'ray';
    if (pl.local) lines.push(`        Ray lray = make_ray(${pl.ro}, ${pl.rd}, ray.wl);`);
    let ref = pl.scale === undefined ? hoistedShapeName(obj, ids) : null;
    if (ref === null) {
        lines.push(`        ${structName(d)} shape = ${emitCtor(d, obj.parameters, pl.scale, ambient)};`);
        ref = 'shape';
    }
    const lp = ambient === 'euclidean' || pl.local ? marchPoint(rayRef, 't', ambient) : 'hit.p';
    const marched = obj.intersect === 'march';

    const body = (t0: string, t1: string): string[] => {
        const call = marched
            ? `${d.type}_sdf_intersect(${rayRef}, ${ref}, ${t0}, ${t1}, t)`
            : `${d.type}_intersect(${rayRef}, ${ref}, t)`;
        if (bound !== null) return [`if (${call} && t < ${far}) return true;`];
        return [
            `if (${call} && t < hit.t) {`,
            ...(resetDeferred ? ['    best_idx = -1;'] : []),
            ...primitiveHitFill('    ', {
                nWorld: pl.nWorld(`${d.type}${marched ? '_sdf' : ''}_normal(${lp}, ${ref})`),
                region: obj.index,
                coordinates: coordinateFill(d, lp, ref, chartUv),
                eps: marched ? 'MARCH_CLEARANCE' : 'spawn_eps_fp(hit.p, hit.ng)',
            }),
            `}`,
        ];
    };

    const cap = d.intrinsicSdfOnly && AMBIENT_SPACES[ambient].marchLimit;
    const stop = cap ? `min(${far}, ${cap})` : far;
    const mb = obj.marchBound;
    if (mb === undefined || mb === 'unbounded') {
        for (const l of body('0.0', stop)) lines.push(`        ${l}`);
    } else {
        const bt = mb === 'self' ? d.type : mb.type;
        const bref = mb === 'self' ? ref : emitCtor(primitive(mb.type), mb.parameters, pl.scale, ambient);
        const enclosing = ambient !== 'euclidean' && mb !== 'self';
        const interval = enclosing ? `${bt}_bound_interval` : `${bt}_interval`;
        const overlaps = enclosing ? ` && b0 <= ${stop}` : '';
        lines.push(`        float b0, b1;`);
        lines.push(`        if (${interval}(${rayRef}, ${bref}, b0, b1)${overlaps}) {`);
        for (const l of body(enclosing ? '0.0' : 'b0', `min(b1, ${stop})`)) lines.push(`            ${l}`);
        lines.push(`        }`);
    }
    lines.push('    }');
    return lines;
}

function axisAlignedPlane(obj: PlannedPrimitiveObject): { axis: 'x' | 'y' | 'z'; sign: 1 | -1; offset: number } | null {
    if ((obj.type !== 'plane' && obj.type !== 'halfspace') || obj.placement !== undefined) return null;
    const n = obj.parameters.normal as number[];
    const offset = (obj.parameters.offset as number | undefined) ?? 0;
    const axes: Array<'x' | 'y' | 'z'> = ['x', 'y', 'z'];
    for (let i = 0; i < 3; i++) {
        if (Math.abs(Math.abs(n[i]) - 1) < 1e-6 && Math.abs(n[(i + 1) % 3]) < 1e-6 && Math.abs(n[(i + 2) % 3]) < 1e-6) {
            return { axis: axes[i], sign: n[i] > 0 ? 1 : -1, offset };
        }
    }
    return null;
}

function axisPlaneTExpr(ap: { axis: 'x' | 'y' | 'z'; sign: 1 | -1; offset: number }, useInvDir: boolean): string {
    const o = `ray.origin.${ap.axis}`;
    const mul = useInvDir ? `* inv_dir.${ap.axis}` : `/ ray.direction.${ap.axis}`;
    if (ap.offset === 0) return `-${o} ${mul}`;
    return ap.sign > 0
        ? `-(${o} + ${formatFloat(ap.offset)}) ${mul}`
        : `(${formatFloat(ap.offset)} - ${o}) ${mul}`;
}

interface AxisAlignedQuadInfo {
    axis: 'x' | 'y' | 'z';
    coord: number;
    uAxis: 'x' | 'y' | 'z';
    uMin: number;
    uMax: number;
    vAxis: 'x' | 'y' | 'z';
    vMin: number;
    vMax: number;
    normal: [number, number, number];
}

function axisAlignedQuad(obj: PlannedPrimitiveObject): AxisAlignedQuadInfo | null {
    if (obj.type !== 'quad' || obj.placement !== undefined) return null;
    const c = obj.parameters.corner as number[] | undefined;
    const e1 = obj.parameters.edge1 as number[] | undefined;
    const e2 = obj.parameters.edge2 as number[] | undefined;
    if (!Array.isArray(c) || !Array.isArray(e1) || !Array.isArray(e2)) return null;
    const singleAxis = (v: number[]): number => {
        let found = -1;
        for (let i = 0; i < 3; i++) {
            if (Math.abs(v[i]) > 1e-8) {
                if (found >= 0) return -1;
                found = i;
            }
        }
        return found;
    };
    const uIdx = singleAxis(e1);
    const vIdx = singleAxis(e2);
    if (uIdx < 0 || vIdx < 0 || uIdx === vIdx) return null;
    const nIdx = 3 - uIdx - vIdx;
    const axes: Array<'x' | 'y' | 'z'> = ['x', 'y', 'z'];
    const cx = e1[1] * e2[2] - e1[2] * e2[1];
    const cy = e1[2] * e2[0] - e1[0] * e2[2];
    const cz = e1[0] * e2[1] - e1[1] * e2[0];
    const len = Math.hypot(cx, cy, cz);
    if (len < 1e-8) return null;
    return {
        axis: axes[nIdx],
        coord: c[nIdx],
        uAxis: axes[uIdx],
        uMin: Math.min(c[uIdx], c[uIdx] + e1[uIdx]),
        uMax: Math.max(c[uIdx], c[uIdx] + e1[uIdx]),
        vAxis: axes[vIdx],
        vMin: Math.min(c[vIdx], c[vIdx] + e2[vIdx]),
        vMax: Math.max(c[vIdx], c[vIdx] + e2[vIdx]),
        normal: [cx / len, cy / len, cz / len],
    };
}

function axisQuadTExpr(aq: AxisAlignedQuadInfo, useInvDir: boolean): string {
    const o = `ray.origin.${aq.axis}`;
    const mul = useInvDir ? `* inv_dir.${aq.axis}` : `/ ray.direction.${aq.axis}`;
    return aq.coord === 0 ? `-${o} ${mul}` : `(${formatFloat(aq.coord)} - ${o}) ${mul}`;
}

function constantShapeExpr(obj: PlannedPrimitiveObject, ids: Map<number, string>): string {
    return hoistedShapeName(obj, ids) ?? emitCtor(primitive(obj.type), obj.parameters);
}

interface AnalyticFacts {
    plane: ReturnType<typeof axisAlignedPlane>;
    quad: AxisAlignedQuadInfo | null;
    constantNormal: number[] | null;
    box: boolean;
}

function analyticFacts(obj: PlannedPrimitiveObject, ambient: string, chartUv: boolean): AnalyticFacts {
    const facts: AnalyticFacts = { plane: null, quad: null, constantNormal: null, box: false };
    if (ambient !== 'euclidean' || obj.intersect !== 'closed-form' || obj.placement) return facts;
    facts.plane = axisAlignedPlane(obj);
    facts.quad = axisAlignedQuad(obj);
    facts.box = obj.type === 'box';
    if (chartUv && primitive(obj.type).uvChart) return facts;
    if (obj.type === 'plane' || obj.type === 'halfspace' || obj.type === 'disk') {
        facts.constantNormal = obj.parameters.normal as number[];
    } else if (facts.quad) {
        facts.constantNormal = facts.quad.normal;
    }
    return facts;
}

function analyticObjectArm(
    obj: PlannedPrimitiveObject,
    ids: Map<number, string>,
    chartUv: boolean,
    bound: string | null,
    facts: AnalyticFacts,
    useDeferred: boolean,
    useInvDir: boolean,
    trackBestN: boolean,
): string[] {
    const d = primitive(obj.type);
    const sn = structName(d);
    const lines: string[] = [];
    if (obj.placement !== undefined) {
        const { q, ts } = placementRefs(obj.placement);
        lines.push(`    {`);
        lines.push(`        Ray lray = make_ray(placement_rigid(${q}, ${ts}, ray.origin), placement_dir(${q}, ray.direction), ray.wl);`);
        lines.push(`        float s = placement_scale(${ts});`);
        if (bound !== null) {
            lines.push(`        if (${analyticTest(obj, 'lray', ids, 's')} && t < ${bound}) return true;`);
            lines.push(`    }`);
            return lines;
        }
        lines.push(`        ${sn} shape = ${emitCtor(d, obj.parameters, 's')};`);
        lines.push(`        if (${d.type}_intersect(lray, shape, t) && t < hit.t) {`);
        if (useDeferred) lines.push(`            best_idx = -1;`);
        lines.push(...primitiveHitFill('            ', {
            nWorld: `placement_normal(${q}, ${d.type}_normal(lray.origin + t * lray.direction, shape))`,
            region: obj.index,
            coordinates: coordinateFill(d, 'lray.origin + t * lray.direction', 'shape', chartUv),
            eps: 'spawn_eps_fp(hit.p, hit.ng)',
        }));
        lines.push(`        }`);
        lines.push(`    }`);
        return lines;
    }

    const { plane: ap, quad: aq } = facts;
    if (bound !== null) {
        if (ap !== null) {
            lines.push(`    if (abs(ray.direction.${ap.axis}) >= 1e-8) { t = ${axisPlaneTExpr(ap, useInvDir)}; if (t > 0.0 && t < ${bound}) return true; }`);
        } else if (aq !== null) {
            lines.push(`    if (abs(ray.direction.${aq.axis}) >= 1e-8) {`);
            lines.push(`        t = ${axisQuadTExpr(aq, useInvDir)};`);
            lines.push(`        if (t > 0.0 && t < ${bound}) {`);
            lines.push(`            float qu = ray.origin.${aq.uAxis} + ray.direction.${aq.uAxis} * t;`);
            lines.push(`            float qv = ray.origin.${aq.vAxis} + ray.direction.${aq.vAxis} * t;`);
            lines.push(`            if (qu >= ${formatFloat(aq.uMin)} && qu <= ${formatFloat(aq.uMax)} && qv >= ${formatFloat(aq.vMin)} && qv <= ${formatFloat(aq.vMax)}) return true;`);
            lines.push(`        }`);
            lines.push(`    }`);
        } else if (facts.box) {
            lines.push(`    if (box_intersect_inv(ray, inv_dir, ${constantShapeExpr(obj, ids)}, t) && t < ${bound}) return true;`);
        } else {
            lines.push(`    if (${analyticTest(obj, 'ray', ids)} && t < ${bound}) return true;`);
        }
        return lines;
    }

    if (useDeferred) {
        const cn = trackBestN ? facts.constantNormal : null;
        const setBestN = cn !== null ? ` best_n = ${formatVec3(cn)};` : '';
        if (ap !== null) {
            lines.push(`    if (abs(ray.direction.${ap.axis}) >= 1e-8) { t = ${axisPlaneTExpr(ap, useInvDir)}; if (t > 0.0 && t < hit.t) { hit.t = t; best_idx = ${obj.index};${setBestN} } }`);
        } else if (aq !== null) {
            lines.push(`    if (abs(ray.direction.${aq.axis}) >= 1e-8) {`);
            lines.push(`        t = ${axisQuadTExpr(aq, useInvDir)};`);
            lines.push(`        if (t > 0.0 && t < hit.t) {`);
            lines.push(`            float qu = ray.origin.${aq.uAxis} + ray.direction.${aq.uAxis} * t;`);
            lines.push(`            float qv = ray.origin.${aq.vAxis} + ray.direction.${aq.vAxis} * t;`);
            lines.push(`            if (qu >= ${formatFloat(aq.uMin)} && qu <= ${formatFloat(aq.uMax)} && qv >= ${formatFloat(aq.vMin)} && qv <= ${formatFloat(aq.vMax)}) { hit.t = t; best_idx = ${obj.index};${setBestN} }`);
            lines.push(`        }`);
            lines.push(`    }`);
        } else if (facts.box) {
            lines.push(`    if (box_intersect_inv(ray, inv_dir, ${constantShapeExpr(obj, ids)}, t) && t < hit.t) { hit.t = t; best_idx = ${obj.index}; }`);
        } else {
            lines.push(`    if (${d.type}_intersect(ray, ${constantShapeExpr(obj, ids)}, t) && t < hit.t) { hit.t = t; best_idx = ${obj.index};${setBestN} }`);
        }
        return lines;
    }

    if (ap !== null) {
        lines.push(`    if (abs(ray.direction.${ap.axis}) >= 1e-8) {`);
        lines.push(`        t = ${axisPlaneTExpr(ap, useInvDir)};`);
        lines.push(`        if (t > 0.0 && t < hit.t) {`);
        lines.push(...primitiveHitFill('            ', {
            nWorld: formatVec3(obj.parameters.normal as number[]),
            region: obj.index,
            coordinates: coordinateFill(d, 'hit.p', constantShapeExpr(obj, ids), chartUv),
            eps: 'spawn_eps_fp(hit.p, hit.ng)',
        }));
        lines.push(`        }`);
        lines.push(`    }`);
        return lines;
    }
    if (aq !== null && !(d.uvChart && chartUv)) {
        lines.push(`    if (abs(ray.direction.${aq.axis}) >= 1e-8) {`);
        lines.push(`        t = ${axisQuadTExpr(aq, useInvDir)};`);
        lines.push(`        if (t > 0.0 && t < hit.t) {`);
        lines.push(`            float qu = ray.origin.${aq.uAxis} + ray.direction.${aq.uAxis} * t;`);
        lines.push(`            float qv = ray.origin.${aq.vAxis} + ray.direction.${aq.vAxis} * t;`);
        lines.push(`            if (qu >= ${formatFloat(aq.uMin)} && qu <= ${formatFloat(aq.uMax)} && qv >= ${formatFloat(aq.vMin)} && qv <= ${formatFloat(aq.vMax)}) {`);
        lines.push(...primitiveHitFill('                ', {
            nWorld: formatVec3(aq.normal),
            region: obj.index,
            coordinates: coordinateFill(d, 'hit.p', constantShapeExpr(obj, ids), chartUv),
            eps: 'spawn_eps_fp(hit.p, hit.ng)',
        }));
        lines.push(`            }`);
        lines.push(`        }`);
        lines.push(`    }`);
        return lines;
    }
    const constName = hoistedShapeName(obj, ids);
    const shapeRef = constName ?? 'shape';
    lines.push(`    {`);
    if (constName === null) {
        lines.push(`        ${sn} shape = ${emitCtor(d, obj.parameters)};`);
    }
    const testCall = facts.box
        ? `box_intersect_inv(ray, inv_dir, ${shapeRef}, t)`
        : `${d.type}_intersect(ray, ${shapeRef}, t)`;
    lines.push(`        if (${testCall} && t < hit.t) {`);
    lines.push(...primitiveHitFill('            ', {
        nWorld: `${d.type}_normal(hit.p, ${shapeRef})`,
        region: obj.index,
        coordinates: coordinateFill(d, 'hit.p', shapeRef, chartUv),
        eps: 'spawn_eps_fp(hit.p, hit.ng)',
    }));
    lines.push(`        }`);
    lines.push(`    }`);
    return lines;
}

function deferredShadeLines(
    obj: PlannedPrimitiveObject,
    ids: Map<number, string>,
    chartUv: boolean,
    indent: string,
    facts: AnalyticFacts,
): string[] {
    const d = primitive(obj.type);
    const lines: string[] = [];
    const needUvCall = Boolean(d.uvChart && chartUv);
    if (facts.constantNormal) {
        lines.push(`${indent}hit.frame = ambient_frame(hit.p, ${formatVec3(facts.constantNormal)});`);
        lines.push(`${indent}hit.ng = hit.frame.n;`);
        return lines;
    }
    const constName = hoistedShapeName(obj, ids);
    if (constName !== null) {
        lines.push(`${indent}hit.frame = ambient_frame(hit.p, ${d.type}_normal(hit.p, ${constName}));`);
        lines.push(`${indent}hit.ng = hit.frame.n;`);
        if (needUvCall) lines.push(`${indent}hit.uv = ${d.type}_uv(hit.p, ${constName});`);
    } else if (needUvCall) {
        lines.push(`${indent}${structName(d)} shape = ${emitCtor(d, obj.parameters)};`);
        lines.push(`${indent}hit.frame = ambient_frame(hit.p, ${d.type}_normal(hit.p, shape));`);
        lines.push(`${indent}hit.ng = hit.frame.n;`);
        lines.push(`${indent}hit.uv = ${d.type}_uv(hit.p, shape);`);
    } else {
        lines.push(`${indent}hit.frame = ambient_frame(hit.p, ${d.type}_normal(hit.p, ${emitCtor(d, obj.parameters)}));`);
        lines.push(`${indent}hit.ng = hit.frame.n;`);
    }
    return lines;
}

function shadowBlockerRank(obj: PlannedPrimitiveObject, emitterRegions: Set<number>): number {
    if (emitterRegions.has(obj.index)) return 3;
    if (obj.type === 'plane' || obj.type === 'halfspace') return 2;
    if (primitive(obj.type).thin) return 1;
    return 0;
}

export function generatePrimitiveDispatch(
    objects: PlannedPrimitiveObject[],
    anyQuery: boolean,
    ids: Map<number, string>,
    readsUv: (o: { materialId: number }) => boolean,
    emitterRegions: Set<number>,
    ambient: string,
): string {
    const deferredObjs = objects.filter((o) => o.intersect === 'closed-form' && !o.placement && !o.intrinsicPose);
    const hasDeferred = deferredObjs.length >= 4;
    const facts = new Map(objects.map(o => [o, analyticFacts(o, ambient, readsUv(o))]));
    const info = (o: PlannedPrimitiveObject) => facts.get(o)!;
    const complexDeferred = deferredObjs.filter(o => !info(o).constantNormal);
    const trackBestN = hasDeferred && deferredObjs.length - complexDeferred.length >= 2;
    const needsInvDir = deferredObjs.some(o => info(o).box || info(o).quad)
        || deferredObjs.filter(o => info(o).plane).length >= 2;

    const emitGroupedArms = (list: PlannedPrimitiveObject[], bound: string | null, deferred: boolean): string[] => {
        const out: string[] = [];
        const emitted = new Set<number>();
        for (const obj of list) {
            if (emitted.has(obj.index)) continue;
            const ap = info(obj).plane;
            if (ap !== null && (bound !== null || deferred)) {
                const sameAxis = list.filter((o) => !emitted.has(o.index) && info(o).plane?.axis === ap.axis);
                if (sameAxis.length >= 2) {
                    out.push(`    if (abs(ray.direction.${ap.axis}) >= 1e-8) {`);
                    for (const pObj of sameAxis) {
                        emitted.add(pObj.index);
                        const pInfo = info(pObj).plane!;
                        out.push(`        t = ${axisPlaneTExpr(pInfo, needsInvDir)};`);
                        if (bound !== null) {
                            out.push(`        if (t > 0.0 && t < ${bound}) return true;`);
                        } else {
                            const cn = trackBestN ? info(pObj).constantNormal : null;
                            const setBestN = cn !== null ? ` best_n = ${formatVec3(cn)};` : '';
                            out.push(`        if (t > 0.0 && t < hit.t) { hit.t = t; best_idx = ${pObj.index};${setBestN} }`);
                        }
                    }
                    out.push(`    }`);
                    continue;
                }
            }
            emitted.add(obj.index);
            out.push(...(obj.intersect === 'march' || obj.intrinsicPose
                ? marchedOrIntrinsicArm(obj, ids, readsUv(obj), bound, deferred, ambient)
                : analyticObjectArm(obj, ids, readsUv(obj), bound, info(obj), deferred, needsInvDir, trackBestN)));
        }
        return out;
    };

    const lines: string[] = ['// Generated primitive dispatch (closed forms + bounded marches, deferred hit shading)'];
    lines.push('bool primitive_intersect(Ray ray, inout Hit hit) {');
    lines.push('    bool found = false;');
    lines.push('    float t;');
    if (needsInvDir) lines.push('    vec3 inv_dir = 1.0 / ray.direction;');
    if (hasDeferred) lines.push('    int best_idx = -1;');
    if (trackBestN) lines.push('    vec3 best_n = vec3(0.0);');
    lines.push(...emitGroupedArms(objects, null, hasDeferred));
    if (hasDeferred) {
        lines.push('    if (best_idx >= 0) {');
        lines.push('        found = true;');
        lines.push('        hit.p = ambient_geodesic(ray.origin, ray.direction, hit.t);');
        lines.push('        hit.region_owner = best_idx;');
        lines.push('        hit.element = 0;');
        lines.push('        hit.localP = ambient_log(hit.p);');
        lines.push('        hit.uv = vec2(hit.p.x * UV_PLANAR_SCALE, hit.p.z * UV_PLANAR_SCALE);');
        if (trackBestN) {
            if (complexDeferred.length === 0) {
                lines.push('        hit.frame = ambient_frame(hit.p, best_n);');
                lines.push('        hit.ng = hit.frame.n;');
            } else {
                complexDeferred.forEach((obj, i) => {
                    const kw = i === 0 ? 'if' : 'else if';
                    lines.push(`        ${kw} (best_idx == ${obj.index}) {`);
                    lines.push(...deferredShadeLines(obj, ids, readsUv(obj), '            ', info(obj)));
                    lines.push('        }');
                });
                lines.push('        else {');
                lines.push('            hit.frame = ambient_frame(hit.p, best_n);');
                lines.push('            hit.ng = hit.frame.n;');
                lines.push('        }');
            }
        } else if (deferredObjs.length === 1) {
            lines.push(...deferredShadeLines(deferredObjs[0], ids, readsUv(deferredObjs[0]), '        ', info(deferredObjs[0])));
        } else {
            deferredObjs.forEach((obj, i) => {
                const kw = i === 0 ? 'if' : (i === deferredObjs.length - 1 ? 'else' : 'else if');
                const head = kw === 'else' ? '        else {' : `        ${kw} (best_idx == ${obj.index}) {`;
                lines.push(head);
                lines.push(...deferredShadeLines(obj, ids, readsUv(obj), '            ', info(obj)));
                lines.push('        }');
            });
        }
        lines.push('        hit.eps = spawn_eps_fp(hit.p, hit.ng);');
        lines.push('    }');
    }
    lines.push('    return found;');
    lines.push('}');

    if (anyQuery) {
        const ordered = objects
            .map((obj, idx) => ({ obj, idx, rank: shadowBlockerRank(obj, emitterRegions) }))
            .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
            .map((e) => e.obj);
        lines.push('');
        lines.push('bool primitive_intersect_any(Ray ray, float maxDist) {');
        lines.push('    float t;');
        if (needsInvDir) lines.push('    vec3 inv_dir = 1.0 / ray.direction;');
        lines.push(...emitGroupedArms(ordered, 'maxDist', false));
        lines.push('    return false;');
        lines.push('}');
    }

    return lines.join('\n');
}

function analyticTest(obj: PlannedPrimitiveObject, rayVar: string, ids: Map<number, string>, scaleExpr?: string): string {
    const constName = hoistedShapeName(obj, ids);
    if (constName !== null) {
        return `${obj.type}_intersect(${rayVar}, ${constName}, t)`;
    }
    return emitAnalyticTest(primitive(obj.type), obj.parameters, rayVar, scaleExpr);
}

export function analyticSignedDistance(obj: PlannedPrimitiveObject, ids: Map<number, string>): string {
    const d = primitive(obj.type);
    if (d.thin) return '1.0e20';
    const constName = hoistedShapeName(obj, ids);
    if (constName !== null) {
        return `${obj.type}_sdf(p, ${constName})`;
    }
    return emitSignedDistance(d, obj.parameters, { point: 'p' });
}
