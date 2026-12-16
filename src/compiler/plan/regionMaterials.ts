import type { PlacedScene } from './types.js';

interface RegionMaterial {
    index: number;
    materialId: number;
}

/** The same owner set drives packed ids, baked lookup and surface emission.
 * A whole instance batch owns one region. Synthesized lights already have ids. */
export function regionMaterials(plan: PlacedScene): RegionMaterial[] {
    return [...plan.objects, ...plan.meshes, ...plan.instanceBatches].sort((a, b) => a.index - b.index);
}

type BakedLookup =
    | { kind: 'identity' }
    | { kind: 'lookup'; rows: RegionMaterial[]; fallback: number; guardExterior: boolean };

/** Simplify a finite map on the planned owners plus the exterior sentinel (-1).
 * The owner list is in region order. Sparse lists retain the ambient fallback. */
export function bakedRegionLookup(owners: RegionMaterial[], ambient: number): BakedLookup {
    const dense = owners.every((row, i) => row.index === i);
    if (dense && owners.length > 0 && ambient === -1 && owners.every(row => row.materialId === row.index)) {
        return { kind: 'identity' };
    }

    let fallback = ambient;
    if (dense) {
        const counts = new Map<number, number>();
        for (const { materialId } of owners) counts.set(materialId, (counts.get(materialId) ?? 0) + 1);
        // A shared default removes its rows and costs two bounds comparisons.
        // Keep the ambient default on a tie. Other ties follow owner order.
        let saved = counts.get(ambient) ?? 0;
        for (const [id, count] of counts) {
            if (count - 2 > saved) {
                fallback = id;
                saved = count - 2;
            }
        }
    }
    const rows = owners.filter(row => row.materialId !== fallback);
    return { kind: 'lookup', rows, fallback, guardExterior: fallback !== ambient };
}
