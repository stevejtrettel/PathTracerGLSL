import { geodesicTriangle, triangleCamera, triangleLeg } from '../demos/geodesicTriangle.js';
import { intrinsicShapes, shapesCamera } from '../demos/intrinsicShapes.js';
import { App } from '../src/app/App.js';
import { materialGallery, materialCamera } from '../demos/materialGallery.js';
import { texturedCornell, cornellBoxIn, cornellCamera, diskCornell, tintedCornell, fogCornell, beamCornell, pointSourceCornell } from '../demos/cornellComparison.js';

const status = document.querySelector<HTMLElement>('#status')!;
const views = document.querySelector<HTMLElement>('#views')!;
const distance = document.querySelector<HTMLInputElement>('#distance')!;
const fov = document.querySelector<HTMLInputElement>('#fov')!;
const pause = document.querySelector<HTMLButtonElement>('#pause')!;
const reset = document.querySelector<HTMLButtonElement>('#reset')!;
const methods = Array.from(document.querySelectorAll<HTMLButtonElement>('#methods button'));
const spaces = [
    ['hyperbolic', 'Hyperbolic', '−1'],
    ['euclidean', 'Euclidean', '0'],
    ['spherical', 'Spherical', '+1'],
] as const;

async function main() {
    const query = new URLSearchParams(location.search);
    const sceneId = query.get('scene');
    const galleryModule = sceneId === 'meshes' ? await import('./meshGallery.js') : undefined;
    const gallery = galleryModule?.galleryControls(query);
    const yaw = document.querySelector<HTMLInputElement>('#yaw')!;
    if (gallery) {
        document.title = document.querySelector('h1')!.textContent = 'Mesh gallery';
        document.querySelector<HTMLElement>('#orbit')!.hidden = false;
    }
    const materials = sceneId === 'materials';
    const disk = sceneId === 'disk';
    const tinted = sceneId === 'tinted';
    const fog = sceneId === 'fog';
    const beam = sceneId === 'beam';
    const source = sceneId === 'spot' || sceneId === 'point' ? sceneId : undefined;
    if (source) {
        document.title = document.querySelector('h1')!.textContent = source === 'spot' ? 'Spotlight in fog' : 'Point light and amber glass';
        document.querySelector('#description')!.textContent = source === 'spot'
            ? 'Each spotlight shines straight down with a 24° half-angle. Compare the width of the cone at the floor and the glow around the glass.'
            : 'The point light sits at the centre of the original spherical lamp. Compare the hard shadows and the brightness of the back wall.';
    }
    if (beam) {
        document.title = document.querySelector('h1')!.textContent = 'Soft beam in fog';
        document.querySelector('#description')!.textContent =
            'The aperture has radius 0.095 and emits within 16.6° of the normal at each point. Compare the shaft of light and its footprint on the floor.';
    }
    if (fog) {
        document.title = document.querySelector('h1')!.textContent = 'Cornell box in fog';
        document.querySelector('#description')!.textContent =
            'The lamp illuminates the fog around both spheres. Compare the back wall with the Amber glass view to see how much contrast the fog removes.';
    }
    if (tinted) {
        document.title = document.querySelector('h1')!.textContent = 'Cornell box with amber glass';
        document.querySelector('#description')!.textContent =
            'The right sphere absorbs more blue the farther light travels inside it. Look for the clear reflection of the ceiling lamp on the front of the glass.';
    }
    if (disk) {
        document.title = document.querySelector('h1')!.textContent = 'Cornell box with a disk light';
        document.querySelector('#description')!.textContent =
            'All three ceiling lights have the same intrinsic radius and radiance. Compare the edges of the shadows and the reflection in the silver sphere.';
    }
    const tiles = sceneId === 'tiles';
    if (materials || tiles) {
        document.title = document.querySelector('h1')!.textContent = materials ? 'Material gallery' : 'Tiled Cornell box';
        document.querySelector('#description')!.textContent = materials
            ? 'Top row · Banded paint, mirror and clear glass. Bottom row · Checker, rough copper and frosted glass. Look through the glass at the stripes on the back wall.'
            : 'The wall grid measures distances from each wall centre. The checkered block turns with its face charts. The amber bands run through the sphere in its own frame.';
    }
    const solids = sceneId === 'solids';
    const shapes = sceneId === 'shapes' || solids;
    const triangle = sceneId === 'triangle';
    const camera = galleryModule?.meshCamera ?? (materials ? materialCamera : triangle ? triangleCamera : shapes ? shapesCamera : cornellCamera);
    if (triangle) {
        document.title = document.querySelector('h1')!.textContent = 'Geodesic right triangle';
        document.querySelector('#description')!.textContent =
            `The ivory legs meet at a right angle and each measures ${triangleLeg} units. The gold edge is measured between the jade bead centres. It looks largest in spherical space, where its intrinsic length is shortest. The small coral bead marks the outside of its midpoint.`;
    }
    if (shapes) {
        document.title = document.querySelector('h1')!.textContent = solids ? 'Solids and disk' : 'Shapes and mesh';
        document.querySelector('#description')!.textContent = solids
            ? 'A prism, pyramid and rounded box share a disk. Above them are a cone, spherical shell and wedge.'
            : 'The gold diamond is the same triangle mesh in all three views. The ring, capsule, cylinder, box, tube, slab and back half-space use intrinsic distances.';
    }
    const panels = spaces.map(([type, label, curvature]) => {
        const entry = source ? pointSourceCornell(type, source)
            : beam ? beamCornell(type)
            : fog ? fogCornell(type)
            : tinted ? tintedCornell(type)
            : disk ? diskCornell(type)
            : materials ? materialGallery(type)
            : tiles ? texturedCornell(type)
            : triangle ? geodesicTriangle(type)
            : gallery ? gallery.makeScene(type)
            : shapes ? intrinsicShapes(type, solids) : cornellBoxIn(type);
        const { scene, strategies } = entry;
        const measure = 'closingLength' in entry ? ' · Gold edge ' + entry.closingLength.toFixed(4) : '';
        const figure = document.createElement('figure');
        const title = gallery ? label : `<a href="lab.html?scene=${scene.id}">${label} ↗</a>`;
        figure.innerHTML = `<figcaption>${title}<small>K = ${curvature}${measure}</small></figcaption>
            <canvas aria-label="${scene.name}"></canvas>`;
        views.append(figure);
        return { canvas: figure.querySelector('canvas')!, scene, strategies };
    });
    for (const button of methods) {
        button.hidden = !panels.every(p => p.strategies.some(s => s.id === button.dataset.id));
    }
    const apps = await Promise.all(panels.map(async ({ canvas, scene, strategies }) => {
        const app = new App(canvas);
        await app.initialize({ scene, strategies });
        return app;
    }));

    // One animation frame advances every panel by exactly one sample.
    let paused = false;
    let method = 'mis';
    let dirty = true;
    let size = 0;
    let loading = false;
    let defaultFov = gallery?.defaultFov() ?? Math.round(camera.fov * 180 / Math.PI);
    gallery?.connect(async (params, makeScene) => {
        loading = true;
        try {
            if (makeScene) {
                status.textContent = 'Building mesh…';
                await Promise.all(apps.map((app, i) => app.recompile(makeScene(spaces[i][0]).scene)));
            }
            for (const app of apps) app.setParameters(params);
            const nextFov = gallery.defaultFov();
            if (fov.valueAsNumber === defaultFov) fov.valueAsNumber = nextFov;
            defaultFov = nextFov;
            updateCamera();
        } finally {
            loading = false;
        }
    });
    function frame() {
        if (!loading && (dirty || (!paused && method !== 'normal'))) {
            for (const app of apps) app.renderFrame();
            dirty = false;
            const samples = method === 'normal' ? 'Normals' : apps[0].getSampleCount() + ' spp';
            status.textContent = `${size} × ${size} · ${samples}`;
        }
        requestAnimationFrame(frame);
    }

    function resize() {
        const width = panels[0].canvas.getBoundingClientRect().width;
        const next = Math.min(720, Math.round(width * devicePixelRatio));
        if (!next || next === size) return;
        size = next;
        for (const app of apps) app.resize(size, size);
        dirty = true;
    }
    function updateCamera() {
        document.querySelector<HTMLOutputElement>('output[for=distance]')!.value = distance.valueAsNumber.toFixed(2);
        document.querySelector<HTMLOutputElement>('output[for=fov]')!.value = fov.value + '°';
        const angle = yaw.valueAsNumber * Math.PI / 180;
        document.querySelector<HTMLOutputElement>('output[for=yaw]')!.value = yaw.value + '°';
        const r = distance.valueAsNumber;
        for (const app of apps) {
            app.setParameters({
                'camera.position': [r * Math.sin(angle), camera.position[1], r * Math.cos(angle)],
                'camera.fov': fov.valueAsNumber * Math.PI / 180,
            });
            app.clearAccumulation();
        }
        dirty = true;
    }
    function resetView() {
        yaw.valueAsNumber = 0;
        distance.valueAsNumber = camera.position[2];
        fov.valueAsNumber = defaultFov;
        updateCamera();
    }
    for (const button of methods) button.onclick = () => {
        method = button.dataset.id!;
        for (const app of apps) app.selectRendererByStrategy(method);
        for (const other of methods) other.setAttribute('aria-pressed', String(button === other));
        pause.disabled = method === 'normal';
        dirty = true;
    };
    pause.onclick = () => {
        paused = !paused;
        pause.textContent = paused ? 'Resume' : 'Pause';
    };
    yaw.oninput = updateCamera;
    distance.oninput = fov.oninput = updateCamera;
    reset.onclick = resetView;
    new ResizeObserver(resize).observe(views);
    resize();
    resetView();
    frame();
}

main().catch(error => {
    status.textContent = 'Could not render the comparison. ' + error.message;
    console.error(error);
});
