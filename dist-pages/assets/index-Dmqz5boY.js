import "./modulepreload-polyfill-COaX8i6R.js";
import "./dataScenes-DNsx6O62.js";
import { w as withPose } from "./strategy-C92iY-bB.js";
import { r as rayleighStrategy, g as groundfogStrategy, a as glowblobsPtStrategy, b as glowblobsStrategy, f as fogblobsStrategy, c as fogcubeStrategy, d as cornellStrategy } from "./mediaScenes-D847J0wm.js";
import { f as fisheyeStrategy, c as cornellCylindricalStrategy, a as cornellEquirectStrategy, b as cornellOrthoStrategy, d as cornellThinlensStrategy } from "./cameraScenes-DlROsBZC.js";
import { s as submergedStrategy } from "./dielectricScenes-DWhD-Eif.js";
import { m as mistStrategy, a as marbleNoScatterStrategy, b as marbleStrategy } from "./demoScenes-CtQwhY4C.js";
import { t as tonemapStrategies } from "./tonemapScenes-Kr5ysglN.js";
import { c as cylinderStrategy } from "./cylinderScene-7dV2aeVc.js";
import { s as sdfFieldTableStrategy } from "./sdfFieldScene-DvTHLGAm.js";
import { s as sdfKnotStrategy } from "./sdfKnotScene-C0RDuPcz.js";
import { s as sdfShapesPtStrategy, a as sdfShapesStrategy } from "./sdfShapesScene-y2hSRLF5.js";
import { f as fractalsStrategy } from "./fractalsScene-C0GBWP1z.js";
import { c as customFieldsStrategy } from "./customFieldsScene-Dbdx9QwB.js";
import { g as glassLabStrategies } from "./glassLabScene-YiP7S6vy.js";
import { s as sssPtStrategy, a as sssNoScatterStrategy, b as sssShortStrategy, c as sssStrategy } from "./sssLabScene-XuIgoEeH.js";
import { p as porcelainPtStrategy, a as porcelainNoScatterStrategy, b as porcelainStrategy } from "./porcelainScene-B4AoDh_F.js";
import { b as bottleArrayUnrolledStrategy, a as bottleArrayDeepStrategy, c as bottleArrayNoScatterStrategy, d as bottleArrayStrategy } from "./bottleArrayScene-DrSPslVV.js";
import { o as originalPresetsNoScatterStrategy, a as originalPresetsDeepStrategy, b as originalPresetsStrategy } from "./originalPresetsScene-3-a-fE_a.js";
import { g as gyroidFieldStrategy } from "./gyroidFieldScene-d787JHQU.js";
import { c as chromePtStrategy, a as chromeNeeStrategy, b as chromeMisStrategy } from "./chromeScene-C24rX8dH.js";
import { l as laserMisStrategy, a as laserNeeStrategy } from "./laserScene-h_67s0Uc.js";
import { h as hearthPtStrategy, a as hearthNeeStrategy } from "./hearthScene-DQ7uwmMj.js";
import { u as uvChartsPtStrategy, a as uvChartsNeeStrategy } from "./uvChartsScene-CiT-pa00.js";
import { e as exprMaterialsPtStrategy, a as exprMaterialsNeeStrategy } from "./exprMaterialsScene-7RKwxFeq.js";
import { g as glassGrinStrategy, m as maxwellStrategy, a as grinPtStrategy, b as grinNeeStrategy } from "./grinScene-CV_QdE0V.js";
import { b as blackholeStrategy } from "./blackholeScene-RhTcL5s1.js";
import { a as accretionStrategy } from "./accretionScene-Dvv5Cc3c.js";
import { m as meshDemoPtStrategy, a as meshDemoNeeStrategy } from "./meshScene-h9PUYUDI.js";
import { m as modelsPtStrategy, a as modelsBruteStrategy, b as modelsBvhStrategy } from "./modelsScene-B0RomFZ9.js";
import { f as forestLinearStrategy, a as forestStrategy } from "./forestScene-Bfsk0p_k.js";
import { s as spheresLinearStrategy, a as spheresStrategy } from "./spheresScene-CD5bX_y6.js";
import "./cactiScene-BWWlYJeB.js";
import "./grandBazaarScene-D77KNFzv.js";
import { e as embersPtStrategy, a as embersMisStrategy, b as embersStrategy } from "./embersScene-DzZQ9Tup.js";
import "./instance-BMU60RJ0.js";
import "./index-Bk-EykXj.js";
import "./subsurface-D8VfAoM3.js";
import "./cactus-CI8VZDH1.js";
const analyticStrategy = {
  id: "pathtracer",
  measurement: {
    camera: { type: "pinhole", fov: 0.8 },
    maxBounces: 8
  },
  estimator: {
    directLighting: "nee",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "reinhard" } }
};
const posed = (position, target, ...strategies) => strategies.map((s) => withPose(s, position, target));
const cornellOneshotStrategy = {
  id: "oneshot",
  measurement: { camera: { type: "pinhole", fov: 0.8 }, maxBounces: 8 },
  estimator: { directLighting: "nee", russianRoulette: { startDepth: 3 }, accumulation: { type: "oneshot" } },
  view: { tonemap: { type: "reinhard" } }
};
({
  embers: {
    strategies: posed([9, 2.6, 9], [0, 0.8, 0], embersStrategy, embersMisStrategy, embersPtStrategy)
  },
  spheres: {
    strategies: posed([0, 4.5, 13], [0, 2.3, 0], spheresStrategy, spheresLinearStrategy)
  },
  forest: {
    strategies: posed([0, 6, 22], [0, 1, -2], forestStrategy, forestLinearStrategy)
  },
  models: {
    strategies: posed([0, 1.8, 5.2], [0.4, 0.6, 0], modelsBvhStrategy, modelsBruteStrategy, modelsPtStrategy)
  },
  meshes: {
    strategies: posed([0, 2.4, 5.5], [0, 0.7, 0], meshDemoNeeStrategy, meshDemoPtStrategy)
  },
  hearth: {
    strategies: posed([0, 1.7, 4.6], [0, 0.6, 0], hearthNeeStrategy, hearthPtStrategy)
  },
  charts: {
    strategies: posed([0, 1.5, 5.5], [0, 0.85, 0], uvChartsNeeStrategy, uvChartsPtStrategy)
  },
  grin: {
    strategies: posed([0, 2.1, 4.6], [0, 0.75, 0], grinNeeStrategy, grinPtStrategy)
  },
  maxwell: {
    strategies: posed([0, 2.1, 4.6], [0, 0.75, 0], maxwellStrategy)
  },
  blackhole: {
    strategies: posed([0, 1.9, 4.6], [0, 1, 0], blackholeStrategy)
  },
  accretion: {
    strategies: posed([0, 1.75, 3.6], [0, 1.25, 0], accretionStrategy)
  },
  glassball: {
    strategies: posed([0, 2.1, 4.6], [0, 0.75, 0], glassGrinStrategy)
  },
  paint: {
    strategies: posed([0, 1.5, 5.2], [0, 0.8, 0], exprMaterialsNeeStrategy, exprMaterialsPtStrategy)
  },
  laser: {
    strategies: posed([0, 1.6, 5.5], [0, 1.2, -0.5], laserNeeStrategy, laserMisStrategy)
  },
  "laser-soft": {
    strategies: posed([0, 1.6, 5.5], [0, 1.2, -0.5], laserNeeStrategy, laserMisStrategy)
  },
  chrome: {
    strategies: posed([0, 1.6, 5.2], [0, 0.75, 0], chromeMisStrategy, chromeNeeStrategy, chromePtStrategy)
  },
  // One scene, the whole camera family on keys 1-4 (all differ ONLY by camera — the
  // measurement axis). 1 pinhole · 2 thin-lens (defocus) · 3 orthographic · 4 equirect.
  // Shared pose frames the box for 1-3; equirect (4) renders a valid 360 pano from it.
  cornell: {
    strategies: posed([0, 1, 4], [0, 1, 0], cornellStrategy, cornellThinlensStrategy, cornellOrthoStrategy, cornellEquirectStrategy, fisheyeStrategy("equidistant"), cornellCylindricalStrategy)
  },
  "cornell-fisheye": {
    strategies: posed([0, 1, 4], [0, 1, 0], fisheyeStrategy("equidistant"), fisheyeStrategy("equisolid"), fisheyeStrategy("stereographic"), fisheyeStrategy("orthographic"))
  },
  "cornell-oneshot": {
    strategies: posed([0, 1, 4], [0, 1, 0], cornellOneshotStrategy)
  },
  fractals: {
    strategies: posed([0.35, 1.75, 4.2], [0, 0.95, 0], fractalsStrategy)
  },
  "gyroid-field": {
    strategies: posed([0, 6.5, 13.5], [0, 0.8, 0], gyroidFieldStrategy)
  },
  "glass-lab": {
    strategies: posed([0, 1.7, 3.4], [0, 0.7, 0], ...glassLabStrategies)
  },
  "custom-fields": {
    strategies: posed([1.8, 1.9, 3.6], [0, 0.85, 0], customFieldsStrategy)
  },
  "sdf-shapes": {
    strategies: posed([1.9, 1.75, 3.5], [0, 0.8, 0], sdfShapesStrategy, sdfShapesPtStrategy)
  },
  "sdf-knot": {
    strategies: posed([7.5, 5.2, 7.5], [0, 0, 0], sdfKnotStrategy)
  },
  "sdf-field": {
    strategies: posed([13, 7, 13], [0, 1.2, 0], sdfFieldTableStrategy)
  },
  cylinders: {
    strategies: posed([0, 1.7, 3.4], [0, 0.45, 0], cylinderStrategy)
  },
  mixed: {
    strategies: posed([0, 1.5, 6], [0, 0, 0], analyticStrategy)
  },
  submerged: {
    strategies: posed([0, 0, 2], [0, 0, 0], submergedStrategy)
  },
  fogcube: {
    strategies: posed([0, 1.6, 3], [0, 0.9, 0], fogcubeStrategy)
  },
  fogblobs: {
    strategies: posed([0, 1, 4], [0, 1, -0.5], fogblobsStrategy)
  },
  glowblobs: {
    strategies: posed([0, 1, 4], [0, 1, -0.5], glowblobsStrategy, glowblobsPtStrategy)
  },
  groundfog: {
    strategies: posed([0, 1.6, 4.5], [0, 0.7, 0], groundfogStrategy)
  },
  "sss-presets": {
    strategies: posed([-1.5, 5.4, 15.5], [1.5, 1.2, 0], originalPresetsStrategy, originalPresetsDeepStrategy, originalPresetsNoScatterStrategy)
  },
  "porcelain-array": {
    strategies: posed([0.15, 2.85, 4.55], [0, 0.52, -0.25], bottleArrayStrategy, bottleArrayNoScatterStrategy, bottleArrayDeepStrategy, bottleArrayUnrolledStrategy)
  },
  porcelain: {
    strategies: posed([1.75, 1.15, 3], [-0.12, 0.46, 0], porcelainStrategy, porcelainNoScatterStrategy, porcelainPtStrategy)
  },
  "sss-lab": {
    strategies: posed([0, 1.05, 3.9], [0, 0.36, 0], sssStrategy, sssShortStrategy, sssNoScatterStrategy, sssPtStrategy)
  },
  marble: {
    strategies: posed([0.4, 1.15, 3.2], [0, 0.55, 0], marbleStrategy, marbleNoScatterStrategy)
  },
  mist: {
    strategies: posed([0, 1.7, 6], [0, 1.6, -8], mistStrategy)
  },
  rayleigh: {
    strategies: posed([0, 1.5, 5.5], [0, 0.9, 0], rayleighStrategy)
  },
  tonemap: {
    strategies: posed([0, 1.3, 5], [0.4, 0.8, 0], ...tonemapStrategies)
  }
});
