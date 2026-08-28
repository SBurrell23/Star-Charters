/* ============================================================
   scoring.js — how close did the pilot fly to the true lane?
   ============================================================ */

import { resample, distToPolyline, pathLength, DIFFICULTIES } from './path.js';

/* Lane width is authored in px against this reference stage width. */
export const REF_WIDTH = 1280;

const SAMPLES = 140;
const BASE_POINTS   = 1000;
const FINISH_BONUS  = 150;
const SPEED_BONUS   = 100;

/**
 * How fast a sample's score falls off with distance.
 * 1.0 (linear) barely separates a good pilot from a sloppy one, because
 * point-to-polyline distance is very forgiving of error that oscillates
 * across the lane. 2.6 spreads the honest skill tiers ~90 points apart.
 */
const FALLOFF = 2.6;

/**
 * Distance (normalized) at which a sample scores zero.
 * Derived from the lane's own half-width so a thin lane demands precision.
 */
export function tolerance(pathWidthPx, difficulty){
  const half = (pathWidthPx / 2) / REF_WIDTH;
  const mul = (DIFFICULTIES[difficulty] || DIFFICULTIES[1]).tolMul;
  return Math.max(0.030, Math.min(0.150, half * 16 * mul));
}

const GRADES = [
  [0.93, 'Perfect Lock'],
  [0.84, 'On Course'],
  [0.72, 'Steady Hand'],
  [0.55, 'Drifting'],
  [0.32, 'Off Lane'],
  [0.00, 'Lost in the Void']
];

export function grade(accuracy){
  for (const [min, label] of GRADES) if (accuracy >= min) return label;
  return GRADES[GRADES.length-1][1];
}

/**
 * Symmetric closeness between the flown trail and the true lane.
 *
 * Three parts, because any one alone is gameable:
 *   coverage   — every point of the TRUE lane wants a nearby flown point
 *                (stops you scoring by hugging one short stretch)
 *   precision  — every flown point wants to be near the TRUE lane
 *                (stops you scoring by wandering off between waypoints)
 *   efficiency — flying far further than the lane is long is penalised
 *                (stops you scoring by scribbling over the whole stage,
 *                 which otherwise satisfies coverage AND drags precision
 *                 down only gently)
 */
export function scoreRun(truePts, playerPts, opts = {}){
  const tol = opts.tolerance || 0.06;
  const empty = !playerPts || playerPts.length < 2;

  let coverage = 0, precision = 0, sumDev = 0, devCount = 0, efficiency = 1;

  if (!empty){
    const trueSamples   = resample(truePts, SAMPLES);
    const playerSamples = resample(playerPts, Math.min(SAMPLES, Math.max(12, playerPts.length)));

    const closeness = (d) => Math.pow(Math.max(0, 1 - d / tol), FALLOFF);

    for (const p of trueSamples){
      const d = distToPolyline(p, playerSamples);
      coverage += closeness(d);
      sumDev += Math.min(d, tol * 3); devCount++;
    }
    coverage /= trueSamples.length;

    for (const p of playerSamples){
      precision += closeness(distToPolyline(p, truePts));
    }
    precision /= playerSamples.length;

    // Honest flying stays under ~1.25x the lane length; a scribble is many times it.
    const ratio = pathLength(playerPts) / Math.max(1e-6, pathLength(truePts));
    efficiency = 1 / (1 + 1.2 * Math.max(0, ratio - 1.25));
  }

  // Slight easing so mid-range flights feel rewarding rather than punishing.
  const raw = (0.68 * coverage + 0.32 * precision) * efficiency;
  const accuracy = Math.pow(Math.max(0, Math.min(1, raw)), 0.88);

  const base = Math.round(BASE_POINTS * accuracy);

  const completed = !!opts.completed;
  const finishBonus = completed ? FINISH_BONUS : 0;

  let speedBonus = 0;
  if (completed && opts.limitMs > 0){
    const frac = 1 - Math.min(1, (opts.elapsedMs || 0) / opts.limitMs);
    speedBonus = Math.round(SPEED_BONUS * Math.max(0, frac));
  }

  const avgDevPx = devCount ? (sumDev / devCount) * REF_WIDTH : 0;

  return {
    accuracy,
    base,
    finishBonus,
    speedBonus,
    total: base + finishBonus + speedBonus,
    completed,
    grade: grade(accuracy),
    avgDevPx: Math.round(avgDevPx)
  };
}

export const MAX_ROUND_SCORE = BASE_POINTS + FINISH_BONUS + SPEED_BONUS;
