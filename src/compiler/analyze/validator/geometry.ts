// compiler/analyze/validator/geometry.ts
// Scene-level validation of primitives, meshes, instanced batches, thin-surface rules, and placements.

import type { DiagnosticBag } from '../../../errors/core/DiagnosticBag.js';
import { nodeTexelBound } from '../../../components/data/ledger.js';
import { DATA_TEX_WIDTH } from '../../../components/data/pack.js';
import { BOUND_FIELDS, checkBoundContainment, checkConservativeness } from '../../../components/geometry/boundCheck.js';
import { PRIMITIVES, primitiveBounds, primitiveIsBounded, resolveBackend, resolvePrimitiveValues } from '../../../components/geometry/index.js';
import { isDrivenTransform } from '../../../components/geometry/similarity.js';
import { placementCount } from '../../../components/intersection/instancing/instancing.js';
import { meshClosedness } from '../../../components/intersection/mesh/topology.js';
import { EMISSION_KEY, MATERIAL_MODELS } from '../../../components/materials/index.js';
import { batchLightEligible, batchNeedsInterior, batchPlacementRecordOf, regionLightKind } from '../../plan/dataTenants.js';
import {
    hasConstantNonzeroEmission,
    isGlslExpression,
    isInstancedObject,
    isMeshObject,
    isValueParam,
    type MeshObject,
    type PrimitiveObject,
    type SceneDescription,
} from '../../types.js';
import { constantProblem, slotDomain } from '../propertyValidation.js';
import {
    firstNonFiniteIndex,
    isVec3,
    placementProblem,
    validatePrimitiveConstraint,
    validateRotation,
    validateScale,
} from './helpers.js';

/**
 * Per-object geometry validation — shared by top-level objects and instanced prototypes.
 */
export function validateGeometryObject(
    obj: PrimitiveObject | MeshObject,
    label: string,
    path: string[],
    bag: DiagnosticBag,
): void {
    if ('kind' in obj) {
        const vertexCount = obj.positions.length / 3;
        // Finite as well as well-shaped: the scene-wide finiteness sweep skips typed arrays,
        // so non-finite vertex attributes must be caught here before GPU packing or closedness checks.
        const nonFinitePos = firstNonFiniteIndex(obj.positions);
        const positionsOk = obj.positions.length > 0 && obj.positions.length % 3 === 0 && nonFinitePos < 0;
        if (nonFinitePos >= 0) {
            bag.error('invalid-setting', `${label} (mesh): vertex ${Math.floor(nonFinitePos / 3)} has a non-finite coordinate (${obj.positions[nonFinitePos]})`)
                .withOriginal('scene', [...path, 'positions']).add();
        } else if (!positionsOk) {
            bag.error('invalid-setting', `${label} (mesh): positions length ${obj.positions.length} is not a nonzero multiple of 3`)
                .withOriginal('scene', [...path, 'positions']).add();
        }
        let indicesOk = obj.indices.length > 0 && obj.indices.length % 3 === 0;
        if (!indicesOk) {
            bag.error('invalid-setting', `${label} (mesh): indices length ${obj.indices.length} is not a nonzero multiple of 3`)
                .withOriginal('scene', [...path, 'indices']).add();
        } else if (Number.isInteger(vertexCount)) {
            let maxIdx = -1;
            for (let k = 0; k < obj.indices.length; k++) if (obj.indices[k] > maxIdx) maxIdx = obj.indices[k];
            if (maxIdx >= vertexCount) {
                indicesOk = false;
                bag.error('invalid-setting', `${label} (mesh): vertex index ${maxIdx} out of range (only ${vertexCount} vertices)`)
                    .withOriginal('scene', [...path, 'indices']).add();
            }
        }
        if (obj.normals !== undefined) {
            const nonFiniteNormal = firstNonFiniteIndex(obj.normals);
            if (nonFiniteNormal >= 0) {
                bag.error('invalid-setting', `${label} (mesh): normal ${Math.floor(nonFiniteNormal / 3)} has a non-finite component (${obj.normals[nonFiniteNormal]})`)
                    .withOriginal('scene', [...path, 'normals']).add();
            } else if (obj.normals.length !== obj.positions.length) {
                bag.error('invalid-setting', `${label} (mesh): normals length ${obj.normals.length} must match positions length ${obj.positions.length} (one normal per vertex)`)
                    .withOriginal('scene', [...path, 'normals']).add();
            }
        }
        if (obj.uvs !== undefined) {
            const nonFiniteUv = firstNonFiniteIndex(obj.uvs);
            if (nonFiniteUv >= 0) {
                bag.error('invalid-setting', `${label} (mesh): uv ${Math.floor(nonFiniteUv / 2)} has a non-finite coordinate (${obj.uvs[nonFiniteUv]})`)
                    .withOriginal('scene', [...path, 'uvs']).add();
            } else if (obj.uvs.length !== vertexCount * 2) {
                bag.error('invalid-setting', `${label} (mesh): uvs length ${obj.uvs.length} must be 2× the vertex count (${vertexCount * 2})`)
                    .withOriginal('scene', [...path, 'uvs']).add();
            }
        }
        if (obj.closed === true && positionsOk && indicesOk) {
            const c = meshClosedness(obj.positions, obj.indices);
            if (!c.watertight) {
                bag.error('invalid-setting', `${label} (mesh): closed: true but the mesh is not watertight — ${c.boundaryEdges} boundary edge(s), ${c.nonManifoldEdges} non-manifold edge(s); a solid must bound a volume (leave \`closed\` off for open surfaces)`)
                    .withOriginal('scene', [...path, 'closed']).add();
            } else if (!c.consistent) {
                bag.error('invalid-setting', `${label} (mesh): closed: true but ${c.flippedEdges} edge(s) have same-direction winding — faces disagree on which side is out; fix the flipped patch`)
                    .withOriginal('scene', [...path, 'closed']).add();
            } else if (!c.outward) {
                bag.error('invalid-setting', `${label} (mesh): closed: true but the winding is INWARD (signed volume ${c.volume.toPrecision(4)} <= 0) — reverse the winding so normals face out`)
                    .withOriginal('scene', [...path, 'closed']).add();
            }
        }
        return;
    }

    const type = obj.type;
    const desc = type !== undefined ? PRIMITIVES[type] : undefined;
    if (desc !== undefined && obj.backend !== undefined
        && (obj.backend === 'sdf' ? !desc.provides.sdf : !desc.provides.analytic)) {
        bag.error('invalid-setting',
            `${label}: backend '${obj.backend}' pinned but primitive '${type}' does not provide it`)
            .withOriginal('scene', [...path, 'backend'])
            .add();
    }
    if (desc?.validateValues !== undefined) {
        const rowsOk = desc.params.every((s) => {
            const v = obj.parameters[s.name];
            if (v === undefined) return !s.required;
            return s.shape === 'number' ? typeof v === 'number' && Number.isFinite(v) : isVec3(v);
        });
        if (rowsOk) {
            for (const msg of desc.validateValues(resolvePrimitiveValues(desc, obj.parameters))) {
                bag.error('invalid-setting', `${label} (${type}): ${msg}`)
                    .withOriginal('scene', path)
                    .add();
            }
        }
    }
    if (!desc || resolveBackend(type, obj.backend) === undefined) return;
    const params = (obj.parameters ?? {}) as Record<string, unknown>;
    const schema = desc.params;
    const known = new Map(schema.map((s) => [s.name, s]));
    for (const key of Object.keys(params)) {
        if (key === 'center' && !known.has(key) && !desc.provides.analytic && !desc.local) {
            bag.error('invalid-transform', `${label} (${type}): use transform.position instead of parameters.center.`).add();
        } else if (!known.has(key)) {
            bag.warning('invalid-setting',
                `${label} (${type}): unknown parameter '${key}' is ignored (valid: ${schema.map((s) => s.name).join(', ')})`)
                .add();
        }
    }
    for (const s of schema) {
        const v = params[s.name];
        if (v === undefined) {
            if (s.required) {
                bag.error('invalid-setting',
                    `${label} (${type}): required parameter '${s.name}' is missing`)
                    .add();
            }
            continue;
        }
        const shapeOk = s.shape === 'number'
            ? typeof v === 'number' && Number.isFinite(v)
            : Array.isArray(v) && v.length === 3 && v.every((c) => typeof c === 'number' && Number.isFinite(c));
        if (!shapeOk) {
            bag.error('invalid-setting',
                `${label} (${type}): parameter '${s.name}' must be a ${s.shape === 'number' ? 'finite number' : 'vec3 of finite numbers'}`)
                .add();
        } else {
            validatePrimitiveConstraint(s, v, `${label} (${type}): parameter '${s.name}'`, bag);
        }
    }

    // Scene-local SDF fields: check declared bound containment and Lipschitz conservativeness.
    if (desc.local === true && desc.fieldTwin !== undefined) {
        const rowsWellFormed = schema.every((s) => {
            const v = params[s.name];
            if (v === undefined) return !s.required;
            return s.shape === 'number' ? typeof v === 'number' && Number.isFinite(v) : isVec3(v);
        });
        const mb = desc.marchBound;
        if (rowsWellFormed && mb !== undefined && mb !== 'self' && mb !== 'unbounded') {
            const resolved = resolvePrimitiveValues(desc, obj.parameters);
            const boundDesc = PRIMITIVES[mb.type];
            const boundField = BOUND_FIELDS[mb.type];
            const box = primitiveBounds(desc.type, resolved);
            if (boundDesc !== undefined && boundField !== undefined && box !== null) {
                const boundValues = resolvePrimitiveValues(boundDesc, mb.values(resolved));
                const twin = desc.fieldTwin;
                const r = checkBoundContainment((p, v) => twin(p, v), resolved, boundField, boundValues, box);
                if (r.escaped > 0) {
                    bag.error('invalid-setting',
                        `${label} (${type}): the declared '${mb.type}' bound CLIPS the field at these values — ${r.escaped} interior sample(s) fall outside it (worst escape ${r.worst.toPrecision(3)}); enlarge the bound (a loose bound only costs march steps)`)
                        .withOriginal('scene', path)
                        .add();
                } else if (r.interior === 0) {
                    bag.warning('invalid-setting',
                        `${label} (${type}): the field has NO interior samples over its bound at these values — the shape may be empty, or the twin may not match the GLSL`)
                        .withOriginal('scene', path)
                        .add();
                }
                const cons = checkConservativeness((p, v) => twin(p, v), resolved, box);
                if (cons.worst > 1.02) {
                    bag.error('invalid-setting',
                        `${label} (${type}): the field OVERESTIMATES distance (sampled slope ${cons.worst.toPrecision(3)} at [${cons.at.map((x) => x.toPrecision(3)).join(', ')}]) — the marcher can step through walls (terraced-ring artifacts). Use a conservative estimate (the (f, ∇f, H) envelope — fable-sdf-contract §4)`)
                        .withOriginal('scene', path)
                        .add();
                }
            }
        }
    }
}

export function validateSceneObjects(scene: SceneDescription, bag: DiagnosticBag): void {
    // Per-object geometry validation for non-instanced objects (instanced prototypes run below).
    for (let i = 0; i < scene.objects.length; i++) {
        const obj = scene.objects[i];
        if (isInstancedObject(obj)) continue;
        validateGeometryObject(obj, `Object ${i}`, [`objects[${i}]`], bag);
    }

    if (scene.objects.length === 0) {
        bag.error('empty-scene', 'Scene has no objects — at least one is required (an object-free scene, e.g. a light in fog, is not supported yet)').add();
    }

    // Check for missing material references
    const materialNames = new Set(Object.keys(scene.materials));
    for (let i = 0; i < scene.objects.length; i++) {
        const obj = scene.objects[i];
        const mat = isInstancedObject(obj) ? obj.prototype.material : obj.material;
        if (!materialNames.has(mat)) {
            bag.error('missing-material', `Object ${i}: references unknown material '${mat}'`)
                .withOriginal('scene', [`objects[${i}]`, 'material'])
                .suggest(`Available materials: ${[...materialNames].join(', ')}`)
                .add();
        }
    }

    // Instanced-batch validation
    for (let i = 0; i < scene.objects.length; i++) {
        const obj = scene.objects[i];
        if (!isInstancedObject(obj)) continue;
        const count = placementCount(obj.placements);
        if (count === 0) {
            bag.error('invalid-setting', `Object ${i} (instanced): placements is empty — nothing to place`)
                .withOriginal('scene', [`objects[${i}]`, 'placements']).add();
        }
        if (Array.isArray(obj.placements)) {
            if (obj.placements.some((p) => isDrivenTransform(p))) {
                bag.error('invalid-setting', `Object ${i} (instanced): {param}-driven per-instance placements are not supported in v1 (constant placements only)`)
                    .withOriginal('scene', [`objects[${i}]`, 'placements']).add();
            } else {
                const bad = obj.placements.findIndex((t) => placementProblem(t) !== null);
                if (bad >= 0) {
                    bag.error('invalid-transform', `Object ${i} (instanced): placement ${bad}: ${placementProblem(obj.placements[bad])}`)
                        .withOriginal('scene', [`objects[${i}]`, `placements[${bad}]`]).add();
                }
            }
        } else {
            const p = obj.placements;
            const badLen = (arr: Float32Array | undefined, per: number): boolean =>
                arr !== undefined && arr.length !== per * count;
            if (p.positions.length !== 3 * count || badLen(p.sizes, 1) || badLen(p.orientations, 4)) {
                bag.error('invalid-setting', `Object ${i} (instanced): packed placement arrays are not parallel — positions must be 3N, sizes N, orientations 4N for count ${count}`)
                    .withOriginal('scene', [`objects[${i}]`, 'placements']).add();
            } else {
                let finite = true;
                for (let j = 0; j < p.positions.length; j++) if (!Number.isFinite(p.positions[j])) { finite = false; break; }
                if (!finite) {
                    bag.error('invalid-setting', `Object ${i} (instanced): packed positions contain a non-finite value`)
                        .withOriginal('scene', [`objects[${i}]`, 'placements']).add();
                }
                if (p.sizes !== undefined) {
                    let ok = true;
                    for (let j = 0; j < p.sizes.length; j++) if (!(p.sizes[j] > 0) || !Number.isFinite(p.sizes[j])) { ok = false; break; }
                    if (!ok) {
                        bag.error('invalid-setting', `Object ${i} (instanced): packed sizes must be finite and > 0 (the similarity-scale pin, fable-transforms)`)
                            .withOriginal('scene', [`objects[${i}]`, 'placements']).add();
                    }
                }
                if (p.orientations !== undefined) {
                    let unit = true;
                    for (let j = 0; j < count; j++) {
                        const norm = Math.hypot(p.orientations[4 * j], p.orientations[4 * j + 1], p.orientations[4 * j + 2], p.orientations[4 * j + 3]);
                        if (!(Math.abs(norm - 1) <= 1e-3)) { unit = false; break; }
                    }
                    if (!unit) {
                        bag.error('invalid-setting', `Object ${i} (instanced): packed orientations must be unit quaternions ([x,y,z,w], |q| = 1 within 1e-3)`)
                            .withOriginal('scene', [`objects[${i}]`, 'placements']).add();
                    }
                }
            }
            if (nodeTexelBound(count) > DATA_TEX_WIDTH * DATA_TEX_WIDTH) {
                bag.error('invalid-setting', `Object ${i} (instanced): ${count} instances exceed the nodes-channel ceiling (~${Math.floor((DATA_TEX_WIDTH * DATA_TEX_WIDTH + 2) / 4)} per batch at DATA_TEX_WIDTH ${DATA_TEX_WIDTH}) — raise the width knob (fable-instance-clouds §8) or split the batch`)
                    .withOriginal('scene', [`objects[${i}]`, 'placements']).add();
            }
        }
        const proto = obj.prototype;
        validateGeometryObject(proto, `Object ${i} prototype`, [`objects[${i}]`, 'prototype'], bag);
        if (!isMeshObject(proto)) {
            const backend = resolveBackend(proto.type, proto.backend);
            if (backend === undefined) {
                bag.error('missing-geometry', `Object ${i} (instanced): prototype primitive '${proto.type}' is not implemented`)
                    .withOriginal('scene', [`objects[${i}]`, 'prototype']).add();
            } else if (backend === 'sdf' && PRIMITIVES[proto.type]?.marchBound === 'unbounded') {
                bag.error('invalid-setting', `Object ${i} (instanced): '${proto.type}' declares marchBound 'unbounded' — a marched prototype needs a finite bound (the leaf march runs inside it)`)
                    .withOriginal('scene', [`objects[${i}]`, 'prototype']).add();
            } else if (!primitiveIsBounded(proto.type)) {
                bag.error('invalid-setting', `Object ${i} (instanced): primitive '${proto.type}' declares no local bounds — an instance prototype needs a finite box (the TLAS is built over per-instance world boxes; unbounded primitives cannot be instanced)`)
                    .withOriginal('scene', [`objects[${i}]`, 'prototype']).add();
            }
        }
        if (proto.transform !== undefined) {
            bag.warning('invalid-setting', `Object ${i} (instanced): the prototype's transform is ignored — placements carry all world placement (impl-plan-instancing)`)
                .withOriginal('scene', [`objects[${i}]`, 'prototype']).add();
        }
        // Ineligible emissive batch warning (strategy-independent); lightSelection hint lives in strategy validation.
        {
            const pm = scene.materials[proto.material];
            if (pm !== undefined && pm.sampleAsLight !== false && hasConstantNonzeroEmission(pm.emission) && !batchLightEligible(obj, scene)) {
                bag.warning('invalid-setting', `Object ${i} (instanced): the batch's emissive material is not samplable — only params-tier SPHERE batches carry per-instance light identity (fable-light-bvh §7); this batch is path-found only. Set sampleAsLight: false to silence this`)
                    .withOriginal('scene', [`objects[${i}]`, 'prototype']).add();
            }
        }
        // Per-instance attributes
        if (obj.attributes !== undefined && Object.keys(obj.attributes).length > 0) {
            const model = scene.materials[proto.material]?.model ?? '';
            const props = MATERIAL_MODELS[model]?.properties ?? [];
            const validKeys = props.filter((f) => f.storage === 'field' && f.source !== EMISSION_KEY).map((f) => f.source);
            for (const [key, arr] of Object.entries(obj.attributes)) {
                const row = props.find((f) => f.source === key);
                if (key === EMISSION_KEY && !(row !== undefined && !isMeshObject(proto) && proto.type === 'sphere' && batchPlacementRecordOf(obj, scene) === 'params')) {
                    bag.error('invalid-setting', `Object ${i} (instanced): attributes.${key} — per-instance emission is supported only on params-tier SPHERE batches (the light tree's per-instance rows, fable-light-bvh §7.1); this batch is ${isMeshObject(proto) ? 'a mesh prototype' : `'${proto.type}' / frame tier`}`)
                        .withOriginal('scene', [`objects[${i}]`, 'attributes']).add();
                    continue;
                }
                if (row === undefined || row.storage !== 'field') {
                    const why = row !== undefined
                        ? `${key} is region-indexed (${key}_of) — batches are thin (no interior); dielectric instances await containment`
                        : `not a row of model '${model}' (valid: ${validKeys.join(', ')})`;
                    bag.error('invalid-setting', `Object ${i} (instanced): attributes.${key} cannot vary per instance — ${why}`)
                        .withOriginal('scene', [`objects[${i}]`, 'attributes']).add();
                    continue;
                }
                const derived = MATERIAL_MODELS[model]?.derived?.find((d) => d.inputs.includes(key));
                if (derived !== undefined) {
                    bag.error('invalid-setting', `Object ${i} (instanced): attributes.${key} feeds the derived field '${derived.name}' — per-instance derived rows are deferred (the derived value is computed once per material)`)
                        .withOriginal('scene', [`objects[${i}]`, 'attributes']).add();
                    continue;
                }
                const spectrum = row.glslType === 'Spectrum';
                const role = row.role;
                const domain = slotDomain({ constraint: row.constraint, role });
                const roleNote = role === undefined ? '' : ` (${role})`;
                const entryProblem = (v: unknown, shape: 'scalar' | 'spectrum'): string | null => {
                    const shapeProblem = constantProblem(v, shape, undefined);
                    if (shapeProblem !== null) return shapeProblem;
                    const domainProblem = constantProblem(v, shape, domain);
                    return domainProblem === null ? null : `${domainProblem}${roleNote}`;
                };
                if (arr instanceof Float32Array) {
                    const expected = (spectrum ? 3 : 1) * count;
                    if (arr.length !== expected) {
                        bag.error('invalid-setting', `Object ${i} (instanced): attributes.${key} (packed) has ${arr.length} floats — a ${spectrum ? 'Spectrum' : 'float'} row over ${count} placements needs ${expected}`)
                            .withOriginal('scene', [`objects[${i}]`, 'attributes']).add();
                    } else {
                        const j = arr.findIndex((v) => entryProblem(v, 'scalar') !== null);
                        if (j !== -1) {
                            bag.error('invalid-setting', `Object ${i} (instanced): attributes.${key} (packed) [${j}] ${entryProblem(arr[j], 'scalar')}`)
                                .withOriginal('scene', [`objects[${i}]`, 'attributes']).add();
                        }
                    }
                    continue;
                }
                if (arr.length !== count) {
                    bag.error('invalid-setting', `Object ${i} (instanced): attributes.${key} has ${arr.length} entries for ${count} placements — the arrays must be parallel`)
                        .withOriginal('scene', [`objects[${i}]`, 'attributes']).add();
                }
                const shape = spectrum ? 'spectrum' : 'scalar';
                const entries = arr as unknown[];
                const j = entries.findIndex((v) => entryProblem(v, shape) !== null);
                if (j !== -1) {
                    bag.error('invalid-setting', `Object ${i} (instanced): attributes.${key}[${j}] ${entryProblem(entries[j], shape)}`)
                        .withOriginal('scene', [`objects[${i}]`, 'attributes']).add();
                }
            }
            const sharedWith = scene.objects.findIndex((o, k) => k !== i
                && (isInstancedObject(o) ? o.prototype.material : o.material) === proto.material);
            if (sharedWith !== -1) {
                bag.error('invalid-setting', `Object ${i} (instanced): material '${proto.material}' carries per-instance attributes but is also used by object ${sharedWith} — an attribute-carrying batch's material must be exclusive (give the batch its own material)`)
                    .withOriginal('scene', [`objects[${i}]`, 'attributes']).add();
            }
        }
    }

    // Transmissive-on-thin warning
    for (let i = 0; i < scene.objects.length; i++) {
        const obj = scene.objects[i];
        const thinCase = isMeshObject(obj)
            ? (obj.closed === true ? null
                : 'an OPEN mesh (thin surface — declare `closed: true` on watertight geometry to give it an interior)')
            : isInstancedObject(obj)
                ? (batchNeedsInterior(obj, scene) ? null
                    : isMeshObject(obj.prototype)
                        ? 'an instanced OPEN mesh prototype (declare `closed: true` on watertight geometry to give its instances an interior)'
                        : `an instanced batch of zero-thickness '${obj.prototype.type}' (no interior to refract into)`)
                : PRIMITIVES[obj.type]?.thin === true
                    ? `a zero-thickness '${obj.type}'`
                    : null;
        if (thinCase === null) continue;
        const matName = isInstancedObject(obj) ? obj.prototype.material : obj.material;
        if (MATERIAL_MODELS[scene.materials[matName]?.model ?? '']?.capabilities.transmission) {
            bag.warning('invalid-setting', `Object ${i}: a transmissive material on ${thinCase} has no interior region — it will refract as η = 1`)
                .withOriginal('scene', [`objects[${i}]`, 'material']).add();
        }
    }

    // Placement validation for non-instanced objects
    for (let i = 0; i < scene.objects.length; i++) {
        const obj = scene.objects[i];
        if (isInstancedObject(obj)) continue;
        const t = obj.transform;
        if (!t) continue;
        for (const [field, value] of Object.entries(t)) {
            if (isGlslExpression(value) || (typeof value === 'object' && value !== null && !Array.isArray(value)
                && isGlslExpression((value as { angle?: unknown }).angle))) {
                bag.error('invalid-transform',
                    `Object ${i}: transform.${field} cannot be a GLSL expression — a spatially-varying `
                    + `transform is deformation, not a placement (fable-transforms §6.1)`)
                    .withOriginal('scene', [`objects[${i}]`, `transform.${field}`])
                    .add();
            }
        }
        if (t.position !== undefined) {
            const pos = isValueParam(t.position) ? t.position.default : t.position;
            if (pos !== undefined && !isVec3(pos)) {
                bag.error('invalid-transform', `Object ${i}: transform.position${isValueParam(t.position) ? ' default' : ''} must be a vec3 of finite numbers`)
                    .withOriginal('scene', [`objects[${i}]`, 'transform.position'])
                    .add();
            }
        }
        if (t.rotation !== undefined) {
            validateRotation(t.rotation, i, bag);
        }
        if (t.scale !== undefined) {
            validateScale(t.scale, i, bag);
        }
        if (isDrivenTransform(t) && isMeshObject(obj)) {
            const mat = scene.materials[obj.material];
            if (mat !== undefined && mat.sampleAsLight !== false && hasConstantNonzeroEmission(mat.emission)) {
                bag.error('invalid-transform',
                    `Object ${i}: a {param}-driven transform on a samplable MESH emitter is not supported — `
                    + `the light's world-space vertex/CDF tables are baked under constant placement (fable-mesh-lights §5). `
                    + `Set sampleAsLight: false to keep it path-traced only`)
                    .withOriginal('scene', [`objects[${i}]`, 'transform'])
                    .add();
            }
        }
        if (isDrivenTransform(t) && !('kind' in obj)
            && resolveBackend(obj.type, obj.backend) === 'analytic') {
            if (regionLightKind(obj.type) !== undefined) {
                const mat = scene.materials[obj.material];
                if (mat !== undefined && mat.sampleAsLight !== false && hasConstantNonzeroEmission(mat.emission)) {
                    bag.error('invalid-transform',
                        `Object ${i}: a {param}-driven transform on a samplable emitter is not supported — `
                        + `light geometry is compiled into the sampler/pdf/power-CDF as constants. `
                        + `Set sampleAsLight: false to keep it path-traced only, or wait for the `
                        + `Value<T> light-params batch (rigid-only)`)
                        .withOriginal('scene', [`objects[${i}]`, 'transform'])
                        .add();
                }
            }
        }
    }
}
