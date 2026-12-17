// compiler/generate/features/lighting/lightTree.ts
// Light-tree selection (fable-light-bvh): table-resident light row loaders, the adjacent
// stochastic/trail-replay tree walks, and the BVH lighting_sample / lighting_pdf dispatchers.

import { emitSpectrum, glslValue } from '../../color.js';
import type { PlannedLight, AttributeValue } from '../../../plan/types.js';
import type { Vec3, BlackbodyValue } from '../../../types.js';
import type { RadiometricRole } from '../../../../components/descriptors.js';
import { kindById } from '../../../../components/color/spectra/index.js';
import { LIGHT_KINDS } from '../../../../components/lights/index.js';
import type { LightTableLayout } from '../../../../components/lights/table.js';

export type LightTreeSlotBaked = {
    treeBase: number; tableBase: number; trailsBase: number;
    strideTexels: number; count: number; registryCount: number;
    instanceLights: Array<{ ordinal: number; base: number; count: number }>;
};

/** One batch's instance-light arm (fable-light-bvh §7/§7.1): the global-index window
 *  [base, base+count), the batch's region, its placement-record base (the record IS
 *  the sphere-light row: center.xyz, radius), and Le — a baked constant, or the
 *  minted per-instance emission attribute ref (base/slot/count into records). */
export interface BatchLightArm {
    base: number;
    count: number;
    region: number;
    placementsBase: number;
    le: Vec3 | BlackbodyValue | AttributeValue;
    leRole: RadiometricRole;
}

/** The batch instance's SphereLight ctor from its placement record (params tier);
 *  attribute Le fetches the SAME records texel the hit-side fill reads (one truth). */
function batchSphereExpr(a: BatchLightArm, indexExpr: string, wl: string, color: 'rgb' | 'spectral'): { fetch: string; ctor: string } {
    const leExpr = emitSpectrum(a.le, a.leRole, { wl, color, instance: `(${indexExpr})` });
    return {
        fetch: `vec4 rec = texelFetch(u_data_records, data_texel1d(uint(${a.placementsBase} + (${indexExpr}))), 0);`,
        ctor: `SphereLight(rec.xyz, rec.w, ${leExpr})`,
    };
}

function lightStructName(kind: string): string {
    return kind[0].toUpperCase() + kind.slice(1) + 'Light';
}

/** t<idx>.<comp> for payload float f (floats are packed 4/texel after the header). */
function texelFloatExpr(f: number): string {
    return `t${f >> 2}.${'xyzw'[f & 3]}`;
}

/** A row field's expression: swizzle when the vec3 sits inside one texel, gather when
 *  it spans a boundary (the layout packs floats positionally — fable-light-bvh §4). */
function fieldExpr(f: number, vec3: boolean): string {
    if (!vec3) return texelFloatExpr(f);
    const o = f & 3;
    if (o === 0) return `t${f >> 2}.xyz`;
    if (o === 1) return `t${f >> 2}.yzw`;
    return `vec3(${texelFloatExpr(f)}, ${texelFloatExpr(f + 1)}, ${texelFloatExpr(f + 2)})`;
}

/** One loader per present kind: `<Kind>Light <kind>_light_row(int li, Wavelengths wl)` — positional
 *  float reads in ctor order (rows then derived), mirroring packLightTable exactly
 *  (the ONE layout truth on both sides). When `emitGeomOnly` is true, non-delta kinds also
 *  get `<kind>_light_geom_row(int li)` for `lighting_pdf`, skipping radiometric texels,
 *  header reads, and spectral/blackbody emission evaluation. */
export function generateLightRowLoaders(
    layout: LightTableLayout,
    slot: LightTreeSlotBaked,
    spectrumKinds: string[],
    color: 'rgb' | 'spectral',
    emitGeomOnly = false,
): string {
    const lines: string[] = ['// Generated light-table row loaders (fable-light-bvh §4) — mirror packLightTable'];
    // Spectrum kinds this program evaluates that pack their own numbers into the row header.
    const packedKinds = spectrumKinds.map(kindById).filter((k) => k.packed !== undefined);
    for (const kind of layout.kinds) {
        const d = LIGHT_KINDS[kind];
        const rows = [...d.params.map((r) => ({ vec3: r.shape === 'vec3', role: r.role })), ...(d.derivedFields ?? []).map((r) => ({ vec3: r.shape === 'vec3', role: undefined }))];
        const floats = rows.reduce((acc, r) => acc + (r.vec3 ? 3 : 1), 0);
        const texels = Math.ceil(floats / 4);
        lines.push(`${lightStructName(kind)} ${kind}_light_row(int li, Wavelengths wl) {`);
        lines.push(`    int rb = ${slot.tableBase} + li * ${slot.strideTexels} + 1;`);
        for (let t = 0; t < texels; t++) {
            lines.push(`    vec4 t${t} = texelFetch(u_data_records, data_texel1d(uint(rb + ${t})), 0);`);
        }
        if (packedKinds.length > 0) lines.push('    vec4 emissionHeader = texelFetch(u_data_records, data_texel1d(uint(rb - 1)), 0);');
        let f = 0;
        const args = rows.map(r => {
            const e = fieldExpr(f, r.vec3);
            f += r.vec3 ? 3 : 1;
            if (r.role === undefined) return e;
            const rgb = emitSpectrum(glslValue(e), r.role, { wl: 'wl', color });
            if (r.role !== 'emission') return rgb;
            // A kind kept whole in the row header is read from it; otherwise the RGB payload.
            return packedKinds.reduceRight((inner, k) =>
                `(int(emissionHeader.y) == ${k.packed!.code} ? ${k.packed!.read('emissionHeader', 'wl')} : ${inner})`, rgb);
        });
        lines.push(`    return ${lightStructName(kind)}(${args.join(', ')});`);
        lines.push('}');
        if (emitGeomOnly && !d.delta) {
            const neededTexels = new Set<number>();
            let gf = 0;
            const geomArgs = rows.map((r) => {
                const len = r.vec3 ? 3 : 1;
                const e = fieldExpr(gf, r.vec3);
                if (r.role === undefined) {
                    for (let k = 0; k < len; k++) neededTexels.add((gf + k) >> 2);
                }
                gf += len;
                return r.role !== undefined ? 'SPECTRUM_ZERO' : e;
            });
            lines.push(`${lightStructName(kind)} ${kind}_light_geom_row(int li) {`);
            lines.push(`    int rb = ${slot.tableBase} + li * ${slot.strideTexels} + 1;`);
            for (const t of [...neededTexels].sort((a, b) => a - b)) {
                lines.push(`    vec4 t${t} = texelFetch(u_data_records, data_texel1d(uint(rb + ${t})), 0);`);
            }
            lines.push(`    return ${lightStructName(kind)}(${geomArgs.join(', ')});`);
            lines.push('}');
        }
    }
    return lines.join('\n');
}

/** The walk pair (fable-light-bvh §3.3) — BORN ADJACENT: same node fetches, same
 *  importance call, same `p_l` / `1.0 - p_l` expressions (never IR/sum — not bit-equal
 *  to 1 − IL/sum), so the pmf the MIS weight reads IS the pmf the sampler drew from.
 *  Fresh RNG per level (§3.4: pcg4d is counter-based — no stratification to preserve,
 *  and the papers' ξ-rescale exhausts fp32 by ~24 levels). The 48-iteration bound is
 *  the builder's enforced trail cap. */
export function generateLightTreeWalks(slot: LightTreeSlotBaked): string {
    const TB = slot.treeBase;
    // The four child fetches + both importances, shared VERBATIM by the two walks.
    const step = [
        '        int L = ni + 1;',
        '        int R = int(n1.w);',
        `        vec4 l0 = texelFetch(u_data_nodes, data_texel1d(uint(${TB} + 2 * L)), 0);`,
        `        vec4 l1 = texelFetch(u_data_nodes, data_texel1d(uint(${TB} + 2 * L + 1)), 0);`,
        `        vec4 r0 = texelFetch(u_data_nodes, data_texel1d(uint(${TB} + 2 * R)), 0);`,
        `        vec4 r1 = texelFetch(u_data_nodes, data_texel1d(uint(${TB} + 2 * R + 1)), 0);`,
        '        float iw_l = light_tree_importance(l0.xyz, l1.xyz, l0.w, q);',
        '        float iw_r = light_tree_importance(r0.xyz, r1.xyz, r0.w, q);',
        '        float isum = iw_l + iw_r;',
    ];
    return [
        '// Generated light-tree walk pair (fable-light-bvh §3.3) — adjacent by construction.',
        'float random();   // ambient RNG (sampler family) — forward-declared, order-independent',
        '',
        '// Stochastic descent: importance-weighted child choice, product pmf out.',
        'int light_tree_pick(LightQuery q, float xi, out float pmf) {',
        '    pmf = 1.0;',
        '    int ni = 0;',
        `    vec4 n1 = texelFetch(u_data_nodes, data_texel1d(uint(${TB} + 1)), 0);`,
        '    for (int lvl = 0; lvl < 48; lvl++) {',
        '        if (n1.w < 0.0) break;',
        ...step,
        '        if (isum <= 0.0) { pmf = 0.0; return -1; }',
        '        float p_l = iw_l / isum;',
        '        if (xi < p_l) { pmf *= p_l; ni = L; n1 = l1; }',
        '        else { pmf *= (1.0 - p_l); ni = R; n1 = r1; }',
        '        xi = random();',
        '    }',
        '    return int(-n1.w - 1.0);',
        '}',
        '',
        '// MIS pmf: replay the light\'s stored bit trail (two u24 halves, LSB-first),',
        '// with the STORED query — the exact context the sampler drew from.',
        'float light_tree_pmf(LightQuery q, int light_index) {',
        `    vec4 trail = texelFetch(u_data_records, data_texel1d(uint(${slot.trailsBase} + light_index)), 0);`,
        '    uint tw = uint(trail.x);',
        '    float pmf = 1.0;',
        '    int ni = 0;',
        `    vec4 n1 = texelFetch(u_data_nodes, data_texel1d(uint(${TB} + 1)), 0);`,
        '    for (int lvl = 0; lvl < 48; lvl++) {',
        '        if (n1.w < 0.0) break;',
        '        if (lvl == 24) tw = uint(trail.y);',
        ...step,
        '        if (isum <= 0.0) return 0.0;',
        '        float p_l = iw_l / isum;',
        '        if ((tw & 1u) == 0u) { pmf *= p_l; ni = L; n1 = l1; }',
        '        else { pmf *= (1.0 - p_l); ni = R; n1 = r1; }',
        '        tw >>= 1u;',
        '    }',
        '    return pmf;',
        '}',
    ].join('\n');
}

/** The kind-dispatch header read, shared by the sampler and the pdf query. */
function lightKindHeaderExpr(slot: LightTreeSlotBaked): string {
    return `int(texelFetch(u_data_records, data_texel1d(uint(${slot.tableBase} + light_id * ${slot.strideTexels})), 0).x)`;
}

export function generateLightSamplingBvh(
    layout: LightTableLayout,
    slot: LightTreeSlotBaked,
    selectionLive: boolean,
    batchArms: BatchLightArm[],
    meshLights: PlannedLight[],
    color: 'rgb' | 'spectral',
): string {
    const finiteName = selectionLive ? 'lighting_sample_finite' : 'lighting_sample';
    const R = slot.registryCount;
    const lines: string[] = ['// Generated light selection dispatcher (fable-light-bvh §3/§7): tree descent over'];
    lines.push('// the GLOBAL index space — [0, R) table-resident registry lights, then per-batch');
    lines.push('// instance windows whose placement records ARE the sphere-light rows.');
    lines.push(`LightSample ${finiteName}(LightQuery q, vec2 xi, Wavelengths wl) {`);
    lines.push('    LightSample ls;');
    lines.push('    float select_pdf;');
    lines.push('    int light_id = light_tree_pick(q, xi.x, select_pdf);');
    lines.push('    if (light_id < 0) { ls.pdf = 0.0; return ls; }   // dead descent: unbiased zero-contribution event');
    lines.push('    vec2 light_xi = vec2(random(), xi.y);');
    let opened = false;
    if (R > 0) {
        lines.push(`    if (light_id < ${R}) {`);
        lines.push(`        int kind = ${lightKindHeaderExpr(slot)};`);
        layout.kinds.forEach((kind, code) => {
            const kw = code === 0 ? 'if' : 'else if';
            if (kind === 'mesh') {
                // DATA-DRIVEN kind (fable-mesh-lights): the row carries (radiance, area);
                // the CDF walk's rail bases are per-LIGHT baked constants — an id chain
                // inside the kind arm (mesh lights are few; the CDF-regime shape).
                lines.push(`        ${kw} (kind == ${code}) {`);
                lines.push('            MeshLight mrow = mesh_light_row(light_id, wl);');
                meshLights.forEach((l, i) => {
                    const m = l.mesh!;
                    const mkw = i === 0 ? 'if' : 'else if';
                    lines.push(`            ${mkw} (light_id == ${l.id}) ls = mesh_light_sample(mrow, u_data_indices, u_data_vertices, u_data_records, ${m.tbase}, ${m.wposBase}, ${m.cdfBase}, ${m.triCount}, q.p, light_xi);`);
                });
                lines.push('            else { ls.pdf = 0.0; return ls; }   // defensive, never packed');
                lines.push('        }');
                return;
            }
            lines.push(`        ${kw} (kind == ${code}) ls = ${kind}_light_sample(${kind}_light_row(light_id, wl), q.p, light_xi);`);
        });
        lines.push('        else { ls.pdf = 0.0; return ls; }   // unknown header — defensive, never packed');
        lines.push('    }');
        opened = true;
    }
    for (const a of batchArms) {
        const kw = opened ? 'else if' : 'if';
        lines.push(`    ${kw} (light_id < ${a.base + a.count}) {   // batch (region ${a.region}) instances`);
        const e = batchSphereExpr(a, `light_id - ${a.base}`, 'wl', color);
        lines.push(`        ${e.fetch}`);
        lines.push(`        ls = sphere_light_sample(${e.ctor}, q.p, light_xi);`);
        lines.push('    }');
        opened = true;
    }
    lines.push('    else { ls.pdf = 0.0; return ls; }   // out of range — defensive, never picked');
    lines.push('    ls.light_id = light_id;');
    lines.push('    ls.pdf *= select_pdf;   // total = per-light × selection (§6.1)');
    lines.push('    return ls;');
    lines.push('}');
    if (selectionLive) {
        lines.push('');
        lines.push('// Two-stage selection (env-as-light D3): identical to the CDF regime — the tree');
        lines.push('// replaces only the finite stage; u_envSelectProb is the pInfinite stage.');
        lines.push('LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl) {');
        lines.push('    if (xi.x < u_envSelectProb) {');
        lines.push('        vec2 env_xi = vec2(clamp(xi.x / u_envSelectProb, 0.0, 0.9999999), xi.y);');
        lines.push('        LightSample ls = environment_sample(q.p, env_xi, wl);');
        lines.push('        ls.pdf *= u_envSelectProb;');
        lines.push('        return ls;');
        lines.push('    }');
        lines.push('    float finite_x = clamp((xi.x - u_envSelectProb) / (1.0 - u_envSelectProb), 0.0, 0.9999999);');
        lines.push('    LightSample ls = lighting_sample_finite(q, vec2(finite_x, xi.y), wl);');
        lines.push('    ls.pdf *= (1.0 - u_envSelectProb);');
        lines.push('    return ls;');
        lines.push('}');
    }
    return lines.join('\n');
}

export function generateLightingPdfBvh(
    layout: LightTableLayout,
    slot: LightTreeSlotBaked,
    selectionLive: boolean,
    batchArms: BatchLightArm[],
): string {
    // Registry arms exist only for HITTABLE kinds present; delta kinds are never
    // queried, so the header check runs BEFORE the pmf walk (no wasted descent).
    // Geometry-only loaders skip radiometric texels, header reads, and spectral eval.
    // Batch arms replay the instance's trail and read only the placement record (xyz, r).
    const stage0 = selectionLive ? ' * (1.0 - u_envSelectProb)' : '';
    const R = slot.registryCount;
    const lines: string[] = ['// Generated MIS pdf query (fable-light-bvh §3.3/§7) — the trail-replayed selection pmf'];
    lines.push('float lighting_pdf(LightQuery q, Direction wi, int light_id, Hit light_hit) {');
    if (R > 0) {
        lines.push(`    if (light_id < ${R}) {`);
        lines.push(`        int kind = ${lightKindHeaderExpr(slot)};`);
        layout.kinds.forEach((kind, code) => {
            const d = LIGHT_KINDS[kind];
            if (d.delta) return;   // delta: not hittable, never queried
            if (kind === 'mesh') {
                // The mesh pdf is IDENTITY-FREE (area measure over the row's world total)
                // — no rail bases needed; the emitting normal varies per hit, so the arm
                // passes the emitter hit's geometric normal (as in the CDF regime).
                lines.push(`        if (kind == ${code}) return light_tree_pmf(q, light_id)${stage0} * mesh_light_pdf(mesh_light_geom_row(light_id), q.p, light_hit.p, light_hit.ng, wi);`);
                return;
            }
            lines.push(`        if (kind == ${code}) return light_tree_pmf(q, light_id)${stage0} * ${kind}_light_pdf(${kind}_light_geom_row(light_id), q.p, light_hit.p, wi);`);
        });
        lines.push('        return 0.0;');
        lines.push('    }');
    }
    for (const a of batchArms) {
        lines.push(`    if (light_id < ${a.base + a.count}) {   // batch (region ${a.region}) instances`);
        lines.push(`        vec4 rec = texelFetch(u_data_records, data_texel1d(uint(${a.placementsBase} + (light_id - ${a.base}))), 0);`);
        lines.push(`        return light_tree_pmf(q, light_id)${stage0} * sphere_light_pdf(SphereLight(rec.xyz, rec.w, SPECTRUM_ZERO), q.p, light_hit.p, wi);`);
        lines.push('    }');
    }
    lines.push('    return 0.0;');
    lines.push('}');
    return lines.join('\n');
}
