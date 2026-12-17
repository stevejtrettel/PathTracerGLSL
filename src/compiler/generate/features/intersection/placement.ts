// compiler/generate/features/intersection/placement.ts
// Shared per-object GLSL naming, hoisted shape constants, placement conjugation helpers,
// and the unified primitive hit-fill helper.

import { frameExpressions } from '../intrinsicFrame.js';
import type {
    PlannedPrimitiveObject,
    PlannedMesh,
    PlannedInstanceBatch,
    PlannedPlacement,
    PlannedFrame,
} from '../../../plan/types.js';
import { isDrivenPlacement } from '../../../plan/types.js';
import { formatFloat, formatMat3, formatVec3, formatVec4 } from '../../../../components/glsl-format.js';
import { primitive, structName, emitCtor } from '../../../../components/geometry/index.js';
import {
    classifySimilarity,
    isIdentityRotation,
    isIdentityScale,
    isIdentityTranslation,
    quatConjugate,
    quatToMat3,
    rigidInverse,
    type Similarity,
} from '../../../../components/geometry/similarity.js';

export function objectGlslIds(
    objects: PlannedPrimitiveObject[],
    meshes: PlannedMesh[],
    batches: PlannedInstanceBatch[],
): Map<number, string> {
    const used = new Set<string>();
    const map = new Map<number, string>();
    for (const o of [...objects, ...meshes, ...batches].sort((a, b) => a.index - b.index)) {
        const base = o.name !== undefined ? sanitizeIdent(o.name) : `object_${o.index}`;
        let id = base;
        let n = 2;
        while (used.has(id)) id = `${base}_${n++}`;
        used.add(id);
        map.set(o.index, id);
    }
    return map;
}

function sanitizeIdent(name: string): string {
    // Collapse underscore runs (GLSL ES reserves `__`) and trim leading/trailing separators.
    let s = name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'object';
    if (/^[0-9]/.test(s)) s = 'o_' + s;
    return s;
}

/** A named, constant-placed object hoists its struct to `const <Type> shape_<id>`. */
export function hoistedShapeName(obj: PlannedPrimitiveObject, ids: Map<number, string>): string | null {
    if (obj.name === undefined) return null;
    const retained = obj.intersect === 'march'
        ? obj.placement !== undefined && isDrivenPlacement(obj.placement)
        : obj.placement !== undefined;
    if (retained || obj.intrinsicPose?.liveScale) return null;
    return `shape_${ids.get(obj.index)!}`;
}

export function generateNamedShapes(objects: PlannedPrimitiveObject[], ids: Map<number, string>): string | null {
    const lines: string[] = [];
    for (const obj of objects) {
        const constName = hoistedShapeName(obj, ids);
        if (constName === null) continue;
        const d = primitive(obj.type);
        lines.push(`const ${structName(d)} ${constName} = ${emitCtor(d, obj.parameters)};`);
    }
    if (lines.length === 0) return null;
    return ['// Generated named shapes (authored names, constant placement — compile-time data)', ...lines].join('\n');
}

export function frameArgs(frame: PlannedFrame): string {
    const { center, basis } = frameExpressions(frame);
    return `${center}, ${basis}`;
}

export function emitIntrinsicPlacement(frame: PlannedFrame): ReturnType<typeof emitSdfPlacement> {
    const args = frameArgs(frame);
    return {
        setup: [], local: true, scale: frameExpressions(frame).scale,
        ro: `intrinsic_local(ray.origin, ${args})`,
        rd: `intrinsic_local_direction(ray.origin, ray.direction, ${args})`,
        nWorld: n => `intrinsic_world_normal(hit.p, ${n}, ${args})`,
    };
}

/** World->local ray conjugation for a marched primitive's placement (unit direction, t preserved). */
export function emitSdfPlacement(pl: PlannedPlacement | undefined): {
    setup: string[];
    local: boolean;
    ro: string;
    rd: string;
    scale?: string;
    nWorld: (n: string) => string;
} {
    if (pl === undefined) return { setup: [], local: false, ro: 'ray.origin', rd: 'ray.direction', nWorld: (n) => n };
    if (isDrivenPlacement(pl)) {
        return {
            setup: [`float s = placement_scale(${pl.uniformTS});`],
            local: true,
            ro: `placement_rigid(${pl.uniformQ}, ${pl.uniformTS}, ray.origin)`,
            rd: `placement_dir(${pl.uniformQ}, ray.direction)`,
            scale: 's',
            nWorld: (n) => `placement_normal(${pl.uniformQ}, ${n})`,
        };
    }
    const g = pl as Similarity;
    const kind = classifySimilarity(g);
    if (kind === 'identity') return { setup: [], local: false, ro: 'ray.origin', rd: 'ray.direction', nWorld: (n) => n };
    const t = g.translation;
    if (kind === 'translation') {
        return { setup: [], local: true, ro: `ray.origin - ${formatVec3(t)}`, rd: 'ray.direction', nWorld: (n) => n };
    }
    const Rt = quatToMat3(quatConjugate(g.rotation));
    const R = quatToMat3(g.rotation);
    const centered = isIdentityTranslation(t) ? 'ray.origin' : `(ray.origin - ${formatVec3(t)})`;
    return {
        setup: [], local: true,
        ro: `${formatMat3(Rt)} * ${centered}`,
        rd: `${formatMat3(Rt)} * ray.direction`,
        scale: kind === 'similarity' ? formatFloat(g.scale) : undefined,
        nWorld: isIdentityRotation(g.rotation) ? (n) => n : (n) => `${formatMat3(R)} * ${n}`,
    };
}

/** World->local query-point lines for one constant similarity placement. */
export function emitPlacementQuery(g: Similarity): string[] {
    const kind = classifySimilarity(g);
    if (kind === 'identity') return [];
    const t = g.translation;
    const centered = isIdentityTranslation(t) ? 'p' : `(p - ${formatVec3(t)})`;
    if (kind === 'translation') {
        return [`    p = p - ${formatVec3(t)};`];
    }
    if (kind === 'rigid') {
        return [`    p = ${formatMat3(quatToMat3(quatConjugate(g.rotation)))} * ${centered};`];
    }
    if (isIdentityRotation(g.rotation)) {
        return [`    p = ${centered} / ${formatFloat(g.scale)};`];
    }
    const m = quatToMat3(quatConjugate(g.rotation)).map((v) => v / g.scale);
    return [`    p = ${formatMat3(m)} * ${centered};`];
}

/** World->local ray conjugation for one mesh placement (t preserved). */
export function emitMeshPlacement(pl: PlannedPlacement): {
    setup: string[];
    ro: string;
    rd: string;
    nWorld: (n: string) => string;
} {
    if (isDrivenPlacement(pl)) {
        return {
            setup: [`float s = placement_scale(${pl.uniformTS});`],
            ro: `placement_rigid(${pl.uniformQ}, ${pl.uniformTS}, ray.origin) / s`,
            rd: `placement_dir(${pl.uniformQ}, ray.direction) / s`,
            nWorld: (n) => `placement_normal(${pl.uniformQ}, ${n})`,
        };
    }
    const g = pl as Similarity;
    const kind = classifySimilarity(g);
    if (kind === 'identity') return { setup: [], ro: 'ray.origin', rd: 'ray.direction', nWorld: (n) => n };
    const t = g.translation;
    if (kind === 'translation') {
        return { setup: [], ro: `ray.origin - ${formatVec3(t)}`, rd: 'ray.direction', nWorld: (n) => n };
    }
    const Rt = quatToMat3(quatConjugate(g.rotation));
    const M = kind === 'rigid' ? Rt : Rt.map((v) => v / g.scale);
    const centered = isIdentityTranslation(t) ? 'ray.origin' : `(ray.origin - ${formatVec3(t)})`;
    const R = quatToMat3(g.rotation);
    const nWorld = isIdentityRotation(g.rotation) ? (n: string) => n : (n: string) => `${formatMat3(R)} * ${n}`;
    return { setup: [], ro: `${formatMat3(M)} * ${centered}`, rd: `${formatMat3(M)} * ray.direction`, nWorld };
}

/** World->local point conjugation lines for a mesh containment query. */
export function emitMeshPointQuery(pl: PlannedPlacement): string[] {
    if (isDrivenPlacement(pl)) {
        return [
            `lp = placement_rigid(${pl.uniformQ}, ${pl.uniformTS}, lp);`,
            `ms = placement_scale(${pl.uniformTS});`,
            'lp /= ms;',
        ];
    }
    const g = pl as Similarity;
    const kind = classifySimilarity(g);
    if (kind === 'identity') return [];
    const t = g.translation;
    const centered = isIdentityTranslation(t) ? 'lp' : `(lp - ${formatVec3(t)})`;
    if (kind === 'translation') return [`lp = lp - ${formatVec3(t)};`];
    if (kind === 'rigid') return [`lp = ${formatMat3(quatToMat3(quatConjugate(g.rotation)))} * ${centered};`];
    if (isIdentityRotation(g.rotation)) {
        return [`lp = ${centered} / ${formatFloat(g.scale)};`, `ms = ${formatFloat(g.scale)};`];
    }
    const M = quatToMat3(quatConjugate(g.rotation)).map((v) => v / g.scale);
    return [`lp = ${formatMat3(M)} * ${centered};`, `ms = ${formatFloat(g.scale)};`];
}

export function coordinateFill(
    d: ReturnType<typeof primitive>,
    chartPoint: string,
    shapeRef: string,
    chartUv: boolean,
): string {
    const uv = d.uvChart && chartUv
        ? `hit.uv = ${d.type}_uv(${chartPoint}, ${shapeRef});`
        : `hit.uv = vec2(hit.p.x * UV_PLANAR_SCALE, hit.p.z * UV_PLANAR_SCALE);`;
    return `hit.localP = ambient_log(${chartPoint}); ${uv}`;
}

/** Unified primitive-object hit-fill for unrolled, instanced, and scene-table primitive hits. */
export function primitiveHitFill(indent: string, o: {
    nWorld: string;
    region: string | number;
    element?: string;
    coordinates: string;
    eps: string;
}): string[] {
    return [
        'hit.t = t; found = true;',
        'hit.p = ambient_geodesic(ray.origin, ray.direction, t);',
        `hit.frame = ambient_frame(hit.p, ${o.nWorld});`,
        'hit.ng = hit.frame.n;   // a primitive\'s normal is its true surface normal',
        `hit.eps = ${o.eps};`,
        `hit.region_owner = ${o.region};`,
        `hit.element = ${o.element ?? '0'};`,
        o.coordinates,
    ].map((l) => indent + l);
}

/** Rigid-frame ABI references for a placed analytic object (driven or constant). */
export function placementRefs(p: PlannedPlacement): { q: string; ts: string } {
    if (isDrivenPlacement(p)) return { q: p.uniformQ, ts: p.uniformTS };
    const inv = rigidInverse(p);
    return { q: formatVec4(inv.q), ts: formatVec4(inv.ts) };
}

export { isIdentityScale };
