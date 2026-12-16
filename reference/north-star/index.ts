// These are hand-authored comparisons for precisely the named witness pairs.
// Assembly is just concatenation, with no compiler feature selection or lowering.
import common from './common.glsl?raw';
import film from './film.glsl?raw';
import minimal from './analytic-minimal.glsl?raw';
import room from './room.glsl?raw';
import cornell from './cornell-area.glsl?raw';
import fog from './fog-area.glsl?raw';

function target(scene: string, strategy: string, ...parts: string[]) {
    const fragment = [common, ...parts, film].map(s => s.trim()).join('\n\n') + '\n';
    return { scene, strategy, fragment };
}

export const northStars = [
    target('analytic-minimal', 'pathtracer', minimal),
    target('cornell-area', 'pt-mis', room, cornell),
    target('fog-area', 'pt-mis', room, fog),
];
