// A deterministic camera walk. Shading chooses *where* to probe. The bindings
// choose what those probes do. No probe ever re-enters the camera walk.
import type { ProgramDescription } from '../../../../compiler/plan/types.js';
import type { FeatureContribution } from '../../../../compiler/generate/features/types.js';
import type { ShaderBlock } from '../../../../compiler/generate/ShaderIR.js';
import { formatVec3, formatVec4 } from '../../../glsl-format.js';
import { shadingBlock } from '../../../shading/index.js';
import glass from './glass.glsl?raw';
import shadow from './shadow.glsl?raw';

export function contributeOneShot(program: ProgramDescription): FeatureContribution {
    const { shaders, shadowTarget, reflection, glass: policy } = program.illustration!;
    const { shading, shaders: local, background } = program.measurement.illustration!;
    const miss = formatVec3(background);
    const requires = ['scene_intersect'];
    const blocks: ShaderBlock[] = [];
    if (program.materials.albedo) requires.push('surface_color');
    if (shadowTarget) {
        const target = shadowTarget.length === 4 ? formatVec4(shadowTarget) : formatVec3(shadowTarget);
        requires.push('scene_intersect_any');
        blocks.push(
            { origin: 'components/transport/integrators/oneShot/shadow.glsl', source: shadow },
            { origin: 'generated:shadow-probe', source: `bool shadow_probe(Hit hit) {
    return blocked_to(hit, ${target});
}` },
        );
    }

    // Dependencies precede callers. A first-hit shader can ask for a shadow, but
    // asking for another reflection would be a cycle, rejected during planning.
    for (const { id } of shaders) {
        if (id === shading && reflection) {
            let result: string;
            if (reflection.type === 'environment') {
                requires.push('environment_radiance');
                result = 'return environment_radiance(dir, hit.wl);';
            } else if (program.measurement.ambient === 'euclidean') {
                // Parallel transport is the identity, including the origin offset.
                result = `Hit other;
    if (!scene_intersect(ray_spawn(hit, dir), other)) return ${miss};
    return ${reflection.shading}_shade(other, -dir);`;
            } else {
                result = `Hit other;
    Ray probe = ray_spawn(hit, dir);
    if (!scene_intersect(probe, other)) return ${miss};
    return ${reflection.shading}_shade(other, -ray_tangent_at(probe, other.p));`;
            }
            blocks.push({ origin: 'generated:reflection-probe', source: `vec3 reflection_probe(Hit hit, Direction view) {
    Direction n = hit.frame.n;
    Direction dir = normalize(2.0 * ambient_dot(view, n, hit.p) * n - view);
    ${result}
}` });
        }
        blocks.push(shadingBlock(id, local));
    }

    if (policy) requires.push('material_of');
    if (policy?.maxCrossings) {
        requires.push('ior_of');
        blocks.push({ origin: 'components/transport/integrators/oneShot/glass.glsl', source: glass });
    }
    const isGlass = policy?.materialIds.map(id => `mat == ${id}`).join(' || ');
    const trace = policy?.maxCrossings ? `    for (int crossed = 0; crossed <= ${policy.maxCrossings}; ++crossed) {
        Hit hit;
        if (!scene_intersect(ray, hit)) return ${miss};
        int mat = material_of(hit.region_owner);
        if (!(${isGlass})) return ${shading}_shade(hit, -ray_tangent_at(ray, hit.p));
        if (crossed == ${policy.maxCrossings}) break;
        ray = ray_spawn(hit, glass_direction(hit, -ray_tangent_at(ray, hit.p)));
    }
    return ${miss};` : `    Hit hit;
    if (!scene_intersect(ray, hit)) return ${miss};${policy ? `
    int mat = material_of(hit.region_owner);
    if (${isGlass}) return ${miss};` : ''}
    return ${shading}_shade(hit, -ray_tangent_at(ray, hit.p));`;
    blocks.push({ origin: 'generated:one-shot', source: `vec3 transport_trace(Ray ray) {
${trace}
}` });
    return {
        feature: 'transport', blocks, defines: {}, uniforms: [], parameters: {}, textures: [],
        provides: [{ name: 'transport_trace', signature: 'vec3 transport_trace(Ray ray)' }],
        requires,
    };
}
