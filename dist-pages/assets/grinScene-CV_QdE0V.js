const C = [0, 1, 0];
const R = 1;
({
  materials: {
    // model:'none' = a null-interface container (no Fresnel); the medium's `ior` formula
    // makes it deflecting. n(r) = √(2 − (r/R)²): √2 at the center, → 1 at the boundary.
    lens: {
      medium: {
        ior: {
          // n(r) = √(2 − r²/R²), r = |p − center|. NOTE: authored formula strings are
          // raw GLSL — every literal needs a decimal point (`${(R*R).toFixed(4)}`), or
          // `x / 1` is a float/int type error.
          source: `sqrt(max(2.0 - dot(p - vec3(${C[0].toFixed(3)}, ${C[1].toFixed(3)}, ${C[2].toFixed(3)}), p - vec3(${C[0].toFixed(3)}, ${C[1].toFixed(3)}, ${C[2].toFixed(3)})) / ${(R * R).toFixed(4)}, 0.0))`
        }
      }
    }
  }
});
const grinNeeStrategy = {
  id: "pt-nee",
  measurement: {
    camera: { type: "pinhole", fov: { param: "camera.fov", default: 0.9, min: 0.3, max: 1.4 } },
    maxBounces: 6
  },
  estimator: {
    directLighting: "nee",
    russianRoulette: { startDepth: 3 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
const grinPtStrategy = {
  ...grinNeeStrategy,
  id: "pt",
  estimator: { ...grinNeeStrategy.estimator, directLighting: "none" }
};
const FC = [0, 1, 0];
const FR = 1;
const fDot = `dot(p - vec3(${FC[0].toFixed(3)}, ${FC[1].toFixed(3)}, ${FC[2].toFixed(3)}), p - vec3(${FC[0].toFixed(3)}, ${FC[1].toFixed(3)}, ${FC[2].toFixed(3)}))`;
({
  materials: {
    lens: {
      // n → 1 at the rim exactly: seamless, Fresnel-free wall
      medium: {
        ior: { source: `2.0 / (1.0 + ${fDot} / ${(FR * FR).toFixed(4)})` }
      }
    }
  }
});
const maxwellStrategy = {
  id: "pt",
  measurement: {
    camera: { type: "pinhole", fov: { param: "camera.fov", default: 0.9, min: 0.3, max: 1.4 } },
    // Deep windings near the rim consume bounces (the closed-orbit budget).
    maxBounces: 16
  },
  estimator: {
    directLighting: "none",
    russianRoulette: { startDepth: 4 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
const GC = [0, 1, 0];
const GR = 1;
const gDot = `dot(p - vec3(${GC[0].toFixed(3)}, ${GC[1].toFixed(3)}, ${GC[2].toFixed(3)}), p - vec3(${GC[0].toFixed(3)}, ${GC[1].toFixed(3)}, ${GC[2].toFixed(3)}))`;
({
  materials: {
    // Dielectric wall + deflecting interior: the medium's formula is the ONE ior —
    // the wall's Snell/Fresnel reads it at the hit point, the interior bends by ∇n.
    ball: {
      medium: {
        ior: { source: `1.6 - 0.45 * ${gDot} / ${(GR * GR).toFixed(4)}` }
      }
    }
  }
});
const glassGrinStrategy = {
  id: "pt",
  measurement: {
    camera: { type: "pinhole", fov: { param: "camera.fov", default: 0.9, min: 0.3, max: 1.4 } },
    maxBounces: 16
  },
  estimator: {
    directLighting: "none",
    russianRoulette: { startDepth: 4 },
    accumulation: { type: "average" }
  },
  view: { tonemap: { type: "agx" } }
};
export {
  grinPtStrategy as a,
  grinNeeStrategy as b,
  glassGrinStrategy as g,
  maxwellStrategy as m
};
