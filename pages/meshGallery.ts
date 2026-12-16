import type { Vec3 } from '../src/compiler/types.js';
import { galleryMesh, meshStudio, models } from '../demos/meshGallery.js';

type Model = keyof typeof models;

const positions: Record<string, Vec3> = {
    origin: [0, 0, 0], left: [-0.2, 0, 0], right: [0.2, 0, 0], back: [0, 0, -0.45],
};

export function galleryControls(query: URLSearchParams) {
    const controls = document.querySelector<HTMLFieldSetElement>('#gallery')!;
    const model = controls.querySelector<HTMLSelectElement>('#model')!;
    const radius = controls.querySelector<HTMLSelectElement>('#radius')!;
    const position = controls.querySelector<HTMLSelectElement>('#position')!;
    const turn = controls.querySelector<HTMLSelectElement>('#turn')!;
    const settings = [radius, position, turn];
    const file = controls.querySelector<HTMLInputElement>('#obj')!;
    const error = controls.querySelector<HTMLElement>('[role=alert]')!;
    const credit = document.querySelector<HTMLElement>('#credit')!;
    for (const [id, entry] of Object.entries(models)) model.add(new Option(entry.title, id));
    if (query.has('model') && Object.hasOwn(models, query.get('model')!)) model.value = query.get('model')!;
    for (const select of settings) {
        const value = query.get(select.id);
        if (value && Array.from(select.options).some(option => option.value === value)) select.value = value;
    }
    let current = model.value;
    let previous = settings.map(select => select.value);
    let mesh = galleryMesh(models[current as Model].obj);
    let local: typeof mesh | undefined;
    controls.hidden = false;

    function values(next: typeof mesh) {
        return {
            'model.position': positions[position.value],
            'model.turn': Number(turn.value) * Math.PI / 180,
            'model.scale': Number(next.transform!.scale) * Number(radius.value),
        };
    }

    function scenes(next: typeof mesh) {
        const initial = values(next);
        return meshStudio({ ...next, transform: {
            position: { param: 'model.position', default: initial['model.position'] },
            rotation: { axis: [0, 1, 0], angle: { param: 'model.turn', default: initial['model.turn'] } },
            scale: { param: 'model.scale', default: initial['model.scale'],
                min: 0.24 * Number(next.transform!.scale), max: 0.60 * Number(next.transform!.scale) },
        } });
    }

    function describe() {
        credit.hidden = current !== 'bunny';
        controls.querySelector('#triangles')!.textContent = (mesh.indices.length / 3).toLocaleString() + ' triangles';
        document.querySelector('#description')!.textContent =
            `The farthest vertex is ${radius.value} units from the centre in all three spaces. OBJ files stay in this browser.`;
    }
    describe();

    function connect(apply: (params: ReturnType<typeof values>, makeScene?: ReturnType<typeof meshStudio>) => Promise<void>) {
        controls.disabled = false;
        async function update(upload?: File) {
            controls.disabled = true;
            error.textContent = '';
            try {
                const id = upload ? 'local' : model.value;
                const next = upload ? galleryMesh(await upload.text()) : id === current ? mesh
                    : id === 'local' ? local! : galleryMesh(models[id as Model].obj);
                await apply(values(next), next === mesh ? undefined : scenes(next));
                if (upload) {
                    local = next;
                    model.querySelector('option[value=local]')?.remove();
                    model.add(new Option(upload.name, 'local'));
                    model.value = 'local';
                }
                current = id;
                previous = settings.map(select => select.value);
                mesh = next;
                describe();
                const url = new URL(location.href);
                if (id === 'local') url.searchParams.delete('model');
                else url.searchParams.set('model', id);
                for (const select of settings) url.searchParams.set(select.id, select.value);
                history.replaceState(null, '', url);
            } catch (cause) {
                model.value = current;
                settings.forEach((select, i) => { select.value = previous[i]; });
                error.textContent = cause instanceof Error ? cause.message : String(cause);
            } finally {
                controls.disabled = false;
            }
        }
        for (const select of [model, ...settings]) select.onchange = () => void update();
        controls.querySelector<HTMLButtonElement>('#openObj')!.onclick = () => file.click();
        file.onchange = () => {
            const obj = file.files?.[0];
            if (obj) void update(obj);
            file.value = '';
        };
    }
    return {
        makeScene: scenes(mesh), connect,
        defaultFov() {
            const centered = Number(radius.value) >= 0.6 ? 80 : Number(radius.value) <= 0.24 ? 45 : 64;
            return positions[position.value][0] === 0 ? centered : centered + 22;
        },
    };
}
export { meshCamera } from '../demos/meshGallery.js';
