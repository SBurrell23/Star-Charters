/* ============================================================
   path.js — star lane generation + normalized geometry

   All game geometry lives in a normalized space: x and y both run
   0..1 across the play stage. The stage is a fixed 16:9 box, so a
   raw dy is visually "shorter" than the same dx — every distance
   here scales y by ASPECT to stay isotropic.
   ============================================================ */

export const ASPECT = 9 / 16;

export const DIFFICULTIES = [
  { name:'Cadet',      waypoints:3, amp:0.17, minStep:0.10, wobble:0.00, tolMul:1.30 },
  { name:'Pilot',      waypoints:4, amp:0.27, minStep:0.15, wobble:0.03, tolMul:1.10 },
  { name:'Navigator',  waypoints:6, amp:0.35, minStep:0.20, wobble:0.05, tolMul:0.95 },
  { name:'Voidwalker', waypoints:8, amp:0.43, minStep:0.24, wobble:0.08, tolMul:0.82 }
];

const Y_MIN = 0.12, Y_MAX = 0.88;
const X_START = 0.05, X_END = 0.95;

const clamp = (v,a,b)=> v < a ? a : (v > b ? b : v);

/* ---------------- generation ---------------- */

/**
 * Build a left-to-right curvy lane.
 * Waypoints march monotonically in x; y alternates sides so the lane
 * always has real curve to it rather than drifting one direction.
 */
export function generatePath(difficulty = 1){
  const d = DIFFICULTIES[clamp(difficulty|0, 0, DIFFICULTIES.length-1)];
  const n = d.waypoints;
  const pts = [];

  let y = 0.5 + (Math.random()-0.5) * 0.4;
  y = clamp(y, Y_MIN, Y_MAX);
  pts.push({ x: X_START, y });

  // Alternate above/below the previous point, with a guaranteed minimum swing.
  let dir = Math.random() < 0.5 ? 1 : -1;
  const span = X_END - X_START;

  for (let i=1; i<=n; i++){
    const tX = i / (n + 1);
    const jitter = (Math.random()-0.5) * (span / (n+1)) * 0.45;
    const x = clamp(X_START + span * tX + jitter, X_START + 0.03, X_END - 0.03);

    const step = d.minStep + Math.random() * (d.amp - d.minStep < 0 ? 0.05 : d.amp - d.minStep);
    let ny = y + dir * step;

    // Bounce off the ceiling/floor instead of clipping flat against it.
    if (ny > Y_MAX || ny < Y_MIN){
      dir *= -1;
      ny = y + dir * step;
    }
    ny = clamp(ny, Y_MIN, Y_MAX);

    pts.push({ x, y: ny });
    y = ny;
    // Mostly alternate, occasionally continue for an S-curve.
    if (Math.random() < 0.82) dir *= -1;
  }

  let endY = y + (Math.random()-0.5) * 0.25;
  pts.push({ x: X_END, y: clamp(endY, Y_MIN, Y_MAX) });

  let curve = catmullRom(pts, 22);

  if (d.wobble > 0) curve = addWobble(curve, d.wobble);

  curve = resample(curve, 420);
  for (const p of curve){ p.y = clamp(p.y, 0.04, 0.96); }
  return curve;
}

/* Catmull-Rom spline through the control points. */
function catmullRom(pts, segsPer){
  if (pts.length < 2) return pts.slice();
  const ext = [pts[0], ...pts, pts[pts.length-1]];
  const out = [];
  for (let i=0; i<ext.length-3; i++){
    const p0 = ext[i], p1 = ext[i+1], p2 = ext[i+2], p3 = ext[i+3];
    for (let s=0; s<segsPer; s++){
      const t = s / segsPer, t2 = t*t, t3 = t2*t;
      out.push({
        x: 0.5*((2*p1.x) + (-p0.x+p2.x)*t + (2*p0.x-5*p1.x+4*p2.x-p3.x)*t2 + (-p0.x+3*p1.x-3*p2.x+p3.x)*t3),
        y: 0.5*((2*p1.y) + (-p0.y+p2.y)*t + (2*p0.y-5*p1.y+4*p2.y-p3.y)*t2 + (-p0.y+3*p1.y-3*p2.y+p3.y)*t3)
      });
    }
  }
  out.push({ x: pts[pts.length-1].x, y: pts[pts.length-1].y });
  return out;
}

/* Layered sine ripple — small high-frequency detail for hard lanes. */
function addWobble(pts, amount){
  const f1 = 7 + Math.random()*6, f2 = 15 + Math.random()*10;
  const ph1 = Math.random()*Math.PI*2, ph2 = Math.random()*Math.PI*2;
  const n = pts.length - 1;
  return pts.map((p, i)=>{
    const t = i / n;
    // Taper the wobble to zero at both ends so start/end stay clean.
    const taper = Math.sin(Math.PI * t);
    const w = (Math.sin(t*f1*Math.PI*2 + ph1)*0.65 + Math.sin(t*f2*Math.PI*2 + ph2)*0.35);
    return { x: p.x, y: p.y + w * amount * taper };
  });
}

/* Even arc-length resampling — makes replay speed and scoring uniform. */
export function resample(pts, count){
  if (pts.length < 2) return pts.slice();
  const cum = [0];
  for (let i=1;i<pts.length;i++){
    cum.push(cum[i-1] + dist(pts[i-1], pts[i]));
  }
  const total = cum[cum.length-1];
  if (total <= 0) return pts.slice();

  const out = [];
  let j = 0;
  for (let i=0;i<count;i++){
    const target = (i/(count-1)) * total;
    while (j < cum.length-2 && cum[j+1] < target) j++;
    const segLen = cum[j+1] - cum[j];
    const f = segLen > 0 ? (target - cum[j]) / segLen : 0;
    out.push({
      x: pts[j].x + (pts[j+1].x - pts[j].x) * f,
      y: pts[j].y + (pts[j+1].y - pts[j].y) * f
    });
  }
  return out;
}

/* ---------------- geometry ---------------- */

export function dist(a, b){
  const dx = a.x - b.x, dy = (a.y - b.y) * ASPECT;
  return Math.hypot(dx, dy);
}

/* Shortest distance from point p to segment ab, in isotropic units. */
export function distToSegment(p, a, b){
  const ax = a.x, ay = a.y * ASPECT;
  const bx = b.x, by = b.y * ASPECT;
  const px = p.x, py = p.y * ASPECT;
  const vx = bx-ax, vy = by-ay;
  const len2 = vx*vx + vy*vy;
  let t = len2 > 0 ? ((px-ax)*vx + (py-ay)*vy) / len2 : 0;
  t = t < 0 ? 0 : (t > 1 ? 1 : t);
  const cx = ax + vx*t, cy = ay + vy*t;
  return Math.hypot(px-cx, py-cy);
}

/* Shortest distance from point p to a polyline. */
export function distToPolyline(p, poly){
  if (!poly || poly.length === 0) return Infinity;
  if (poly.length === 1) return dist(p, poly[0]);
  let best = Infinity;
  for (let i=0;i<poly.length-1;i++){
    const d = distToSegment(p, poly[i], poly[i+1]);
    if (d < best){ best = d; if (best < 1e-6) break; }
  }
  return best;
}

export function pathLength(pts){
  let L = 0;
  for (let i=1;i<pts.length;i++) L += dist(pts[i-1], pts[i]);
  return L;
}
