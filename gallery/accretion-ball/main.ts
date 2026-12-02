/**
 * Accretion ring in a crystal ball — gallery page.
 *
 * A progressive path trace (this repo's compiler + engine) of one extremal black hole
 * inside a glass ball, with a glowing ring of emissive medium around it. Mass and ring
 * tilt are live uniforms; dragging orbits the camera. While anything moves the trace
 * runs at reduced resolution, then returns to full size and converges.
 */
import { App } from '../../src/app/index.js';
import { withPose } from '../../src/authoring/strategy.js';

import { addBar, installHouseStyle, lookFromUrl, palette } from '../_gallery/house.js';
import { BALL_R, C, MASS, TILT, scene, strategy } from './scene.js';

const LOOK = lookFromUrl();
const P = palette(LOOK);
installHouseStyle(LOOK);

const css = document.createElement('style');
css.textContent = `
  [data-layout], #canvas-container { background: ${P.bg} !important; }
  #canvas-container { position: fixed !important; inset: 0; }
  .g-bar { z-index: 10; }
  .g-bar label { display: flex; align-items: center; gap: 8px; }
  .g-range { width: 130px; }
  @media (max-width: 640px) { .g-range { width: 100px; } }
`;
document.head.appendChild(css);

const params = new URLSearchParams(location.search);
const num = (k: string, d: number) => (params.has(k) ? Number(params.get(k)) : d);

// ── camera: spherical orbit about the ball ──────────────────────────────────
const target: [number, number, number] = [C[0], C[1] - 0.05, C[2]];
// Fit the ball across the narrower screen dimension (fov is vertical, 0.62 rad).
const aspect = window.innerWidth / window.innerHeight;
const fitDist = Math.max(5.6, (1.45 * BALL_R) / (Math.tan(0.31) * Math.min(aspect, 1)));
const cam = { az: num('az', 0.35), el: num('el', 0.12), dist: num('dist', fitDist) };
function pose(): { position: [number, number, number]; target: [number, number, number] } {
    const ce = Math.cos(cam.el);
    return {
        position: [target[0] + cam.dist * ce * Math.sin(cam.az), target[1] + cam.dist * Math.sin(cam.el), target[2] + cam.dist * ce * Math.cos(cam.az)],
        target,
    };
}

const dark = LOOK === 'dark';
// The dark look: a dim warm-grey studio instead of paper.
if (dark) {
    scene.environment = { ...scene.environment, intensity: 0.022 } as typeof scene.environment;
    scene.materials.floor = { model: 'lambert', albedo: [0.62, 0.6, 0.57] };
}
// Exposure puts the paper environment at the site's paper colour (#F7F5F0) under ACES.
const view = { tonemap: { type: 'aces', exposure: num('exposure', dark ? 1.4 : 2.4) } };
const p0 = pose();
const posed = withPose({ ...strategy, view }, p0.position, p0.target);

async function main(): Promise<void> {
    const app = App.create(document.body, { layout: 'fullscreen' });
    await app.initialize({
        scene,
        strategies: [posed],
        initialParameters: {
            'bh.mass': num('mass', MASS.default),
            'disk.tilt': num('tilt', TILT.default),
            // The ring's brightness is set per look so it reads against the backdrop.
            'disk.glow': num('glow', dark ? 16 : 60),
        },
    });

    // ── fast preview while anything moves ──────────────────────────────────
    const PREVIEW = 0.4;
    let previewing = false;
    let settleTimer = 0;
    const full = () => app.resize(window.innerWidth, window.innerHeight);
    const touch = () => {
        if (!previewing) {
            previewing = true;
            app.resize(Math.max(1, Math.round(window.innerWidth * PREVIEW)), Math.max(1, Math.round(window.innerHeight * PREVIEW)));
        }
        clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => { previewing = false; full(); }, 280);
    };
    const setPose = () => {
        const p = pose();
        app.setParameters({ 'camera.position': p.position, 'camera.target': p.target });
    };

    // ── orbit by drag, zoom by wheel / pinch ───────────────────────────────
    const canvas = app.getCanvas();
    canvas.style.touchAction = 'none';
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    canvas.addEventListener('pointerdown', (e) => {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        canvas.setPointerCapture(e.pointerId);
        if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            pinch = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        }
    });
    canvas.addEventListener('pointermove', (e) => {
        const last = pointers.get(e.pointerId);
        if (!last) return;
        if (pointers.size === 1) {
            cam.az -= (e.clientX - last.x) * 0.006;
            cam.el = Math.min(1.35, Math.max(-0.05, cam.el + (e.clientY - last.y) * 0.006));
        }
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
            if (pinch > 0) cam.dist = Math.min(14, Math.max(2.4, cam.dist * (pinch / d)));
            pinch = d;
        }
        touch();
        setPose();
    });
    const up = (e: PointerEvent) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinch = 0; };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        cam.dist = Math.min(14, Math.max(2.4, cam.dist * Math.exp(e.deltaY * 0.001)));
        touch();
        setPose();
    }, { passive: false });

    // ── the pill bar: mass and tilt ────────────────────────────────────────
    const bar = addBar();
    const slider = (label: string, def: { param: string; min: number; max: number }, value: number) => {
        const wrap = document.createElement('label');
        const l = document.createElement('span');
        l.className = 'g-label';
        l.textContent = label;
        const r = document.createElement('input');
        r.type = 'range';
        r.className = 'g-range';
        r.min = String(def.min); r.max = String(def.max); r.step = '0.001'; r.value = String(value);
        r.addEventListener('input', () => { touch(); app.setParameter(def.param, Number(r.value)); });
        wrap.append(l, r);
        bar.appendChild(wrap);
    };
    slider('mass', MASS, num('mass', MASS.default));
    const sep = document.createElement('div');
    sep.className = 'g-sep';
    bar.appendChild(sep);
    slider('tilt', TILT, num('tilt', TILT.default));

    window.addEventListener('resize', () => { if (!previewing) full(); });
    full();
    setPose();
    app.start();
    (window as unknown as Record<string, unknown>).app = app;
}

main();
