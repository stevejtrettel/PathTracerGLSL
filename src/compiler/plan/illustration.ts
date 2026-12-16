// Resolve a deliberately small GLSL language before choosing the scene queries to generate.
// The ordinary lowerer still specializes the assembled program and drops unreachable code.
import { shadingBlock, SHADING_MODELS } from '../../components/shading/index.js';
import { AMBIENT_SPACES } from '../../components/ambient/index.js';
import { modelTransmission } from '../../components/materials/index.js';
import type { IllustrationDescription, ReflectionProbe, SceneDescription, Vec3, Vec4 } from '../types.js';
import type { ScenePlan } from './types.js';
import type { FnDefNode } from '../lower/ast.js';
import { parseGlsl } from '../lower/parser.js';
import { collectCallsInStmt, PURE_BUILTINS } from '../lower/analysis.js';

const operations = { surface_color: 1, shadow_probe: 1, reflection_probe: 2, ambient_other_aim: 1 };
type Operation = keyof typeof operations;
const ambient = new Set([
    'ambient_log', 'ambient_dot', 'ambient_distance', 'ambient_direction_to', 'ambient_aim',
    'ambient_parallel_transport', 'ambient_geodesic', 'ambient_ray_tangent', 'ambient_frame',
]);

interface ShaderUse {
    id: string;
    functions: string[];
    calls: Operation[];
    readsUv?: true;
    readsLocal?: true;
}

function inspectShader(id: string, source: string, owners: Map<string, string>): ShaderUse {
    const entry = `${id}_shade`;
    const definitions = new Map<string, FnDefNode>();
    // Standalone inspection precedes assembly with the core type declarations.
    for (const fn of parseGlsl(source, id, ['Point', 'Direction', 'Frame', 'Hit', 'Aim']).items) {
        if (fn.kind !== 'fn_def') throw new Error(`${id}: shading files may only define functions (no macros or globals).`);
        if (definitions.has(fn.name)) throw new Error(`${id}: duplicate or overloaded function ${fn.name}.`);
        if (!fn.name.startsWith(id + '_') || Object.hasOwn(operations, fn.name) || ambient.has(fn.name)) {
            throw new Error(`${id}: name local helpers ${id}_… and leave operation names to the renderer (got ${fn.name}).`);
        }
        const owner = owners.get(fn.name);
        if (owner !== undefined) throw new Error(`Function '${fn.name}' is defined in both '${owner}' and '${id}'.`);
        owners.set(fn.name, id);
        definitions.set(fn.name, fn);
    }
    const fn = definitions.get(entry);
    if (!fn || fn.returnType !== 'vec3' || fn.returnArraySize || fn.params.length !== 2
        || fn.params[0].type !== 'Hit' || fn.params[1].type !== 'Direction'
        || fn.params.some(p => p.arraySize || p.qualifiers.some(q => q === 'out' || q === 'inout'))) {
        throw new Error(`Expected vec3 ${entry}(Hit hit, Direction view).`);
    }
    const functions = new Set<string>();
    const calls = new Set<Operation>();
    let readsUv = false, readsLocal = false;
    function visit(local: FnDefNode, path: string[]) {
        if (path.includes(local.name)) throw new Error(`Recursive shader: ${[...path, local.name].join(' → ')}.`);
        if (functions.has(local.name)) return;
        functions.add(local.name);
        const chain = [...path, local.name];
        for (const stmt of local.body) collectCallsInStmt(stmt, {
            member(name) {
                if (name === 'uv') readsUv = true;
                if (name === 'localP') readsLocal = true;
            },
            add(name, arity) {
                const helper = definitions.get(name);
                if (helper) return visit(helper, chain);
                if (PURE_BUILTINS.has(name) || ambient.has(name)) return;
                const where = [...chain, name].join(' → ');
                if (!Object.hasOwn(operations, name)) throw new Error(`${where}: unknown shading operation.`);
                const op = name as Operation;
                if (arity !== operations[op]) throw new Error(`${where} expects ${operations[op]} argument(s), got ${arity}.`);
                calls.add(op);
            },
        });
    }
    visit(fn, []);
    return { id, functions: [...functions], calls: [...calls], ...(readsUv ? { readsUv: true as const } : {}),
        ...(readsLocal ? { readsLocal: true as const } : {}) };
}

/** A readable link trace in dependency order. Also used by planning, so explanations
 *  and generation cannot disagree about which secondary shader or probes are live. */
export function explainShading(
    style: Pick<IllustrationDescription, 'shading' | 'shaders' | 'probes'>,
    registry: Readonly<Record<string, string>> = SHADING_MODELS,
): ShaderUse[] {
    const shaders: ShaderUse[] = [];
    const owners = new Map<string, string>();
    function visit(id: string, path: string[]) {
        const chain = [...path, id + '_shade'];
        if (path.includes(id + '_shade')) throw new Error(`Recursive probe: ${chain.join(' → ')}.`);
        const { source } = shadingBlock(id, style.shaders, registry);
        const shader = inspectShader(id, source, owners);
        for (const call of shader.calls) {
            const where = [...chain, call].join(' → ');
            if (call === 'shadow_probe' && style.probes?.shadow?.type !== 'hard') {
                throw new Error(`${where} requires probes.shadow of type 'hard'.`);
            }
            if (call === 'reflection_probe') {
                const reflection = style.probes?.reflection;
                if (reflection?.type === 'firstHit') visit(reflection.shading, [...chain, call]);
                else if (reflection?.type !== 'environment') throw new Error(`${where} requires probes.reflection of type 'firstHit' or 'environment'.`);
            }
        }
        shaders.push(shader);
    }
    visit(style.shading, []);
    return shaders;
}

export interface IllustrationPlan {
    shaders: ShaderUse[];
    shadowTarget: Vec3 | Vec4 | null;
    reflection: ReflectionProbe | null;
    glass: { materialIds: number[]; maxCrossings: number } | null;
    surfaceIds: number[];
}

export function planIllustration(style: IllustrationDescription, scene: SceneDescription, plan: ScenePlan): IllustrationPlan {
    const shaders = explainShading(style);
    const uses = (op: Operation) => shaders.some(s => s.calls.includes(op));
    if (uses('ambient_other_aim') && !AMBIENT_SPACES[scene.ambientSpace.type].aim.hasOther) {
        throw new Error(`ambient_other_aim requires a second connection. '${scene.ambientSpace.type}' has only one.`);
    }
    let shadowTarget: Vec3 | Vec4 | null = null;
    if (uses('shadow_probe')) {
        const i = style.probes!.shadow!.light;
        if (!Number.isInteger(i) || scene.lights[i]?.kind !== 'point') {
            throw new Error(`shadow_probe needs a point light at scene.lights[${i}].`);
        }
        // The roster starts with authored lights in scene order, already embedded.
        shadowTarget = plan.lights[i].values.position as Vec3 | Vec4;
    }
    const reflection = uses('reflection_probe') ? style.probes!.reflection! : null;
    if (uses('surface_color') && (style.surfaceColor ?? 'albedo') !== 'albedo') throw new Error('surface_color requires surfaceColor "albedo".');
    const surfaces = plan.boundaryMaterials;
    if (scene.ambientMedium !== undefined || surfaces.some(m => m.medium !== null || m.model === 'none')) {
        throw new Error('Illustration supports surfaces and dielectric interfaces only. Participating media and null boundaries require path tracing.');
    }
    const policy = style.interfaces?.dielectric;
    const transmitted = new Set(policy ? surfaces.filter(m => modelTransmission(m.model)).map(m => m.id) : []);
    const glass = policy && transmitted.size ? { materialIds: [...transmitted], maxCrossings: policy.maxCrossings } : null;
    // Only a first-hit probe can shade glass when the primary ray passes through it.
    const probeReadsColor = reflection?.type === 'firstHit' && shaders.some(s => s.id === reflection.shading && s.calls.includes('surface_color'));
    const surfaceIds = uses('surface_color') ? surfaces.filter(m => probeReadsColor || !transmitted.has(m.id)).map(m => m.id) : [];
    return { shaders, shadowTarget, reflection, glass, surfaceIds };
}
