// scripts/probe-dwivedi.ts — THE DWIVEDI PROBE. `npm run probe:dwivedi`
//
// THE QUESTION. `docs/opus-subsurface-models.md` §1 proposes Dwivedi guiding as the one unbiased
// sampling win available to the interior walk, and §7 says to measure it before paying for it:
// the seam it needs (`medium_sample`'s signature carrying a guide) is a cross-cutting change
// touching all six volume arms and every generated-GLSL snapshot. The literature measures the win
// at α = 0.4 / 0.8 / 0.95 and stops. OUR MATERIALS LIVE ABOVE THAT RANGE — `fable-subsurface.md`
// §6 puts skin at α = 0.9981 and a porcelain white at 0.9964 — and the paper notes that at α = 1
// the classical walk is already zero-variance, so there is a degeneracy somewhere in between that
// nobody has published.
//
// THE HYPOTHESIS, which is provable rather than empirical (see dwivedi.ts's header): as α → 1,
// v₀ → ∞ and BOTH guided samplers collapse to classical sampling. The available guiding is
// governed by the TILT, 1/v₀. If the tilt at our operating point is small, there is nothing to
// win and the seam churn is not justified — and we learn that for a CPU script instead of a
// refactor.
//
// WHAT THE COLUMNS MEAN.
//   albedo       escape probability. Must agree across arms — guiding cannot move it. The
//                unbiasedness gate proper lives in `dwivedi.test.ts` against Chandrasekhar.
//   coll/samp    mean scattering collisions per sample — THE COST PROXY, and per §1.2 the real
//                claim. Not a timing: a guided step costs an extra uniform, a pow and two pdf
//                evaluations, so a GPU speedup would land below the ratio shown.
//   var          variance of the per-sample score. The classical arm is Bernoulli, p(1−p).
//   maxW         largest single-sample weight. Watch it at guided = 1.00 — that column is why
//                MIS with a classical arm is not optional.
//   eff          1/(var × coll). Shown as a RATIO against that block's classical control.
//
// Report-only. This asserts nothing and gates nothing; `dwivedi.test.ts` owns the claims.

import { dwivediWalk, type WalkResult } from '../tests/helpers/dwivediWalk.js';
import {
    diffusionLength, guidedCosinePdf, hgPdf, similarityReducedMedium,
} from '../tests/helpers/dwivedi.js';
import { planeAlbedo } from '../tests/helpers/halfspace.js';

const FRACTIONS = [0, 0.5, 0.75, 1.0];

/** Operating points, ALL ISOTROPIC — the regime the published scheme is derived for. The first
 *  three are the paper's, for calibration: we must reproduce its qualitative story before
 *  believing anything it never measured. The rest are ours. The anisotropy question gets its own
 *  sweep below, because that is where the answer turned out to live. */
const POINTS: { alpha: number; g: number; label: string }[] = [
    { alpha: 0.4, g: 0, label: "paper's α=0.4 (it reports ~1.0× on variance alone)" },
    { alpha: 0.8, g: 0, label: "paper's α=0.8 (it reports 2.7× on variance alone)" },
    { alpha: 0.95, g: 0, label: "paper's α=0.95 (it reports 5.3× on variance alone)" },
    { alpha: 0.9906, g: 0, label: 'C=0.8 isotropic (fable-subsurface §6)' },
    { alpha: 0.9964, g: 0, label: 'porcelain white A=0.9 (Chiang)' },
    { alpha: 0.9981, g: 0, label: "SKIN's albedo, isotropic (fable-subsurface §6)" },
];

/** Cycles' blend fraction, `1 − max(0.5, |g|^0.125)` — transcribed in fable-subsurface §8 Step 5.
 *  It fades guiding out fast: 0.50 at g = 0, 0.11 at g = 0.4, 0.027 at g = 0.8. */
function cyclesGuidedFraction(g: number): number {
    return 1 - Math.max(0.5, Math.pow(Math.abs(g), 0.125));
}

function pad(s: string, n: number): string { return s.length >= n ? s : s + ' '.repeat(n - s.length); }
function padL(s: string, n: number): string { return s.length >= n ? s : ' '.repeat(n - s.length) + s; }
function num(x: number, d: number): string { return x.toFixed(d); }

function sci(x: number): string {
    if (x === 0) return '0';
    const e = Math.floor(Math.log10(Math.abs(x)));
    return `${(x / 10 ** e).toFixed(2)}e${e}`;
}

console.log('');
console.log('DWIVEDI GUIDING PROBE — half-space random walk, µ = 1 (normal exit), CPU');
console.log('Report-only. Claims are gated in tests/helpers/dwivedi.test.ts.');
console.log('');

// ── The tilt table: the hypothesis, before any sampling ───────────────────────────────────────
console.log('THE AVAILABLE GUIDING (no sampling — this is closed-form):');
console.log('');
console.log(`  ${pad('α', 10)}${padL('v₀', 9)}${padL('tilt 1/v₀', 12)}${padL('σ′ range', 18)}${padL('p(µ=1)/p(µ=−1)', 17)}`);
console.log(`  ${'-'.repeat(66)}`);
for (const a of [0.4, 0.8, 0.95, 0.9906, 0.9964, 0.9981, 0.9999]) {
    const v0 = diffusionLength(a);
    const tilt = 1 / v0;
    const ratio = guidedCosinePdf(v0, 1) / guidedCosinePdf(v0, -1);
    console.log(
        `  ${pad(num(a, 4), 10)}${padL(num(v0, 3), 9)}${padL(num(tilt, 4), 12)}`
        + `${padL(`${num(1 - tilt, 3)}–${num(1 + tilt, 3)}`, 18)}${padL(`${num(ratio, 2)}×`, 17)}`);
}
console.log('');
console.log('  σ′ range = how much the distance sampler may stretch; the last column = how far the');
console.log('  direction sampler may tilt. Both → 1.0 (a no-op) as α → 1. This is the whole question.');
console.log('');

// ── The walks ─────────────────────────────────────────────────────────────────────────────────
const SAMPLES = Number(process.env.PROBE_SAMPLES ?? 120_000);
console.log(`WALKS (${SAMPLES.toLocaleString()} samples per arm, deterministic seed):`);

for (const point of POINTS) {
    const { alpha, g, label } = point;
    const guideAlbedo = 'true' as const;
    const exact = g === 0 ? planeAlbedo(alpha, 1) : null;

    console.log('');
    console.log(`  ${label}   α = ${alpha}, g = ${g}`);
    if (exact !== null) console.log(`  exact plane albedo A_p(1) = ${num(exact, 5)}`);
    console.log(
        `  ${pad('guided', 9)}${padL('albedo', 10)}${padL('±', 9)}${padL('coll/samp', 12)}`
        + `${padL('var', 10)}${padL('maxW', 9)}${padL('eff vs classical', 18)}`);
    console.log(`  ${'-'.repeat(77)}`);

    let control: WalkResult | null = null;
    for (const guidedFraction of FRACTIONS) {
        const r = dwivediWalk({
            alpha, g, mu: 1.0, guidedFraction, guideAlbedo, samples: SAMPLES, seed: 0x5eed_1234,
        });
        if (guidedFraction === 0) control = r;
        const rel = control ? r.efficiency / control.efficiency : 1;
        console.log(
            `  ${pad(num(guidedFraction, 2), 9)}${padL(num(r.value, 5), 10)}${padL(num(r.stderr, 5), 9)}`
            + `${padL(num(r.meanCollisions, 1), 12)}${padL(sci(r.variance), 10)}`
            + `${padL(num(r.maxWeight, 2), 9)}${padL(`${num(rel, 2)}×`, 18)}`);
        if (r.truncated > 0) console.log(`  ⚠ ${r.truncated} walks hit the step cap — the row is truncated, not measured.`);
    }
}

// ── The anisotropy sweep: where the answer actually lives ─────────────────────────────────────
console.log('');
console.log('ANISOTROPY SWEEP at skin\'s albedo (α = 0.9981), each g at CYCLES\' OWN blend fraction.');
console.log('The published direction sampler draws from the SOLUTION ALONE, which the 2014 course');
console.log('notes justify by assuming a CONSTANT phase function. HG at g = 0.8 has a peak/trough');
console.log('ratio of 729, so a proposal blind to that lobe injects that swing at every guided');
console.log('vertex — compounding over ~100 collisions. This table is that collision, measured.');
console.log('');
console.log(
    `  ${pad('g', 6)}${padL('c (Cycles)', 12)}${padL('HG peak/trough', 16)}${padL('albedo ctl', 12)}`
    + `${padL('albedo guided', 15)}${padL('coll', 12)}${padL('var ratio', 11)}${padL('eff', 9)}`);
console.log(`  ${'-'.repeat(93)}`);
for (const g of [0, 0.2, 0.4, 0.6, 0.8]) {
    const c = cyclesGuidedFraction(g);
    const base = { alpha: 0.9981, g, mu: 1.0 as const, samples: SAMPLES, seed: 0x33 };
    const ctl = dwivediWalk({ ...base, guidedFraction: 0 });
    const r = dwivediWalk({ ...base, guidedFraction: c });
    const swing = hgPdf(1, g) / hgPdf(-1, g);
    console.log(
        `  ${pad(num(g, 1), 6)}${padL(num(c, 4), 12)}${padL(`${num(swing, 1)}×`, 16)}`
        + `${padL(num(ctl.value, 4), 12)}${padL(num(r.value, 4), 15)}`
        + `${padL(`${num(ctl.meanCollisions, 0)}→${num(r.meanCollisions, 0)}`, 12)}`
        + `${padL(`${num(r.variance / ctl.variance, 2)}×`, 11)}`
        + `${padL(`${num(r.efficiency / ctl.efficiency, 2)}×`, 9)}`);
}

// ── The similarity substitution: what it costs in accuracy, what it buys ──────────────────────
//
// THE QUESTION THIS ANSWERS (owner, Aug 13 2026): should "assume isotropic but change the mean
// free path" exist as a declared OPTION, given that it is what makes Dwivedi viable at all?
// It is category C — an approximation of an integral we can compute exactly — and
// `fable-subsurface.md` decision 5.2 rejects it as a runtime substitution. Reconsidering that
// needs a number for how wrong it is, in the regime that decides it.
{
    const ALPHA = 0.9981;
    const G = 0.8;                                    // skin, per fable-subsurface §6
    const red = similarityReducedMedium(ALPHA, G);

    console.log('');
    console.log('SIMILARITY SUBSTITUTION (σ_s′ = σ_s(1−g), g′ = 0) — accuracy vs saving.');
    console.log(`  authored: α = ${ALPHA}, g = ${G}, σ_t = 1`);
    console.log(`  reduced : α′ = ${num(red.alpha, 5)}, g′ = 0, σ_t′ = ${num(red.sigmaTScale, 5)}`
        + `  (mean free path ${num(1 / red.sigmaTScale, 2)}× LONGER)`);
    console.log('');
    console.log('  Thickness is GEOMETRIC (authored mean free paths) and converted through σ_t′ for');
    console.log('  the reduced arm — holding it fixed in mfp units instead would compare two');
    console.log('  different objects. porcelain\'s vessel wall is 0.6–5 authored paths.');
    console.log('');
    console.log(
        `  ${pad('T (geom)', 11)}${padL('R authored', 12)}${padL('R reduced', 12)}${padL('ΔR', 10)}`
        + `${padL('T̄ authored', 12)}${padL('T̄ reduced', 12)}${padL('ΔT̄', 10)}${padL('coll', 13)}`);
    console.log(`  ${'-'.repeat(92)}`);

    for (const T of [0.5, 1, 2, 5, 10, Infinity]) {
        const base = { g: G, mu: 1.0 as const, guidedFraction: 0, samples: SAMPLES, seed: 0x77 };
        const authored = dwivediWalk({ ...base, alpha: ALPHA, thickness: T });
        const reduced = dwivediWalk({
            ...base, alpha: red.alpha, g: 0, thickness: T * red.sigmaTScale,
        });
        const dR = (reduced.value - authored.value) / Math.max(authored.value, 1e-9);
        const dT = authored.transmittance > 1e-6
            ? (reduced.transmittance - authored.transmittance) / authored.transmittance : NaN;
        console.log(
            `  ${pad(T === Infinity ? '∞' : num(T, 1), 11)}`
            + `${padL(num(authored.value, 4), 12)}${padL(num(reduced.value, 4), 12)}`
            + `${padL(`${dR >= 0 ? '+' : ''}${num(100 * dR, 1)}%`, 10)}`
            + `${padL(num(authored.transmittance, 4), 12)}${padL(num(reduced.transmittance, 4), 12)}`
            + `${padL(Number.isNaN(dT) ? '—' : `${dT >= 0 ? '+' : ''}${num(100 * dT, 1)}%`, 10)}`
            + `${padL(`${num(authored.meanCollisions, 1)}→${num(reduced.meanCollisions, 1)}`, 13)}`);
    }

    // And the reason the question was asked: does guiding then work on the reduced medium?
    console.log('');
    console.log('  THEN DWIVEDI ON TOP of the reduced (now isotropic) medium, half-space:');
    const ctl = dwivediWalk({ alpha: ALPHA, g: G, mu: 1.0, guidedFraction: 0, samples: SAMPLES, seed: 0x88 });
    console.log(`    authored + classical         coll ${num(ctl.meanCollisions, 1)}   (the honest baseline)`);
    for (const c of [0, 0.75]) {
        const r = dwivediWalk({
            alpha: red.alpha, g: 0, mu: 1.0, guidedFraction: c, samples: SAMPLES, seed: 0x88,
        });
        console.log(
            `    reduced  + ${pad(c === 0 ? 'classical' : `dwivedi c=${num(c, 2)}`, 16)}`
            + ` coll ${num(r.meanCollisions, 1)}   R = ${num(r.value, 4)}`
            + `   total speedup vs baseline ${num(ctl.meanCollisions / r.meanCollisions, 2)}×`);
    }
}

console.log('');
console.log('WHAT THIS SAYS');
console.log('');
console.log('  1. CALIBRATION. The paper reports variance-only ratios of ~1.0×/2.7×/5.3× at');
console.log('     α = 0.4/0.8/0.95. This harness sees a smaller variance effect and a large COST');
console.log('     effect, netting a similar efficiency story. The difference is expected and is a');
console.log('     limitation to state: this estimator scores a BOUNDED indicator (a walk escapes');
console.log('     or it does not), so its variance headroom is small by construction, where an');
console.log('     image estimator is unbounded. Read the cost column as the solid number.');
console.log('');
console.log('  2. ISOTROPIC: A REAL WIN, ~2.5–3.5×, holding all the way to α = 0.998 — and it does');
console.log('     NOT decay with albedo the way the shrinking tilt suggests it should. The tilt is');
console.log('     per step, but the walk lengthens at the same rate, and the two nearly cancel.');
console.log('');
console.log('  3. ANISOTROPIC: IT INVERTS TO A LOSS, and immediately — 0.48× by g = 0.2. Not a');
console.log('     diminished win: worse than not guiding. The estimator stays unbiased (the albedo');
console.log('     columns agree); it is the variance that dies. Cycles\' fade does not rescue it.');
console.log('');
console.log('  4. THE ARCHITECTURAL CONSEQUENCE. Cycles can afford to guide because it switches to');
console.log('     ISOTROPIC scattering after bounce 9 — which is exactly the substitution');
console.log('     fable-subsurface.md decision 5.2 rejects by name. Its bounce-9 switch and its');
console.log('     Dwivedi guiding are not two independent optimizations: the first is the');
console.log('     PRECONDITION for the second. Holding 5.2 removes that precondition.');
console.log('');
console.log('  5. THE SIMILARITY SUBSTITUTION IS THICKNESS-DEPENDENT, AND VIOLENTLY SO. Reflectance');
console.log('     error at skin\'s coefficients: +1.0% semi-infinite, +3.0% at 10 free paths,');
console.log('     +11.7% at 5, +33.3% at 2, +53.0% at 1, +66.2% at 0.5. porcelain\'s vessel wall is');
console.log('     0.6–5 free paths — so the error on the hero shot is between +12% and +66%.');
console.log('     Transmittance is barely affected (−2% to −5%), which names the mechanism: the');
console.log('     substitution preserves forward transport and DESTROYS low-order BACKSCATTER. A');
console.log('     forward-scattering medium returns very little straight back at low order; its');
console.log('     isotropic twin returns a lot. That difference IS the look of a thin wall.');
console.log('');
console.log('  6. AND THE SPEEDUP MUST BE DECOMPOSED, because only part of it is a speedup:');
console.log('     129.7 → 25.5 collisions (5.08×) is buying a DIFFERENT ANSWER;');
console.log('      25.5 → 13.3 collisions (1.92×) is buying the SAME answer faster.');
console.log('     Quoting the 9.75× product as "Dwivedi made it 10× faster" would be false.');
console.log('');
console.log('  LIMITS OF THIS PROBE, unmeasured: monochrome (chromatic v₀ is per channel),');
console.log('  index-matched (our boundary is refractive, with TIR), and a bounded score (2).');
console.log('  The slab is index-matched and lit at normal incidence — a real vessel wall is');
console.log('  curved and lit from all sides, so treat the thin-slab numbers as the right ORDER,');
console.log('  not as the exact error on the porcelain card.');
console.log('');
console.log('  The decision this feeds: opus-subsurface-models.md §7.');
console.log('');
