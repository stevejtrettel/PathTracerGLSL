// components/geometry/registry.ts
// Built-in primitive descriptor registry and bounds/backend lookup queries.

import type { PrimitiveDescriptor, PrimitiveValues } from '../descriptors.js';
import type { AABB } from '../accel/bvh/bvh.js';
import { resolvePrimitiveValues } from './sdfCodegen.js';
import { sphereDescriptor } from './sphere/sphere.js';
import { planeDescriptor } from './plane/plane.js';
import { halfspaceDescriptor } from './halfspace/halfspace.js';
import { boxDescriptor } from './box/box.js';
import { quadDescriptor } from './quad/quad.js';
import { cylinderDescriptor } from './cylinder/cylinder.js';
import { tubeDescriptor } from './tube/tube.js';
import { slabDescriptor } from './slab/slab.js';
import { capsuleDescriptor } from './capsule/capsule.js';
import { shellDescriptor } from './shell/shell.js';
import { coneDescriptor } from './cone/cone.js';
import { wedgeDescriptor } from './wedge/wedge.js';
import { roundedBoxDescriptor } from './roundedBox/roundedBox.js';
import { prismDescriptor } from './prism/prism.js';
import { pyramidDescriptor } from './pyramid/pyramid.js';
import { diskDescriptor } from './disk/disk.js';
import { torusDescriptor } from './torus/torus.js';
import { bottleDescriptor } from './bottle/bottle.js';
import { knobDescriptor } from './knob/knob.js';
import { mengerDescriptor } from './menger/menger.js';
import { apollonianDescriptor } from './apollonian/apollonian.js';

/** Built-in shapes. Scene modules can add fields through defineSDF. */
export const PRIMITIVES: Record<string, PrimitiveDescriptor> = {
    sphere: sphereDescriptor,
    plane: planeDescriptor,
    halfspace: halfspaceDescriptor,
    box: boxDescriptor,
    quad: quadDescriptor,
    cylinder: cylinderDescriptor,
    tube: tubeDescriptor,
    slab: slabDescriptor,
    capsule: capsuleDescriptor,
    shell: shellDescriptor,
    cone: coneDescriptor,
    wedge: wedgeDescriptor,
    roundedBox: roundedBoxDescriptor,
    prism: prismDescriptor,
    pyramid: pyramidDescriptor,
    disk: diskDescriptor,
    torus: torusDescriptor,
    bottle: bottleDescriptor,
    knob: knobDescriptor,
    menger: mengerDescriptor,
    apollonian: apollonianDescriptor,
};

const builtInTypes = Object.keys(PRIMITIVES);

/** Built-ins follow library order. Local fields follow first use in the supplied
 * scene list. Importing an unrelated module cannot renumber a geometry record
 * or move its reader in the shader. */
export function orderedPrimitiveTypes(types: Iterable<string>): string[] {
    const pending = new Set(types);
    const ordered: string[] = [];
    for (const type of builtInTypes) {
        if (pending.delete(type)) ordered.push(type);
    }
    return [...ordered, ...pending];
}

/** Lookup that throws on unregistered types — the Planner/Validator diagnose them
 *  upstream (reject-not-remove), so this is an unreachable backstop. */
export function primitive(type: string): PrimitiveDescriptor {
    const d = PRIMITIVES[type];
    if (!d) throw new Error(`geometry: primitive '${type}' has no descriptor (Planner/Validator should have rejected it)`);
    return d;
}

/** Never borrow a containment claim from another metric. */
export function marchBoundFor(type: string, ambient: string) {
    const d = primitive(type);
    const bound = ambient === 'euclidean' ? d.marchBound : d.intrinsic?.[ambient]?.marchBound;
    if (!bound) throw new Error(`Missing ${ambient} march bound for '${type}'`);
    return bound;
}

/** Values-free boundedness probe — TRUE iff primitiveBounds can produce a box
 *  (authored `bounds` OR a derivable cross-type `marchBound`). The ONE presence
 *  predicate for eligibility checks (instance prototypes, table membership). */
export function primitiveIsBounded(type: string): boolean {
    const d = PRIMITIVES[type];
    if (d === undefined) return false;
    if (d.bounds !== undefined) return true;
    const mb = d.marchBound;
    return mb !== undefined && mb !== 'self' && mb !== 'unbounded';
}

/** Local-space AABB of a primitive given (canonical) values, or null if unbounded.
 *  Resolves row defaults internally and derives boxes from cross-type `marchBound`s. */
export function primitiveBounds(type: string, values: PrimitiveValues): AABB | null {
    const d = PRIMITIVES[type];
    if (d === undefined) return null;
    const v = resolvePrimitiveValues(d, values);
    if (d.bounds) return d.bounds(v);
    const mb = d.marchBound;
    if (mb !== undefined && mb !== 'self' && mb !== 'unbounded') {
        return primitiveBounds(mb.type, mb.values(v));
    }
    return null;
}

/** Backend resolution (B1 — shape, not backend): auto = analytic if provided, else
 *  sdf; an explicit pin wins (the Validator rejects pins the primitive can't honor).
 *  undefined = unregistered type or unhonorable pin — callers diagnose. */
export function resolveBackend(type: string, pin?: 'sdf' | 'analytic'): 'sdf' | 'analytic' | undefined {
    const d = PRIMITIVES[type];
    if (d === undefined) return undefined;
    if (pin !== undefined) {
        return (pin === 'sdf' ? d.provides.sdf : d.provides.analytic) ? pin : undefined;
    }
    return d.provides.analytic ? 'analytic' : 'sdf';
}
