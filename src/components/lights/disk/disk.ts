// Disk area-light descriptor. ONE-SIDED: it emits from the +normal side. The normal is
// normalized with geometry's unitVec3, which the disk primitive's canonicalize also applies, so
// the light and the geometry carry identical normals and agree on the emitting side. The
// authored `position` becomes the row `center`; `normal` is optional and defaults to up.

import type { LightKindDescriptor } from '../../descriptors.js';
import { unitVec3 } from '../../geometry/index.js';
import { radiantScalar } from '../power.js';
import lightDiskGLSL from './disk.glsl?raw';

export const diskLightDescriptor: LightKindDescriptor = {
    kind: 'disk',
    glsl: lightDiskGLSL,
    delta: false,
    // Authored input besides kind and emission. The normal's default is on the row and is
    // applied once (applyAuthoredDefaults), so toValues and region.parameters below read the
    // same plain value.
    authoredParams: [
        { name: 'position', shape: 'vec3', required: true, kind: 'point' },
        { name: 'radius', shape: 'number', required: true, kind: 'length', constraint: { kind: 'positive' } },
        { name: 'normal', shape: 'vec3', required: false, kind: 'direction', default: [0, 1, 0], constraint: { kind: 'min-length', value: 1e-8 } },
    ],
    params: [
        { name: 'center', shape: 'vec3', kind: 'point' },
        { name: 'radius', shape: 'number', kind: 'length' },
        { name: 'normal', shape: 'vec3', kind: 'direction' },
        { name: 'radiance', shape: 'vec3', role: 'emission' },   // Le, precomputed product
    ],
    // Power of a one-sided emitter, Φ = π·A·Le = π·(π r²)·Le (pbrt's PowerLightSampler weight).
    power(v) {
        const r = v.radius as number;
        return Math.max(1e-8, Math.PI * Math.PI * r * r * radiantScalar(v.radiance as number[]));
    },
    // Hittable: an authored disk light becomes a backing disk region plus a light entry, both
    // from the same authored fields. The region's normal is normalized later
    // (canonicalizePrimitiveParameters) with the same unitVec3 toValues applies here.
    toValues: (a, product) => ({
        center: a.position as number[],
        radius: a.radius as number,
        normal: unitVec3(a.normal as number[]),   // the row default is already applied
        radiance: product,
    }),
    region: {
        primitive: 'disk',
        parameters: (a) => ({
            center: a.position as number[],
            radius: a.radius as number,
            normal: a.normal as number[],         // the row default is already applied
        }),
    },
    valuesFromRegion: (p, Le) => ({ center: p.center, radius: p.radius, normal: p.normal, radiance: Le }),
    // No validateAuthored: every rule concerns one value and is on the rows.
    // Light-tree leaf box: center ± r. Conservative: it ignores that a tilted disk is thin
    // along its normal.
    treeBounds(v) {
        const c = v.center as [number, number, number];
        const r = v.radius as number;
        return { min: [c[0] - r, c[1] - r, c[2] - r], max: [c[0] + r, c[1] + r, c[2] + r] };
    },
};
