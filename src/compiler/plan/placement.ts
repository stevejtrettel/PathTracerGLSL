// compiler/plan/placement.ts
// Placement lowering for Euclidean and curved-space primitives and meshes,
// driven uniform pairs, march bounds, and world-radius estimation.

import { AMBIENT_SPACES, framePoint, frameTangent, intrinsicFrame } from '../../components/ambient/index.js';
import type {
    PrimitiveObject,
    SceneDescription,
    MeshObject,
    Vec3,
    Transform,
    ParameterMetadata,
} from '../types.js';
import { isValueParam } from '../types.js';
import type { AuthoredParamSpec } from '../../components/descriptors.js';
import {
    primitive,
    primitiveBounds,
    marchBoundFor,
    resolvePrimitiveValues,
    canonicalizePrimitiveParameters,
    classifyPlacement,
    foldPlacementIntoParameters,
    derivedFold,
} from '../../components/geometry/index.js';
import {
    IDENTITY_QUAT,
    isDrivenTransform,
    isIdentityRotation,
    isIdentityTranslation,
    quatFromAxisAngle,
    quatNormalize,
    rigidInverse,
    similarityFromTransform,
    quaternionProblem,
    type Quat,
    type Vec3Tuple,
} from '../../components/geometry/similarity.js';
import type {
    ScenePrimitiveObject,
    SceneMesh,
    DrivenPlacement,
    PlannedPlacement,
    PlannedFrame,
} from './types.js';
import { meshScaleLimit, primitiveScaleLimit, type ScaleLimit } from '../analyze/intrinsicScale.js';
import { meshExtent, meshChartScale } from '../../components/intersection/mesh/mesh.js';
import { type FrameDemand, keepsLocalFrame, materialReadsLocal, materialReadsUv } from './dataTenants.js';

/** Authored TRS -> the canonical Similarity. */
export const placementOf = similarityFromTransform;

/** Light records need world coordinates even when intersection retains a local frame. */
export function emitterParameters({ type, parameters, intrinsicPose, placement }: ScenePrimitiveObject) {
    if (!intrinsicPose) {
        return placement && !('kind' in placement)
            ? foldPlacementIntoParameters(type, parameters, placement) : parameters;
    }
    const center = parameters.center as number[];
    const world = { ...parameters };
    world.center = framePoint(intrinsicPose, center);
    for (const row of primitive(type).params) {
        if (row.kind === 'direction') world[row.name] = frameTangent(intrinsicPose, center, parameters[row.name] as Vec3);
    }
    return world;
}

export function embedPoints(
    scene: SceneDescription,
    values: Record<string, unknown>,
    rows: readonly AuthoredParamSpec[],
): void {
    const embed = AMBIENT_SPACES[scene.ambientSpace.type]?.embedPoint;
    if (embed) {
        for (const row of rows) {
            if (row.kind === 'point') values[row.name] = embed(values[row.name] as Vec3);
        }
    }
}

/** Bound and field share the same local frame. */
export function planMarchBound(
    scene: SceneDescription,
    type: string,
    values: ScenePrimitiveObject['parameters'],
    liveScale = false,
) {
    const bound = marchBoundFor(type, scene.ambientSpace.type);
    if (bound === 'self' || bound === 'unbounded') return bound;
    const local = 'staticValues' in bound
        ? (liveScale ? 'unbounded' : bound.staticValues(values))
        : bound.values(values);
    if (local === 'unbounded') return local;
    const target = primitive(bound.type);
    const parameters = resolvePrimitiveValues(target, local);
    if (!liveScale) embedPoints(scene, parameters, target.params);
    return { type: bound.type, parameters };
}

/** Canonical placement decision serving both material and direct shader readers. */
export function planPrimitive(
    scene: SceneDescription,
    obj: PrimitiveObject,
    index: number,
    materialId: number,
    backend: 'analytic' | 'sdf',
    shader: FrameDemand = {},
): ScenePrimitiveObject {
    const { type, name, transform } = obj;
    const base = { index, materialId, type, name };
    const ambient = scene.ambientSpace.type;
    if (ambient !== 'euclidean') {
        const d = primitive(type);
        const limit = isValueParam(transform?.scale) ? primitiveScaleLimit(ambient, obj) : undefined;
        const { frame, scale } = planFrame(ambient, transform, index, limit);
        const local = canonicalizePrimitiveParameters(type, obj.parameters);
        const parameters = scale === 1 ? local : derivedFold(d, local, {
            scale, rotation: IDENTITY_QUAT, translation: [0, 0, 0],
        });
        const march = backend === 'sdf' || d.intrinsicSdfOnly;
        const marchBound = march ? planMarchBound(scene, type, parameters, frame?.liveScale) : undefined;
        if (!frame?.liveScale) embedPoints(scene, parameters, d.params);
        let pose = frame;
        if (pose && !pose.live && type === 'sphere' && !shader.uv && !shader.local
            && !materialReadsUv(obj.material, scene) && !materialReadsLocal(obj.material, scene)) {
            parameters.center = framePoint(pose, parameters.center as number[]);
            pose = undefined;
        }
        return { ...base, intersect: march ? 'march' : 'closed-form',
            parameters, marchBound, ...(pose ? { intrinsicPose: pose } : {}) };
    }
    const driven = isDrivenTransform(transform);
    const retain = !driven && keepsLocalFrame(obj, scene, shader);
    if (backend === 'sdf') {
        const local = resolveSDFPlacement(type, obj.parameters, transform, index, retain);
        return { ...base, intersect: 'march', ...local, marchBound: planMarchBound(scene, type, local.parameters) };
    }
    if (driven || retain) {
        return { ...base, intersect: 'closed-form', parameters: canonicalizePrimitiveParameters(type, obj.parameters),
            placement: driven ? buildDrivenPlacement(transform!, index) : placementOf(transform) };
    }
    const { parameters, residual } = classifyPlacement(type, obj.parameters, placementOf(transform));
    const identity = isIdentityRotation(residual.rotation) && residual.scale === 1 && isIdentityTranslation(residual.translation);
    return { ...base, intersect: 'closed-form', parameters, ...(!identity ? { placement: residual } : {}) };
}

export function planMeshPlacement(obj: MeshObject, ambient: string, index: number): SceneMesh['placement'] {
    if (ambient === 'euclidean') {
        return isDrivenTransform(obj.transform) ? buildDrivenPlacement(obj.transform!, index) : placementOf(obj.transform);
    }
    const extent = meshExtent(obj.positions);
    const { frame, scale } = planFrame(ambient, obj.transform, index, meshScaleLimit(ambient, extent), extent);
    return { kind: 'chart', frame, scale, radius: extent * scale };
}

type FieldReader<T> = (params: Record<string, unknown>) => T;

function placementReaders(transform: Transform, index: number, curved?: { limit?: ScaleLimit }) {
    const paths: string[] = [];
    const parameters: Record<string, ParameterMetadata> = {};
    let warned = false;
    const warnOnce = (msg: string) => {
        if (!warned) { warned = true; console.warn(`driven placement (object ${index}): ${msg}`); }
    };
    const label = (path: string) => path.split('.').pop() ?? path;

    let readPosition: FieldReader<Vec3Tuple>;
    const pos = transform.position;
    if (isValueParam(pos)) {
        const def = (pos.default ?? [0, 0, 0]) as Vec3Tuple;
        paths.push(pos.param);
        parameters[pos.param] = { type: 'vec3', default: def, name: label(pos.param), group: 'Placement', triggersReset: true };
        readPosition = (p) => {
            const v = p[pos.param] as number[] | undefined;
            return Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? (v as Vec3Tuple) : def;
        };
    } else {
        const c = (pos ?? [0, 0, 0]) as Vec3Tuple;
        readPosition = () => c;
    }

    let readRotation: FieldReader<Quat>;
    const rot = transform.rotation;
    const safeQuat = (q: number[] | undefined, fallback: Quat): Quat => {
        const problem = quaternionProblem(q);
        if (problem === 'not-four-finite-numbers') return fallback;
        if (problem === 'degenerate') { warnOnce('degenerate quaternion — using identity'); return IDENTITY_QUAT; }
        return quatNormalize(q as Quat);
    };
    if (rot === undefined) {
        readRotation = () => IDENTITY_QUAT;
    } else if (isValueParam(rot)) {
        const def = safeQuat(rot.default as number[] | undefined, IDENTITY_QUAT);
        paths.push(rot.param);
        parameters[rot.param] = { type: 'vec4', default: def, name: label(rot.param), group: 'Placement', triggersReset: true };
        readRotation = (p) => safeQuat(p[rot.param] as number[] | undefined, def);
    } else if (Array.isArray(rot)) {
        const c = quatNormalize(rot);
        readRotation = () => c;
    } else {
        const axis = rot.axis as Vec3Tuple;
        const angle = rot.angle;
        if (isValueParam(angle)) {
            const def = typeof angle.default === 'number' && Number.isFinite(angle.default) ? angle.default : 0;
            paths.push(angle.param);
            parameters[angle.param] = {
                type: 'float', default: def, name: label(angle.param), group: 'Placement', triggersReset: true,
                ...(angle.min !== undefined && angle.max !== undefined ? { range: [angle.min, angle.max] as [number, number] } : {}),
            };
            readRotation = (p) => {
                const a = p[angle.param];
                return quatFromAxisAngle(axis, typeof a === 'number' && Number.isFinite(a) ? a : def);
            };
        } else {
            const c = quatFromAxisAngle(axis, angle);
            readRotation = () => c;
        }
    }

    let readScale: FieldReader<number>;
    const scl = transform.scale;
    if (isValueParam(scl)) {
        const floor = scl.min !== undefined && scl.min > 0 ? scl.min : 1e-6;
        const def = typeof scl.default === 'number' && scl.default > 0 ? scl.default : 1;
        const ceiling = curved ? Math.min(scl.max ?? Infinity,
            Math.max(def, (curved.limit?.below ?? Infinity) * (1 - 1e-6))) : Infinity;
        paths.push(scl.param);
        parameters[scl.param] = {
            type: 'float', default: def, name: label(scl.param), group: 'Placement', triggersReset: true,
            ...(scl.min !== undefined && scl.max !== undefined ? { range: [scl.min, Math.min(scl.max, ceiling)] as [number, number] } : {}),
        };
        readScale = (p) => {
            const s = p[scl.param];
            if (typeof s !== 'number' || !Number.isFinite(s) || s < floor) {
                if (typeof s === 'number') warnOnce(`scale ${s} clamped to ${floor} (must stay > 0)`);
                return typeof s === 'number' && Number.isFinite(s) ? floor : def;
            }
            if (s > ceiling) {
                warnOnce(`scale ${s} clamped to ${ceiling}`);
                return ceiling;
            }
            return s;
        };
    } else {
        const c = (scl ?? 1) as number;
        readScale = () => c;
    }

    return { readPosition, readRotation, readScale, paths, parameters };
}

function planFrame(ambient: string, transform: Transform | undefined, index: number, limit: ScaleLimit, extent: number): { frame: PlannedFrame; scale: number };
function planFrame(ambient: string, transform: Transform | undefined, index: number, limit?: ScaleLimit): { frame?: PlannedFrame; scale: number };
function planFrame(ambient: string, transform: Transform | undefined, index: number, limit?: ScaleLimit, extent?: number) {
    const space = AMBIENT_SPACES[ambient];
    const localSize = (s: number) => extent === undefined ? s : meshChartScale(ambient, extent, s);
    if (!transform || !isDrivenTransform(transform)) {
        const { translation, rotation, scale } = placementOf(transform);
        const placed = extent !== undefined || !isIdentityTranslation(translation) || !isIdentityRotation(rotation);
        return { frame: placed ? intrinsicFrame(space, translation, rotation) : undefined, scale: localSize(scale) };
    }

    const readers = placementReaders(transform, index, { limit });
    const { readPosition, readRotation } = readers;
    const readScale = (p: Record<string, unknown>) => localSize(readers.readScale(p));
    const liveScale = isValueParam(transform.scale);
    const evaluate = (p: Record<string, unknown>) => intrinsicFrame(space, readPosition(p), readRotation(p));
    const codec = space.liveFrame!;
    const basis = (p: Record<string, unknown>) => codec.packBasis(evaluate(p), readScale(p), liveScale);
    const anchor = (p: Record<string, unknown>) => codec.packAnchor(evaluate(p), readScale(p), liveScale);
    const live = uniformPair(index, readers, basis, anchor);
    return { frame: { ...evaluate({}), live, liveScale }, scale: liveScale ? 1 : readScale({}) };
}

export function buildDrivenPlacement(transform: Transform, index: number): DrivenPlacement {
    const readers = placementReaders(transform, index);
    const { readPosition, readRotation, readScale } = readers;
    const evalQ = (p: Record<string, unknown>): number[] => rigidInverse({ rotation: readRotation(p), translation: readPosition(p), scale: readScale(p) }).q;
    const evalTS = (p: Record<string, unknown>): number[] => rigidInverse({ rotation: readRotation(p), translation: readPosition(p), scale: readScale(p) }).ts;

    return uniformPair(index, readers, evalQ, evalTS);
}

function uniformPair(
    index: number,
    { paths, parameters }: ReturnType<typeof placementReaders>,
    evalQ: FieldReader<number[]>,
    evalTS: FieldReader<number[]>,
): DrivenPlacement {
    const uniformQ = `u_object${index}PlacementQ`;
    const uniformTS = `u_object${index}PlacementTS`;
    return {
        kind: 'driven',
        uniformQ,
        uniformTS,
        uniforms: [
            { name: uniformQ, type: 'vec4', parameterPath: paths[0], parameterPaths: paths, default: evalQ({}), compute: evalQ },
            { name: uniformTS, type: 'vec4', parameterPath: paths[0], parameterPaths: paths, default: evalTS({}), compute: evalTS },
        ],
        parameters,
    };
}

export function resolveSDFPlacement(
    type: string,
    rawParameters: Record<string, number | number[]>,
    transform: Transform | undefined,
    index: number,
    retainFrame = false,
): { parameters: Record<string, number | number[]>; placement: PlannedPlacement } {
    if (isDrivenTransform(transform)) {
        return { parameters: canonicalizePrimitiveParameters(type, rawParameters), placement: buildDrivenPlacement(transform!, index) };
    }

    const placement = placementOf(transform);
    if (retainFrame) {
        const parameters = canonicalizePrimitiveParameters(type, rawParameters);
        return {
            parameters: placement.scale === 1 ? parameters : derivedFold(primitive(type), parameters,
                { scale: placement.scale, rotation: IDENTITY_QUAT, translation: [0, 0, 0] }),
            placement: { ...placement, scale: 1 },
        };
    }

    const classified = classifyPlacement(type, rawParameters, placement);
    return { parameters: classified.parameters, placement: classified.residual };
}

/** Bounding-sphere radius (about the world origin) of the scene's boundable geometry. */
export function sceneWorldRadius(analytic: ScenePrimitiveObject[], meshes: SceneMesh[]): number {
    let r = 0;
    let any = false;
    for (const o of analytic) {
        if (o.placement !== undefined) continue;
        const b = primitiveBounds(o.type, o.parameters) ?? undefined;
        if (b === undefined) continue;
        r = Math.max(r, Math.hypot(
            Math.max(Math.abs(b.min[0]), Math.abs(b.max[0])),
            Math.max(Math.abs(b.min[1]), Math.abs(b.max[1])),
            Math.max(Math.abs(b.min[2]), Math.abs(b.max[2])),
        ));
        any = true;
    }
    for (const m of meshes) {
        if (m.localBox === undefined || 'kind' in m.placement) continue;
        const g = m.placement;
        const half = Math.hypot(
            (m.localBox.max[0] - m.localBox.min[0]) / 2,
            (m.localBox.max[1] - m.localBox.min[1]) / 2,
            (m.localBox.max[2] - m.localBox.min[2]) / 2,
        );
        const center = Math.hypot(
            (m.localBox.max[0] + m.localBox.min[0]) / 2,
            (m.localBox.max[1] + m.localBox.min[1]) / 2,
            (m.localBox.max[2] + m.localBox.min[2]) / 2,
        );
        r = Math.max(r, Math.hypot(g.translation[0], g.translation[1], g.translation[2]) + g.scale * (half + center));
        any = true;
    }
    return any ? Math.max(r, 1e-3) : 10;
}
