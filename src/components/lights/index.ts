// Light-kind registry. Several kinds coexist in one program. The facts about each kind (its
// sampler file, power formula, struct rows) live on its descriptor; the lighting feature
// (compiler/generate/features/lighting.ts) composes them and owns everything that spans kinds:
// light selection and the environment-versus-lights choice. Adding a kind is one folder (GLSL
// and descriptor) plus one line here.

import type { LightKindDescriptor } from '../descriptors.js';
import { pointLightDescriptor } from './point/point.js';
import { quadLightDescriptor } from './quad/quad.js';
import { sphereLightDescriptor } from './sphere/sphere.js';
import { diskLightDescriptor } from './disk/disk.js';
import { spotLightDescriptor } from './spot/spot.js';
import { meshLightDescriptor } from './mesh/mesh.js';
import { directionalLightDescriptor } from './directional/directional.js';
import { beamLightDescriptor } from './beam/beam.js';
import { softbeamLightDescriptor } from './softbeam/softbeam.js';

export const LIGHT_KINDS: Record<string, LightKindDescriptor> = {
    point: pointLightDescriptor,
    quad: quadLightDescriptor,
    sphere: sphereLightDescriptor,
    disk: diskLightDescriptor,
    spot: spotLightDescriptor,
    mesh: meshLightDescriptor,                 // geometry in the data textures; made only from emissive mesh objects
    directional: directionalLightDescriptor,   // delta in direction
    beam: beamLightDescriptor,                 // delta in direction
    softbeam: softbeamLightDescriptor,         // hittable beam with finite divergence
};

// radiantScalar lives in power.ts so that the kinds can import it without importing this
// registry (which imports them); it is re-exported here for callers outside the family.
export { radiantScalar } from './power.js';

/** How next-event estimation chooses a light. The registry holds membership and the default
 *  only: the methods differ in structure throughout the lighting feature (a compile-time CDF
 *  versus a walk over a light tree stored in the data textures), so the Validator checks the
 *  id against these keys and the feature branches on it.
 *  'power'   — a CDF proportional to each light's total power (ignores the shading point).
 *  'uniform' — every light equally likely; a baseline.
 *  'bvh'     — a random descent of a light tree, O(log n), weighting lights by an estimate
 *              of their importance at the shading point (accel/light_tree builds the tree). */
export interface LightSelectionDescriptor { id: string; }
export const DEFAULT_LIGHT_SELECTION = 'power';
export const LIGHT_SELECTIONS: Record<string, LightSelectionDescriptor> = {
    power: { id: 'power' },
    uniform: { id: 'uniform' },
    bvh: { id: 'bvh' },
};

/** Apply the kind's authored-row defaults, once, before anything reads the authored light, so
 *  `toValues`, `region.parameters` and `validateAuthored` read plain values and cannot disagree
 *  about a default. Returns a new record; authored values win. Computed defaults (spot's
 *  falloffStart = 0.8·angle) are not row defaults; the descriptor applies them itself. */
export function applyAuthoredDefaults(
    d: LightKindDescriptor,
    authored: Record<string, unknown>,
): Record<string, unknown> {
    const out = { ...authored };
    for (const p of d.authoredParams) {
        if (out[p.name] === undefined && p.default !== undefined) out[p.name] = p.default;
    }
    return out;
}
