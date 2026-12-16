// Scene-local SDF fields (fable-sdf-contract §5.2) — the ZERO-CEREMONY door.
//
// A registry shape is a folder + descriptor + registry line: right for a reusable,
// parameterized shape, heavy for "the surface I invented for this one image". This
// module lets a scene define such a field where it is used — ONE call, self-contained
// in the scene file — and the compiler generates everything else exactly as it does
// for registry shapes (struct, ctor, march loop, gradient normal, containment,
// placement, derived AABB). Written once, used once, deleted with its scene.
//
// The contract is the SAME contract:
//   · the field is CANONICAL (origin-centred; position/rotation/scale are placement's
//     alone — point rows are rejected here);
//   · every declaration is CHECKED: definition-time checks live below (symbols, rows,
//     bound resolvability). When a TS twin is supplied, the Validator samples
//     it against the declared bound at each object's resolved values.
//
// The twin is the price of honesty: the GLSL cannot run on the CPU, so the bound gate
// needs the same math in TS. It is also what MEASURES a bound when no closed form
// exists (the knob recipe). Keep it transcribed, not re-derived.

import type { PrimitiveDescriptor, PrimitiveParamSpec, PrimitiveValues } from '../descriptors.js';
import { PRIMITIVES } from './index.js';
import { BOUND_FIELDS } from './boundCheck.js';
import { sameDeclaration } from '../param.js';

export interface SceneSDFSpec {
    /** The type name — becomes the object `type`, the GLSL symbol prefix
     *  (`<name>_sdf`) and the struct name (capitalized). Lower-camel identifier. */
    name: string;
    /** Parameter rows (fable-sdf-contract §3). At least one (a zero-field GLSL struct
     *  is illegal); `point` rows are rejected — a scene-local field is CANONICAL. */
    params: PrimitiveParamSpec[];
    /** The field, self-contained GLSL: `float <name>_sdf(vec3 p, <Struct> s) { … }`
     *  plus optional file-private prefixed helpers. Marching/normal are GENERATED —
     *  defining them here is rejected. */
    glsl: string;
    /** The CPU twin of the field — same math, same constants, same operator order.
     *  OPTIONAL (owner-decided Aug 11): WITH a twin, the Validator samples the
     *  declared bound against it at compile time, per object, at the authored values
     *  — a clipping bound is a compile error. WITHOUT one, the declared bound is
     *  TRUSTED: a too-small bound silently chops geometry with no error anywhere,
     *  which is exactly the failure the twin exists to catch. Omit for quick
     *  experiments; add the twin when the shape starts to matter. */
    field?(p: number[], values: PrimitiveValues): number;
    /** The declared bound (never inferred): a registry analytic primitive whose
     *  parameters derive from this field's values, or an explicit 'unbounded'.
     *  ('self' is meaningless here — a scene-local field has no analytic form.) */
    marchBound: 'unbounded' | { type: string; values(v: PrimitiveValues): PrimitiveValues };
    /** Per-shape march step budget (default: the global MAX_MARCH_STEPS). */
    stepBudget?: number;
    /** Hit-refinement conservatism factor (fable-sdf-contract §4): declare the
     *  worst-case ratio of true surface distance to the field's estimate near the
     *  surface, and accepted hits get sign-bracketed to the true crossing. ABSENT =
     *  no refinement, no cost (right for true distances and value/gradient
     *  estimates, whose residual is already ~march_epsilon). */
    refine?: number;
    /** Declares `vec2 <name>_uv(vec3 p, <Struct> s)` in the glsl. */
    uvChart?: boolean;
}

const IDENT = /^[a-z][a-zA-Z0-9]*$/;

/** A field name is visible to all scenes using this registry. Export the returned
 * type from one module and import it wherever the shape is used. */
export const defineSDF = sdfModule();

/** For hot reload, create one registrar in the defining module with
 * `const defineSDF = sdfModule(import.meta.hot)`. Only that module's disposal
 * releases its names. A second import can never replace live geometry. */
export function sdfModule(lifetime?: { dispose(callback: () => void): void }): (spec: SceneSDFSpec) => string {
    const owned = new Map<string, PrimitiveDescriptor>();
    let disposed = false;
    lifetime?.dispose(() => {
        for (const [name, descriptor] of owned) {
            if (PRIMITIVES[name] === descriptor) delete PRIMITIVES[name];
        }
        owned.clear();
        disposed = true;
    });
    return spec => {
        const { name } = spec;
        if (disposed) throw new Error(`defineSDF('${name}'): defining module has been disposed`);
        const existing = PRIMITIVES[name];
        if (existing && existing.local !== true) {
            throw new Error(`defineSDF('${name}'): collides with the registry primitive '${name}' — pick a distinct name`);
        }
        const descriptor = describeField(spec);
        if (existing) {
            if (owned.get(name) !== existing) {
                throw new Error(`defineSDF('${name}'): already registered by another module. Import its type or pick a distinct name.`);
            }
            for (const key of ['glsl', 'params', 'marchBound', 'fieldTwin', 'stepBudget', 'refine', 'uvChart'] as const) {
                if (!sameDeclaration(existing[key], descriptor[key])) {
                    const field = key === 'fieldTwin' ? 'field' : key;
                    const hint = key === 'fieldTwin' || key === 'marchBound' ? ' Callbacks must be the same function.' : '';
                    throw new Error(`defineSDF('${name}'): ${field} differs from the registered definition. Reuse its type or pick a distinct name.${hint}`);
                }
            }
            return name;
        }
        owned.set(name, descriptor);
        PRIMITIVES[name] = descriptor;
        return name;
    };
}

function describeField(spec: SceneSDFSpec): PrimitiveDescriptor {
    const { name } = spec;
    if (!IDENT.test(name)) {
        throw new Error(`defineSDF('${name}'): name must be a lower-camel identifier (it becomes the GLSL symbol prefix and struct name)`);
    }
    const structName = name[0].toUpperCase() + name.slice(1);

    if (spec.stepBudget !== undefined && (!Number.isInteger(spec.stepBudget) || spec.stepBudget < 1 || spec.stepBudget > 2147483647)) {
        throw new Error(`defineSDF('${name}'): stepBudget must be a positive GLSL int`);
    }
    if (spec.refine !== undefined && (!Number.isFinite(spec.refine) || spec.refine <= 0)) {
        throw new Error(`defineSDF('${name}'): refine must be finite and positive`);
    }

    // --- rows (the contract-test rules, enforced at definition time) -------------
    if (spec.params.length === 0) {
        throw new Error(`defineSDF('${name}'): declare at least one parameter row (a zero-field GLSL struct is illegal — a 'size' length row is the usual minimum)`);
    }
    const names = new Set<string>();
    for (const row of spec.params) {
        if (!IDENT.test(row.name)) throw new Error(`defineSDF('${name}'): row '${row.name}' is not a lower-camel identifier`);
        if (names.has(row.name)) throw new Error(`defineSDF('${name}'): duplicate row '${row.name}'`);
        names.add(row.name);
        if (row.kind === 'point') {
            throw new Error(`defineSDF('${name}'): row '${row.name}' is kind 'point' — scene-local fields are CANONICAL (fable-sdf-contract §2): author the field at the origin and place it with transform.position`);
        }
        if (row.required === (row.default !== undefined)) {
            throw new Error(`defineSDF('${name}'): row '${row.name}' must be required XOR carry a default`);
        }
        if ((row.kind === 'vector' || row.kind === 'direction') && row.shape !== 'vec3') {
            throw new Error(`defineSDF('${name}'): row '${row.name}' (${row.kind}) must be shape 'vec3'`);
        }
    }

    // --- glsl (the symbol contract, same regexes as the registry contract test) ---
    if (spec.glsl.includes('__')) {
        throw new Error(`defineSDF('${name}'): '__' is reserved in GLSL identifiers (ANGLE rejects it)`);
    }
    if (!new RegExp(`float\\s+${name}_sdf\\s*\\(\\s*vec3\\s+\\w+\\s*,\\s*${structName}\\b`).test(spec.glsl)) {
        throw new Error(`defineSDF('${name}'): glsl must define float ${name}_sdf(vec3 p, ${structName} s)`);
    }
    if (new RegExp(`${name}_sdf_(intersect|refine)\\s*\\(`).test(spec.glsl)) {
        throw new Error(`defineSDF('${name}'): ${name}_sdf_intersect / ${name}_sdf_refine are GENERATED (fable-sdf-contract §4) — delete the hand copies`);
    }
    // `<name>_sdf_normal` MAY be authored (experimental, scene-local only): a
    // value/gradient field knows its exact ∇f, and the generated 4-tap is a worse
    // estimate of it. Defining it here suppresses the generated one.
    if (spec.uvChart === true && !new RegExp(`vec2\\s+${name}_uv\\s*\\(\\s*vec3\\s+\\w+\\s*,\\s*${structName}\\b`).test(spec.glsl)) {
        throw new Error(`defineSDF('${name}'): uvChart declared but glsl does not define vec2 ${name}_uv(vec3 p, ${structName} s)`);
    }

    // --- the bound (declared, never inferred; resolvable at definition time) ------
    const mb = spec.marchBound;
    if (mb !== 'unbounded') {
        const bd = PRIMITIVES[mb.type];
        if (!Object.hasOwn(BOUND_FIELDS, mb.type) || !bd?.provides.analytic) {
            throw new Error(`defineSDF('${name}'): marchBound type '${mb.type}' must be a registry analytic bounding primitive (${Object.keys(BOUND_FIELDS).join(', ')})`);
        }
    }
    return {
        type: spec.name,
        params: structuredClone(spec.params),
        glsl: spec.glsl,
        provides: { sdf: true, analytic: false },
        similarityClosed: false,
        marchBound: mb === 'unbounded' ? mb : { type: mb.type, values: mb.values },
        ...(spec.stepBudget !== undefined ? { stepBudget: spec.stepBudget } : {}),
        ...(spec.refine !== undefined ? { refine: spec.refine } : {}),
        ...(spec.uvChart === true ? { uvChart: true } : {}),
        local: true,
        ...(spec.field !== undefined ? { fieldTwin: spec.field } : {}),
    };
}
