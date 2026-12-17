// compiler/analyze/validator/helpers.ts
// Shared validation helpers for vectors, finiteness, parameter namespaces, and transforms.

import type { DiagnosticBag } from '../../../errors/core/DiagnosticBag.js';
import type { PrimitiveParamSpec } from '../../../components/geometry/index.js';
import { AXIS_DEGENERATE_LENGTH, quaternionProblem, scaleProblem } from '../../../components/geometry/similarity.js';
import { paramToUniform } from '../../../components/glsl-format.js';
import { isSamplableEmitterShape } from '../../plan/dataTenants.js';
import {
    isGlslExpression,
    isMeshObject,
    isPrimitiveObject,
    isValueParam,
    RESERVED_PARAM_PATHS,
    RESERVED_PARAM_PREFIXES,
    type SceneDescription,
    type Vec3,
} from '../../types.js';
import { constraintViolation, numberProblems } from '../propertyValidation.js';

export function isVec3(v: unknown): v is Vec3 {
    return Array.isArray(v) && v.length === 3 && v.every((c) => typeof c === 'number' && Number.isFinite(c));
}

export function firstNonFiniteIndex(values: ArrayLike<number>): number {
    for (let k = 0; k < values.length; k++) {
        if (!Number.isFinite(values[k])) return k;
    }
    return -1;
}

/** "Some object using material `name` can be sampled as a light" — the census's shape leg
 *  (isSamplableEmitterShape, dataTenants.ts) without its material leg, which the
 *  sampleAsLight rule and the phantom-light rule check themselves. */
export function samplableObjectUses(scene: SceneDescription, name: string): boolean {
    return scene.objects.some((o) =>
        (isPrimitiveObject(o) || isMeshObject(o)) && o.material === name && isSamplableEmitterShape(o, scene));
}

export function validatePrimitiveConstraint(
    schema: PrimitiveParamSpec,
    value: unknown,
    label: string,
    bag: DiagnosticBag,
): void {
    // The shared D1 interpreter — one message voice for every family's rows.
    if (schema.constraint === undefined) return;
    const violation = constraintViolation(value as number | number[], schema.constraint);
    if (violation !== null) bag.error('invalid-setting', `${label} ${violation}`).add();
}

/** §7 rules 2: quaternion normalized-within-tolerance (warn + the Planner normalizes),
 *  error near zero; axis-angle rejects a zero axis. §6: quaternion and angle may be
 *  `{param}`-driven — their DEFAULTS get the same checks. */
export function validateRotation(rotation: unknown, index: number, bag: DiagnosticBag): void {
    const at = (field: string) => [`objects[${index}]`, `transform.rotation${field}`] as [string, string];
    const checkQuat = (q: unknown, what: string): void => {
        const problem = quaternionProblem(q);
        if (problem === 'not-four-finite-numbers') {
            bag.error('invalid-transform', `Object ${index}: ${what} must be 4 finite numbers [x, y, z, w]`)
                .withOriginal('scene', at('')).add();
            return;
        }
        const [x, y, z, w] = q as number[];
        const norm = Math.hypot(x, y, z, w);
        if (problem === 'degenerate') {
            bag.error('invalid-transform', `Object ${index}: ${what} is degenerate (norm ${norm})`)
                .withOriginal('scene', at('')).add();
        } else if (Math.abs(norm - 1) > 1e-3) {
            bag.warning('invalid-transform',
                `Object ${index}: ${what} is not unit (norm ${norm.toFixed(4)}) — normalizing`)
                .withOriginal('scene', at('')).add();
        }
    };

    if (Array.isArray(rotation)) {
        checkQuat(rotation, 'quaternion rotation');
        return;
    }
    if (isValueParam(rotation)) {
        // Driven quaternion (the graph runtime's port): validate the default if given.
        if (rotation.default !== undefined) checkQuat(rotation.default, `rotation param '${rotation.param}' default`);
        return;
    }
    if (typeof rotation === 'object' && rotation !== null && 'axis' in rotation && 'angle' in rotation) {
        const aa = rotation as { axis: unknown; angle: unknown };
        if (!isVec3(aa.axis) || Math.hypot(...(aa.axis as Vec3)) < AXIS_DEGENERATE_LENGTH) {
            bag.error('invalid-transform', `Object ${index}: rotation axis must be a nonzero vec3 of finite numbers (the axis is always constant — drive the angle)`)
                .withOriginal('scene', at('.axis')).add();
        }
        const angle = isValueParam(aa.angle) ? (aa.angle.default ?? 0) : aa.angle;
        if (typeof angle !== 'number' || !Number.isFinite(angle)) {
            bag.error('invalid-transform', `Object ${index}: rotation angle${isValueParam(aa.angle) ? ' default' : ''} must be a finite number (radians)`)
                .withOriginal('scene', at('.angle')).add();
        }
        return;
    }
    bag.error('invalid-transform',
        `Object ${index}: rotation must be axis-angle { axis, angle }, a quaternion [x, y, z, w], or a {param} quaternion`)
        .withOriginal('scene', at('')).add();
}

/** §7 rules 1/3/5: strictly positive scalar scale — reflections (s < 0) rejected, not
 *  deferred; nonuniform scale is unrepresentable; extreme scale warns (scene-scale
 *  hygiene against the fixed world-space epsilons, not bias). */
export function validateScale(scale: unknown, index: number, bag: DiagnosticBag): void {
    const at = [`objects[${index}]`, 'transform.scale'] as [string, string];
    const problem = isValueParam(scale) ? null : scaleProblem(scale);
    if (problem === 'nonuniform') {
        bag.error('invalid-transform',
            `Object ${index}: nonuniform scale is not a transform — a similarity has one scale. `
            + `Shape stretching belongs in primitive parameters (e.g. box halfSize), not placement`)
            .withOriginal('scene', at).add();
        return;
    }
    if (isValueParam(scale)) {
        // Driven scale (§6): compile-time rules apply to the DEFAULT; runtime values
        // are floored by the compute guard rail (§6.1 pin 4), with the param's `min`
        // as the policy source — warn when it can't serve that role.
        if (scale.default !== undefined && (typeof scale.default !== 'number' || !(scale.default > 0))) {
            bag.error('invalid-transform', `Object ${index}: transform.scale param default must be > 0`)
                .withOriginal('scene', at).add();
        }
        if (scale.min === undefined || scale.min <= 0) {
            bag.warning('invalid-transform',
                `Object ${index}: driven transform.scale has no positive 'min' — runtime values `
                + `will be floored at 1e-6; set min > 0 to define the clamp policy`)
                .withOriginal('scene', at).add();
        }
        return;
    }
    if (problem === 'not-a-finite-number') {
        bag.error('invalid-transform', `Object ${index}: transform.scale must be a finite number`)
            .withOriginal('scene', at).add();
        return;
    }
    if (problem === 'not-positive') {
        bag.error('invalid-transform',
            `Object ${index}: transform.scale must be > 0 (reflections are rejected — a mirror `
            + `would silently flip the one-sided quad pin and frame handedness)`)
            .withOriginal('scene', at).add();
        return;
    }
    if (Math.abs(Math.log10(scale as number)) > 2) {   // a finite positive number (scaleProblem is null)
        // Analytic spawn offsets are fp-relative and scale-free since impl-plan-epsilon-
        // discipline; the MARCHED tier's clearances are still world-fixed, so the warning
        // stays for scenes that march.
        bag.warning('invalid-transform',
            `Object ${index}: transform.scale ${scale} is extreme — the marched tier's world-space `
            + `clearances (MARCH_EPSILON, MARCH_CLEARANCE, EPS_INTERFACE) are fixed; consider rescaling the scene`)
            .withOriginal('scene', at).add();
    }
}

/** What is wrong with one constant instance placement, or null. The scale and rotation rules
 *  are similarity.ts's, shared with object transforms (validateScale/validateRotation). */
export function placementProblem(t: unknown): string | null {
    if (t === null || typeof t !== 'object') return 'a placement must be a transform { position?, rotation?, scale? }';
    const { position, rotation, scale } = t as { position?: unknown; rotation?: unknown; scale?: unknown };
    if (position !== undefined && !isVec3(position)) return 'position must be a vec3 of finite numbers';
    if (scale !== undefined) {
        const problem = scaleProblem(scale);
        if (problem === 'nonuniform') return 'scale must be one number (a similarity has one scale; nonuniform scale is not a transform)';
        if (problem !== null) return `scale must be a finite number > 0 (got ${String(scale)})`;
    }
    if (rotation !== undefined) {
        if (Array.isArray(rotation)) {
            const problem = quaternionProblem(rotation);
            if (problem === 'not-four-finite-numbers') return 'a quaternion rotation must be 4 finite numbers [x, y, z, w]';
            if (problem === 'degenerate') return 'the quaternion rotation is degenerate (norm ≈ 0)';
        } else if (typeof rotation === 'object' && rotation !== null && 'axis' in rotation && 'angle' in rotation) {
            const { axis, angle } = rotation as { axis: unknown; angle: unknown };
            if (!isVec3(axis) || Math.hypot(...(axis as Vec3)) < AXIS_DEGENERATE_LENGTH) return 'the rotation axis must be a nonzero vec3 of finite numbers';
            if (typeof angle !== 'number' || !Number.isFinite(angle)) return 'the rotation angle must be a finite number (radians)';
        } else {
            return 'rotation must be axis-angle { axis, angle } or a quaternion [x, y, z, w]';
        }
    }
    return null;
}

/**
 * Recursive sweep over GLSL expressions with declared params. Each parameter is a slider of a
 * float, checked like every other slider (`numberProblems`). It has no domain of its own: the
 * formula's result must lie in the setting's domain, which is the author's contract. A declared
 * param whose derived uniform never appears in the source drives nothing, which is warned.
 */
export function validateExpressionParams(value: unknown, path: string, bag: DiagnosticBag): void {
    if (value === null || typeof value !== 'object') return;
    if (isGlslExpression(value)) {
        const params: unknown = value.params;
        if (params !== undefined && !Array.isArray(params)) {
            bag.error('invalid-setting', `Expression at '${path}': params must be a list of sliders { param, default, min?, max? }`).add();
            return;
        }
        for (const [index, p] of (value.params ?? []).entries()) {
            const label = `Expression at '${path}': params[${index}]`;
            const problems = isValueParam(p as never)
                ? numberProblems(p, 'scalar', undefined, label, true)
                : [`${label} must be a slider { param, default, min?, max? }`];
            for (const message of problems) bag.error('invalid-setting', message).add();
            if (problems.length > 0) continue;
            if (!value.source.includes(paramToUniform(p.param))) {
                bag.warning('invalid-setting',
                    `Expression at '${path}' declares param '${p.param}' but its uniform '${paramToUniform(p.param)}' never appears in the source — the slider drives nothing`)
                    .add();
            }
        }
        return;
    }
    if (ArrayBuffer.isView(value)) return;
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) validateExpressionParams(value[i], `${path}[${i}]`, bag);
        return;
    }
    for (const [k, v] of Object.entries(value)) validateExpressionParams(v, `${path}.${k}`, bag);
}

/** Recursive {param} path collector — mirrors validateFinite's walk so future
 *  Value<> fields are covered without a per-field list. */
export function collectParamPaths(value: unknown, out: Set<string>): void {
    if (value === null || typeof value !== 'object') return;
    if (isValueParam(value)) {
        if (typeof value.param === 'string') out.add(value.param);
        return;
    }
    if (ArrayBuffer.isView(value)) return;
    if (Array.isArray(value)) {
        for (const v of value) collectParamPaths(v, out);
        return;
    }
    for (const v of Object.values(value)) collectParamPaths(v, out);
}

/**
 * Validate parameter names (reserved channels/prefixes, GLSL identifier syntax, and
 * `paramToUniform` collisions). When `priorPaths` is provided, only `newPaths` are
 * checked for syntax/reserved names while collisions are tested across both sets.
 */
export function validateParamNamespace(
    newPaths: ReadonlySet<string>,
    bag: DiagnosticBag,
    priorPaths?: ReadonlySet<string>,
): void {
    const byUniform = new Map<string, string>();
    if (priorPaths) {
        for (const path of priorPaths) {
            const uniform = paramToUniform(path);
            if (!byUniform.has(uniform)) byUniform.set(uniform, path);
        }
    }
    for (const path of newPaths) {
        if (priorPaths?.has(path)) continue;
        if ((RESERVED_PARAM_PATHS as readonly string[]).includes(path)) {
            bag.error('invalid-setting',
                `Parameter '${path}' is a reserved builtin channel (engine/app-minted — see RESERVED_PARAM_PATHS); choose another name`)
                .add();
        }
        const prefix = RESERVED_PARAM_PREFIXES.find((p) => path.startsWith(p));
        if (prefix !== undefined) {
            bag.error('invalid-setting',
                `Parameter '${path}' uses the reserved prefix '${prefix}' (engine/app-minted namespace); choose another name`)
                .add();
        }
        // The path becomes a GLSL identifier (u_<path with dots → underscores>): anything but
        // dot-separated identifiers emits unparseable GLSL, and a double underscore is
        // reserved in GLSL ES (ANGLE rejects it — the Jul 17 reserved-`__` bug).
        if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(path) || paramToUniform(path).includes('__')) {
            bag.error('invalid-setting',
                `Parameter '${path}' is not a valid name: use dot-separated identifiers (letters, digits, single underscores), e.g. 'key.tint'`)
                .add();
        }
        const uniform = paramToUniform(path);
        const prior = byUniform.get(uniform);
        if (prior !== undefined && prior !== path) {
            bag.error('invalid-setting',
                `Parameters '${prior}' and '${path}' both map to uniform '${uniform}' — dots and underscores collide in paramToUniform; rename one`)
                .add();
        }
        byUniform.set(uniform, path);
    }
}

/**
 * Recursive finiteness sweep: every number reaching codegen must be finite, or the GLSL
 * number formatter throws a raw unmapped Error. Strings/booleans pass through; typed arrays
 * (mesh data) are skipped — meshes are rejected by their own rule.
 */
export function validateFinite(value: unknown, path: string, bag: DiagnosticBag): void {
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            bag.error('invalid-setting', `Scene value '${path}' is not finite (${value})`).add();
        }
        return;
    }
    if (value === null || typeof value !== 'object') return;
    if (ArrayBuffer.isView(value)) return;
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) validateFinite(value[i], `${path}[${i}]`, bag);
        return;
    }
    for (const [k, v] of Object.entries(value)) validateFinite(v, `${path}.${k}`, bag);
}
