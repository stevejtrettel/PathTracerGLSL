// compiler/generate/features/intersection/regions.ts
// Point classification (scene_region_at) and region lookup tables (material_of, ior_of).

import { frameExpressions } from '../intrinsicFrame.js';
import type { IndexProperty } from '../../../types.js';
import type {
    RenderPlan,
    PlannedPrimitiveObject,
    PlannedMesh,
    PlannedInstanceBatch,
    PlannedMaterial,
    PlannedSceneTable,
} from '../../../plan/types.js';
import { isChartPlacement } from '../../../plan/types.js';
import { bakedRegionLookup, regionMaterials } from '../../../plan/regionMaterials.js';
import { materialClaimsVolume, type ContainmentRegime } from '../../../plan/containment.js';
import { formatVec3 } from '../../../../components/glsl-format.js';
import { emitIndex } from '../../color.js';
import { modelTransmission, modelIndexRow } from '../../../../components/materials/index.js';
import { primitive, structName, emitSignedDistance } from '../../../../components/geometry/index.js';
import { ANALYTIC_RECORD_TEXELS, LEAF_ANALYTIC, LEAF_SDF } from '../../../../components/intersection/index.js';
import { bvhPointWalkLines } from '../../../../components/accel/bvh/bvh.js';
import { frameArgs, placementRefs, emitMeshPointQuery } from './placement.js';
import { analyticSignedDistance } from './primitives.js';
import { instanceContainmentItem } from './instancing.js';

export function generateSceneRegionAt(
    objects: PlannedPrimitiveObject[],
    meshes: PlannedMesh[],
    batches: PlannedInstanceBatch[],
    materials: PlannedMaterial[],
    instanceAccel: string,
    ids: Map<number, string>,
    containment: ContainmentRegime,
    volumeRegions: Set<number>,
    pointType: string,
    table?: PlannedSceneTable,
): string {
    if (containment === 'none') {
        return [
            '// Generated point classification — no bounded volume regions (uniform ambient)',
            `int scene_region_at(${pointType} p) {`,
            '    return -1;',
            '}',
        ].join('\n');
    }

    const lines: string[] = ['// Generated point classification (§2.7 innermost-wins, volume regions only)'];
    lines.push(`int scene_region_at(${pointType} p) {`);
    lines.push('    int region = -1;');
    lines.push('    float best = -1.0e20;   // best = least-negative inside distance so far');
    lines.push('    float d;');
    for (const obj of objects) {
        if (!volumeRegions.has(obj.index)) continue;
        if (table !== undefined && obj.tabled === true) continue;
        if (obj.intersect === 'march') {
            lines.push(`    d = sdf_${ids.get(obj.index)!}(p);`);
            lines.push(`    if (d < 0.0 && d > best) { best = d; region = ${obj.index}; }`);
            continue;
        }
        if (obj.intrinsicPose) {
            const point = `intrinsic_local(p, ${frameArgs(obj.intrinsicPose)})`;
            lines.push(`    d = ${emitSignedDistance(primitive(obj.type), obj.parameters, { point, scale: frameExpressions(obj.intrinsicPose).scale, ambient: obj.intrinsicPose.ambient })};`);
        } else if (obj.placement !== undefined) {
            const { q, ts } = placementRefs(obj.placement);
            lines.push(`    { vec3 lp = placement_rigid(${q}, ${ts}, p); float s = placement_scale(${ts});`);
            lines.push(`      d = ${emitSignedDistance(primitive(obj.type), obj.parameters, { point: 'lp', scale: 's' })}; }`);
        } else {
            lines.push(`    d = ${analyticSignedDistance(obj, ids)};`);
        }
        lines.push(`    if (d < 0.0 && d > best) { best = d; region = ${obj.index}; }`);
    }

    const tabledVolAnalytic = table !== undefined
        ? objects.filter((o) => o.tabled === true && o.intersect === 'closed-form' && volumeRegions.has(o.index))
        : [];
    const tabledVolSdf = table !== undefined
        ? table.sdfRecords.filter((r) => volumeRegions.has(r.region))
        : [];
    if (table !== undefined && (tabledVolAnalytic.length > 0 || tabledVolSdf.length > 0)) {
        const analyticVolTypes = new Set(tabledVolAnalytic.map((o) => o.type));
        const sdfVolTypes = new Set(tabledVolSdf.map((r) => r.type));
        const solidKinds = table.kinds.filter((k) => analyticVolTypes.has(k.type));
        const sdfSolidKinds = table.sdfKinds.filter((k) => sdfVolTypes.has(k.type));
        const sdfSolidCount = table.sdfRecords.filter((r) => r.solid).length;
        const totalTabledSolids = table.solidCount + sdfSolidCount;
        const allTabledSolidsAreVolumes = tabledVolAnalytic.length + tabledVolSdf.length === totalTabledSolids;
        const volMatIds = materials.filter(materialClaimsVolume).map((m) => m.id);
        const leaf: string[] = [
            'for (int j = 0; j < cnt; j++) {',
            `    vec4 L = texelFetch(u_data_records, data_texel1d(${table.slot.leafListBase}u + uint(off + j)), 0);`,
            '    int lk = int(L.x); int lref = int(L.y);',
            '    uint rbase; bool solid = false;',
            ...(tabledVolAnalytic.length > 0
                ? [`    if (lk == ${LEAF_ANALYTIC}) { rbase = ${table.slot.analyticBase}u + uint(lref) * ${ANALYTIC_RECORD_TEXELS}u; solid = lref < ${table.solidCount}; }`]
                : []),
            ...(tabledVolSdf.length > 0
                ? [`    ${tabledVolAnalytic.length > 0 ? 'else ' : ''}if (lk == ${LEAF_SDF}) { rbase = ${table.slot.analyticBase}u + (${table.analyticCount}u + uint(lref)) * ${ANALYTIC_RECORD_TEXELS}u; solid = lref < ${sdfSolidCount}; }`]
                : []),
            '    else continue;   // non-volume / mesh / batch leaves',
            '    if (!solid) continue;',
            '    vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);',
            '    int reg = int(hdr.y);',
            ...(!allTabledSolidsAreVolumes
                ? [`    int rmat = material_of(reg); if (!(${volMatIds.map((id) => `rmat == ${id}`).join(' || ')})) continue;`]
                : []),
            '    float ds = 1.0e20;',
        ];
        for (const k of solidKinds) {
            const d = primitive(k.type);
            leaf.push(`    if (int(hdr.x) == ${k.code}) { ${structName(d)} shape = ${k.type}_from_record(u_data_records, rbase); ds = ${k.type}_sdf(p, shape); }`);
        }
        for (const k of sdfSolidKinds) {
            leaf.push(`    if (int(hdr.x) == ${k.code}) ds = sdf_leaf_field_${k.type}(p, rbase);`);
        }
        leaf.push('    if (ds < 0.0 && ds > best) { best = ds; region = reg; }');
        leaf.push('}');
        lines.push(...bvhPointWalkLines(table.slot.tlasBase, leaf));
    }

    for (const m of meshes) {
        if (!volumeRegions.has(m.index)) continue;
        if (isChartPlacement(m.placement)) throw new Error('Closed mesh containment requires Euclidean placement');
        const box = m.localBox!;
        const sl = m.slot;
        const bases = `${sl.vbase}u, ${sl.tbase}u, ${sl.nbase}u`;
        lines.push(`    { // closed mesh ${ids.get(m.index) ?? m.index}`);
        lines.push('      vec3 lp = p; float ms = 1.0;');
        lines.push(...emitMeshPointQuery(m.placement).map((l) => `      ${l}`));
        lines.push('      d = 1.0e20;');
        lines.push(`      if (all(greaterThanEqual(lp, ${formatVec3(box.min)})) && all(lessThanEqual(lp, ${formatVec3(box.max)}))`);
        lines.push(`          && mesh_inside_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${bases}, lp)) {`);
        lines.push(`          d = -ms * mesh_closest_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${bases}, lp);`);
        lines.push('      } }');
        lines.push(`    if (d < 0.0 && d > best) { best = d; region = ${m.index}; }`);
    }

    for (const b of batches) {
        if (b.hasInterior !== true) continue;
        lines.push(`    { // instanced batch ${ids.get(b.index) ?? b.index} — containment`);
        lines.push(...instanceContainmentItem(b, instanceAccel).map((l) => `    ${l}`));
        lines.push('    }');
    }
    lines.push('    return region;');
    lines.push('}');
    return lines.join('\n');
}

export function generateMaterialOf(plan: RenderPlan): string {
    const owners = regionMaterials(plan);
    const lookup = bakedRegionLookup(owners, plan.ambientMedium);
    if (lookup.kind === 'identity') return 'int material_of(int region) { return region; }';

    const lines = ['// Generated region -> material table (§2.3)', 'int material_of(int region) {'];
    if (lookup.guardExterior) {
        lines.push(`    if (region < 0 || region >= ${owners.length}) return ${plan.ambientMedium};`);
    }
    for (const obj of lookup.rows) {
        lines.push(`    if (region == ${obj.index}) return ${obj.materialId};`);
    }
    lines.push(`    return ${lookup.fallback};`);
    lines.push('}');
    return lines.join('\n');
}

export function generateMaterialOfData(base: number, ambientMedium: number): string {
    return [
        '// Generated region -> material lookup (impl-plan-region-materials): DATA form —',
        '// ids packed 4/texel in the records channel at the ledger-baked base.',
        'int material_of(int region) {',
        `    if (region < 0) return ${ambientMedium};`,
        `    vec4 ids = texelFetch(u_data_records, data_texel1d(uint(${base} + (region >> 2))), 0);`,
        '    int c = region & 3;',
        '    float id = c == 0 ? ids.x : c == 1 ? ids.y : c == 2 ? ids.z : ids.w;',
        '    return int(id + 0.5);',
        '}',
    ].join('\n');
}

export function generateIorOfData(
    objects: PlannedPrimitiveObject[],
    meshes: PlannedMesh[],
    batches: PlannedInstanceBatch[],
    materials: PlannedMaterial[],
    color: 'rgb' | 'spectral',
): string {
    const lines: string[] = ['// Generated material -> IOR (region half lives in scene data)'];
    lines.push('float ior_of_material(int mat, vec3 p, Wavelengths wl) {');
    for (const mat of materials) {
        if (mat.medium?.ior !== undefined) {
            lines.push(`    if (mat == ${mat.id}) return ${emitIndex(mat.medium.ior as IndexProperty, color)};   // '${mat.name}' — deflecting: the medium's n(p)`);
            continue;
        }
        if (!modelTransmission(mat.model)) continue;
        const row = modelIndexRow(mat.model);
        const ior = row !== undefined ? mat.values[row.source] : undefined;
        if (ior === undefined) continue;
        const expr = emitIndex(ior as IndexProperty, color);
        lines.push(`    if (mat == ${mat.id}) return ${expr};`);
    }
    lines.push('    return 1.0;');
    lines.push('}');
    lines.push('');
    lines.push('float ior_of(int region, vec3 p, Wavelengths wl) {');
    lines.push('    if (region < 0) return 1.0;');
    const byId = new Map(materials.map((m) => [m.id, m]));
    for (const o of objects) {
        const mat = byId.get(o.materialId);
        if (primitive(o.type).thin && mat !== undefined && (mat.medium?.ior !== undefined || modelTransmission(mat.model))) {
            lines.push(`    if (region == ${o.index}) return 1.0;   // thin primitive: no interior`);
        }
    }
    for (const m of meshes) {
        const mat = byId.get(m.materialId);
        if (!m.closed && mat !== undefined && (mat.medium?.ior !== undefined || modelTransmission(mat.model))) {
            lines.push(`    if (region == ${m.index}) return 1.0;   // open mesh (thin): no interior`);
        }
    }
    for (const b of batches) {
        const mat = byId.get(b.materialId);
        if (b.hasInterior !== true && mat !== undefined && (mat.medium?.ior !== undefined || modelTransmission(mat.model))) {
            lines.push(`    if (region == ${b.index}) return 1.0;   // batch without containment (thin): no interior`);
        }
    }
    lines.push('    return ior_of_material(material_of(region), p, wl);');
    lines.push('}');
    return lines.join('\n');
}

export function generateIorOf(
    objects: PlannedPrimitiveObject[],
    meshes: PlannedMesh[],
    batches: PlannedInstanceBatch[],
    materials: PlannedMaterial[],
    color: 'rgb' | 'spectral',
    pointType: string,
): string {
    const byId = new Map(materials.map((m) => [m.id, m]));
    const lines: string[] = ['// Generated region -> IOR table'];
    lines.push(`float ior_of(int region, ${pointType} p, Wavelengths wl) {`);
    const solidRegions = [
        ...objects.filter((o) => !primitive(o.type).thin),
        ...meshes.filter((m) => m.closed),
        ...batches.filter((b) => b.hasInterior === true),
    ].sort((a, b) => a.index - b.index);
    for (const obj of solidRegions) {
        const mat = byId.get(obj.materialId);
        if (!mat) continue;
        if (mat.medium?.ior !== undefined) {
            lines.push(`    if (region == ${obj.index}) return ${emitIndex(mat.medium.ior as IndexProperty, color)};   // '${mat.name}' — deflecting: the medium's n(p)`);
            continue;
        }
        if (!modelTransmission(mat.model)) continue;
        const row = modelIndexRow(mat.model);
        const ior = row !== undefined ? mat.values[row.source] : undefined;
        if (ior === undefined) continue;
        const expr = emitIndex(ior as IndexProperty, color);
        lines.push(`    if (region == ${obj.index}) return ${expr};`);
    }
    lines.push('    return 1.0;');
    lines.push('}');
    return lines.join('\n');
}
