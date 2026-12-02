const MAX_SINGLE_SCATTER_ALBEDO = 0.999999;
const MAX_ANISOTROPY = 0.99;
function similarityFromColor(color) {
  return 4.09712 + 4.20863 * color - Math.sqrt(9.59217 + 41.6808 * color + 17.7126 * color * color);
}
function alphaFromColor(color, g) {
  const s2 = similarityFromColor(color) ** 2;
  const alpha = (1 - s2) / (1 - g * s2);
  return Math.min(Math.max(alpha, 0), MAX_SINGLE_SCATTER_ALBEDO);
}
function subsurfaceMedium(spec) {
  const g = spec.anisotropy ?? 0;
  if (!Number.isFinite(g) || Math.abs(g) > MAX_ANISOTROPY) {
    throw new Error(
      `subsurfaceMedium: anisotropy ${g} is outside ±${MAX_ANISOTROPY} — the Henyey–Greenstein phase function divides by a term that vanishes at |g| = 1 and NaN-poisons the frame, so the Validator caps it there too (docs/fable-subsurface.md §7)`
    );
  }
  const radius = typeof spec.radius === "number" ? [spec.radius, spec.radius, spec.radius] : spec.radius;
  const sigma_s = [0, 0, 0];
  const sigma_a = [0, 0, 0];
  const channel = ["red", "green", "blue"];
  for (let c = 0; c < 3; c++) {
    const color = spec.color[c];
    if (!Number.isFinite(color) || color < 0 || color > 1) {
      throw new Error(
        `subsurfaceMedium: color.${channel[c]} = ${color} is outside [0, 1] — it is a reflection albedo (the fraction of light the medium sends back), not a radiance, so values above 1 would ask for a medium that creates energy`
      );
    }
    const r = radius[c];
    if (!Number.isFinite(r) || r <= 0) {
      throw new Error(
        `subsurfaceMedium: radius.${channel[c]} = ${r} must be finite and > 0 — it is a mean free path in scene units and σ_t = 1/radius, so zero means infinitely dense and has no meaning as authored input`
      );
    }
    const sigma_t = 1 / r;
    const alpha = alphaFromColor(color, g);
    sigma_s[c] = alpha * sigma_t;
    sigma_a[c] = (1 - alpha) * sigma_t;
  }
  return { sigma_s, sigma_a, phase_g: g };
}
export {
  subsurfaceMedium as s
};
