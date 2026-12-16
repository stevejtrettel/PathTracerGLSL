import { PRIMITIVES } from '../../components/geometry/index.js';
import type { PrimitiveObject } from '../types.js';

/** Open domain of local recipe sizes. The validator checks the starting
 * size and the host uniform reader enforces the same boundary on updates. */
export interface ScaleLimit {
    below: number;
    reason: string;
}

export function meshScaleLimit(ambient: string, extent: number): ScaleLimit {
    // Half the gap from 1 to the next smaller float32 rounds back to 1.
    return ambient === 'spherical'
        ? { below: Math.PI / 2 / extent, reason: 'a mesh radius below pi/2' }
        : { below: Math.atanh(1 - 2 ** -25) / extent, reason: 'a mesh radius below the float32 Klein boundary' };
}

export function primitiveScaleLimit(ambient: string, { type, parameters: p }: Pick<PrimitiveObject, 'type' | 'parameters'>): ScaleLimit | undefined {
    if (ambient === 'hyperbolic') {
        if (type !== 'roundedBox' || !Array.isArray(p?.halfSize)) return;
        // The corner reaches infinity when its Klein norm reaches one.
        // The norm increases monotonically, so solve once on the host.
        const sizes = p.halfSize;
        if (sizes.length !== 3 || !sizes.every(x => x > 0 && Number.isFinite(x))) return;
        let lo = 0, hi = 20 / Math.max(...sizes);
        for (let i = 0; i < 56; i++) {
            const mid = (lo + hi) / 2;
            if (Math.hypot(...sizes.map(x => Math.tanh(mid * x))) < 1) lo = mid;
            else hi = mid;
        }
        return { below: hi, reason: 'finite rounded box corners (sum of tanh² of half sizes below 1)' };
    }
    if (type === 'sphere' || type === 'disk') {
        return { below: Math.PI / Number(p?.radius), reason: 'a spherical radius below pi' };
    }
    if (type === 'shell') {
        return { below: Math.PI / (Number(p?.radius) + Number(p?.halfWidth)), reason: 'an outer shell radius below pi' };
    }
    if (!PRIMITIVES[type]?.intrinsicSdfOnly) return;
    let limit: ScaleLimit | undefined;
    for (const row of PRIMITIVES[type].params) {
        if (row.kind !== 'length' || row.name === 'offset') continue;
        const size = Math.max(...[p?.[row.name]].flat());
        const below = Math.PI / 2 / size;
        if (below < (limit?.below ?? Infinity)) limit = { below, reason: `${row.name} below pi/2` };
    }
    return limit;
}
