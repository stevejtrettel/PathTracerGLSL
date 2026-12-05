/**
 * House style for gallery demos (stevejtrettel.site), adapted from the pilot in
 * elliptic-curve-viz/demos/_gallery/house.ts (via lightfall). The site's palette and type, a
 * title block, one pill bar for controls, and OKLCH inks. This copy has no three.js:
 * the path tracer draws everything, so only the CSS, title, bar and inks remain.
 */

export type Look = "paper" | "dark";

export const lookFromUrl = (): Look =>
  new URLSearchParams(location.search).get("look") === "dark" ? "dark" : "paper";

const PALETTE = {
  paper: { bg: "#f7f5f0", ink: "#2c2c2c", secondary: "#6b6b6b", accent: "#3d5a80", border: "#ddd9d2", card: "rgba(247,245,240,0.8)", onAccent: "#fff" },
  dark: { bg: "#1e1d1b", ink: "#d5d3cf", secondary: "#9a9894", accent: "#7a9abb", border: "#383735", card: "rgba(30,29,27,0.72)", onAccent: "#1e1d1b" },
};

export const palette = (look: Look) => PALETTE[look];

/** Fonts, base CSS, and the shared component classes (.g-title, .g-bar, .g-chip, …). */
export function installHouseStyle(look: Look): void {
  const p = palette(look);
  const fonts = document.createElement("link");
  fonts.rel = "stylesheet";
  fonts.href = "https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,400;0,500;1,400&family=IBM+Plex+Sans:wght@400;500&display=swap";
  document.head.appendChild(fonts);

  const css = document.createElement("style");
  css.textContent = `
    body { margin: 0; overflow: hidden; background: ${p.bg}; }
    .g-title { position: fixed; left: 28px; top: 24px; color: ${p.ink}; pointer-events: none; }
    .g-title h1 { margin: 0; font: 500 22px/1.2 'EB Garamond', Georgia, serif; letter-spacing: 0.01em; }
    .g-title p { margin: 4px 0 0; font: italic 16px/1.35 'EB Garamond', Georgia, serif; color: ${p.secondary}; max-width: 32ch; }
    .g-card { background: ${p.card}; backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); border: 1px solid ${p.border}; }
    .g-bar { position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%);
      display: flex; align-items: center; gap: 14px; padding: 8px 14px; border-radius: 999px;
      font: 400 13px/1 'IBM Plex Sans', 'Helvetica Neue', sans-serif; color: ${p.ink}; }
    .g-chip { border: 0; background: none; font: inherit; color: ${p.secondary}; padding: 6px 10px; border-radius: 999px; cursor: pointer; }
    .g-chip.on { color: ${p.onAccent}; background: ${p.accent}; }
    .g-sep { width: 1px; height: 18px; background: ${p.border}; }
    .g-play { width: 28px; height: 28px; border-radius: 50%; border: 1px solid ${p.border}; background: none; color: ${p.ink}; cursor: pointer; font-size: 11px; }
    .g-range { -webkit-appearance: none; appearance: none; width: 160px; height: 2px; background: ${p.border}; outline: none; }
    .g-range::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 14px; border-radius: 50%; background: ${p.accent}; cursor: pointer; }
    .g-label { color: ${p.secondary}; font-size: 12px; }
    .g-readout { font: italic 17px/1.3 'EB Garamond', Georgia, serif; color: ${p.ink}; }
    @media (max-width: 640px) {
      .g-bar { flex-wrap: wrap; justify-content: center; border-radius: 16px; width: calc(100% - 32px); box-sizing: border-box; bottom: 16px; }
      .g-title { left: 16px; top: 16px; } }
  `;
  document.head.appendChild(css);
}

export function addTitle(title: string, caption: string): void {
  const el = document.createElement("div");
  el.className = "g-title";
  const h = document.createElement("h1");
  h.textContent = title;
  const c = document.createElement("p");
  c.textContent = caption;
  el.append(h, c);
  document.body.appendChild(el);
}

/** The bottom pill bar; append controls to it. */
export function addBar(): HTMLDivElement {
  const bar = document.createElement("div");
  bar.className = "g-bar g-card";
  document.body.appendChild(bar);
  return bar;
}

/** A pill toggle chip. */
export function chip(bar: HTMLElement, label: string, on: boolean, onClick: (btn: HTMLButtonElement) => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = "g-chip" + (on ? " on" : "");
  b.textContent = label;
  b.addEventListener("click", () => onClick(b));
  bar.appendChild(b);
  return b;
}

export function sep(bar: HTMLElement): HTMLDivElement {
  const s = document.createElement("div");
  s.className = "g-sep";
  bar.appendChild(s);
  return s;
}

/** OKLCH → linear sRGB triple (clamped), as plain numbers. */
export function oklchLinear(L: number, C: number, h: number): [number, number, number] {
  const hr = (h * Math.PI) / 180;
  const a = C * Math.cos(hr), b = C * Math.sin(hr);
  return oklabLinear(L, a, b);
}

/** OKLab → linear sRGB triple (clamped). */
export function oklabLinear(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  return [
    clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

export const oklchCss = (L: number, C: number, h: number): string => `oklch(${L} ${C} ${h})`;

