/* ============================================================
   render.js — the play stage

   Fixed 16:9 canvas. Everything the game hands it is in
   normalized 0..1 space, so every pilot sees the identical
   lane regardless of their window size.
   ============================================================ */

import { ASPECT } from './path.js';
import { REF_WIDTH } from './scoring.js';

const TAU = Math.PI * 2;

export class Renderer {
  constructor(canvas, stageEl){
    this.canvas = canvas;
    this.stage  = stageEl;
    this.ctx = canvas.getContext('2d');
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = 0; this.h = 0;
    this.t = 0;

    // --- scene state, driven from game.js ---
    this.mode = 'idle';          // idle | study | chart | reveal
    this.path = null;            // normalized true lane
    this.pathWidth = 10;         // px at REF_WIDTH
    this.tolerance = 0;          // normalized scoring corridor, shown on reveal
    this.showPath = false;
    this.pathReveal = 1;         // 0..1 draw-on progress
    this.trail = null;           // local pilot's live trail
    this.trailColor = '#8ef4ff';
    this.ship = null;            // {x,y} normalized
    this.shipAngle = 0;
    this.armed = false;          // pilot is parked on the start star
    this.wormholeHot = false;
    this.wormholePulse = 0;
    this.replays = null;         // [{color,name,points,completed}]
    this.replayT = 0;            // ms along the replay timeline
    this.replayDone = false;
    this.flash = 0;

    this.particles = [];
    this.localStars = this._makeStars(90);

    this._raf = null;
    this._onResize = ()=> this.resize();
    window.addEventListener('resize', this._onResize);
  }

  destroy(){
    window.removeEventListener('resize', this._onResize);
    if (this._raf) cancelAnimationFrame(this._raf);
  }

  _makeStars(n){
    const out = [];
    for (let i=0;i<n;i++){
      out.push({
        x: Math.random(), y: Math.random(),
        r: Math.random()*1.4 + 0.3,
        a: Math.random()*0.5 + 0.15,
        tw: Math.random()*TAU,
        sp: Math.random()*0.4 + 0.1
      });
    }
    return out;
  }

  /* ---------------- sizing ---------------- */

  resize(){
    const pad = window.innerWidth < 700 ? 12 : 34;
    const maxW = window.innerWidth - pad*2;
    const maxH = window.innerHeight - pad*2;
    let w = maxW, h = w * ASPECT;
    if (h > maxH){ h = maxH; w = h / ASPECT; }
    w = Math.max(320, Math.floor(w));
    h = Math.floor(w * ASPECT);

    this.stage.style.width = w + 'px';
    this.stage.style.height = h + 'px';
    this.w = w; this.h = h;

    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width  = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  /* normalized -> stage pixels */
  px(p){ return { x: p.x * this.w, y: p.y * this.h }; }

  /* stage pixels -> normalized */
  norm(x, y){ return { x: x / this.w, y: y / this.h }; }

  /* Lane width authored at REF_WIDTH, scaled to the actual stage. */
  laneW(){ return Math.max(2, this.pathWidth * (this.w / REF_WIDTH)); }

  /* ---------------- loop ---------------- */

  start(){
    if (this._raf) return;
    let last = performance.now();
    const frame = (now)=>{
      const dt = Math.min(64, now - last); last = now;
      this.t += dt;
      this.update(dt);
      this.draw();
      this._raf = requestAnimationFrame(frame);
    };
    this._raf = requestAnimationFrame(frame);
  }

  stop(){
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
  }

  update(dt){
    this.wormholePulse += dt * 0.0016;
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt / 420);

    for (let i=this.particles.length-1; i>=0; i--){
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0){ this.particles.splice(i,1); continue; }
      p.x += p.vx * dt * 0.001;
      p.y += p.vy * dt * 0.001;
      p.vx *= 0.985; p.vy *= 0.985;
    }
  }

  burst(pt, color, n = 16, power = 1){
    for (let i=0;i<n;i++){
      const a = Math.random()*TAU;
      const s = (Math.random()*0.35 + 0.08) * power;
      this.particles.push({
        x: pt.x, y: pt.y,
        vx: Math.cos(a)*s, vy: Math.sin(a)*s / ASPECT,
        life: 400 + Math.random()*700, max: 1100,
        r: Math.random()*2.4 + 1, color
      });
    }
  }

  thrust(pt, color, angle){
    if (Math.random() > 0.55) return;
    const a = angle + Math.PI + (Math.random()-0.5)*0.7;
    const s = Math.random()*0.10 + 0.03;
    this.particles.push({
      x: pt.x, y: pt.y,
      vx: Math.cos(a)*s, vy: Math.sin(a)*s / ASPECT,
      life: 220 + Math.random()*280, max: 500,
      r: Math.random()*1.8 + 0.8, color
    });
  }

  /* ---------------- draw ---------------- */

  draw(){
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);

    this._drawSpace();

    if (this.path && this.path.length > 1){
      if (this.showPath) this._drawLane();
      this._drawSourceStar();
      this._drawWormhole();
    }

    if (this.mode === 'reveal' && this.replays) this._drawReplays();

    if (this.mode === 'chart'){
      if (this.trail && this.trail.length > 1) this._drawTrail(this.trail, this.trailColor, 1, true);
      if (this.ship) this._drawShip(this.ship, this.shipAngle, this.trailColor, true);
    }

    this._drawParticles();

    if (this.flash > 0){
      ctx.save();
      ctx.globalAlpha = this.flash * 0.5;
      ctx.fillStyle = '#8ef4ff';
      ctx.fillRect(0,0,w,h);
      ctx.restore();
    }
  }

  _drawSpace(){
    const { ctx, w, h } = this;
    // Deep field gradient inside the stage.
    const g = ctx.createRadialGradient(w*0.5, h*0.5, 0, w*0.5, h*0.5, Math.max(w,h)*0.72);
    g.addColorStop(0, 'rgba(14,22,52,0.42)');
    g.addColorStop(1, 'rgba(2,4,12,0.72)');
    ctx.fillStyle = g;
    ctx.fillRect(0,0,w,h);

    ctx.save();
    for (const s of this.localStars){
      const tw = 0.55 + 0.45 * Math.sin(this.t * 0.001 * s.sp + s.tw);
      ctx.globalAlpha = s.a * tw;
      ctx.fillStyle = '#dcecff';
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * h, s.r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /* The true lane: soft tolerance halo + bright core, with draw-on reveal. */
  _drawLane(){
    const { ctx } = this;
    const lw = this.laneW();
    const n = Math.max(2, Math.floor(this.path.length * Math.max(0, Math.min(1, this.pathReveal))));
    const pts = this.path.slice(0, n);
    if (pts.length < 2) return;

    const trace = ()=>{
      ctx.beginPath();
      const p0 = this.px(pts[0]);
      ctx.moveTo(p0.x, p0.y);
      for (let i=1;i<pts.length;i++){
        const p = this.px(pts[i]);
        ctx.lineTo(p.x, p.y);
      }
    };

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // On reveal the lane turns silver-white and sheds its cyan, so the
    // pilots' coloured trails read clearly on top of it. It also shows the
    // scoring corridor — how close you actually had to be.
    const reveal = this.mode === 'reveal';

    if (reveal && this.tolerance > 0){
      trace();
      ctx.strokeStyle = 'rgba(150, 200, 255, 0.075)';
      ctx.lineWidth = this.tolerance * this.w * 2;
      ctx.stroke();
    }

    // Wide outer glow.
    trace();
    ctx.strokeStyle = reveal ? 'rgba(200, 225, 255, 0.09)' : 'rgba(120, 190, 255, 0.10)';
    ctx.lineWidth = lw * 5.5;
    ctx.stroke();

    trace();
    ctx.strokeStyle = reveal ? 'rgba(225, 240, 255, 0.16)' : 'rgba(142, 244, 255, 0.18)';
    ctx.lineWidth = lw * 2.6;
    ctx.stroke();

    // Bright core.
    trace();
    ctx.shadowColor = reveal ? 'rgba(255,255,255,0.8)' : 'rgba(142,244,255,0.9)';
    ctx.shadowBlur = reveal ? 10 : 14;
    ctx.strokeStyle = reveal ? 'rgba(255, 255, 255, 0.88)' : 'rgba(220, 252, 255, 0.95)';
    ctx.lineWidth = reveal ? Math.max(1.5, lw * 0.55) : lw;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Energy pulse travelling along the lane while studying.
    if (this.mode === 'study'){
      const flow = (this.t * 0.00035) % 1;
      const seg = 0.10;
      const a = Math.floor(Math.max(0, flow - seg) * pts.length);
      const b = Math.floor(Math.min(1, flow) * pts.length);
      if (b - a > 1){
        ctx.beginPath();
        const s0 = this.px(pts[a]);
        ctx.moveTo(s0.x, s0.y);
        for (let i=a+1;i<b;i++){ const p = this.px(pts[i]); ctx.lineTo(p.x, p.y); }
        ctx.strokeStyle = 'rgba(255,255,255,0.95)';
        ctx.lineWidth = lw * 1.25;
        ctx.shadowColor = '#fff'; ctx.shadowBlur = 18;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _drawSourceStar(){
    const { ctx } = this;
    const p = this.px(this.path[0]);
    const base = Math.max(9, this.w * 0.012);
    const pulse = 1 + Math.sin(this.t * 0.0022) * 0.10;
    const r = base * pulse;

    ctx.save();
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r*4.5);
    g.addColorStop(0,   'rgba(255, 235, 170, 0.95)');
    g.addColorStop(0.22,'rgba(255, 200, 90, 0.55)');
    g.addColorStop(0.6, 'rgba(255, 150, 60, 0.16)');
    g.addColorStop(1,   'rgba(255, 120, 40, 0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(p.x, p.y, r*4.5, 0, TAU); ctx.fill();

    ctx.fillStyle = '#fff6dc';
    ctx.shadowColor = '#ffd76a'; ctx.shadowBlur = 24;
    ctx.beginPath(); ctx.arc(p.x, p.y, r*0.62, 0, TAU); ctx.fill();
    ctx.shadowBlur = 0;

    // Orbit ring — reads as "home system".
    ctx.strokeStyle = 'rgba(255, 215, 106, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, r*2.3, r*0.85, Math.sin(this.t*0.0004)*0.5, 0, TAU);
    ctx.stroke();

    // "Park here" beacon while studying — turns green once locked on.
    if (this.mode === 'study'){
      const ring = (this.t * 0.0011) % 1;
      const c = this.armed ? '107,255,176' : '255,235,170';
      ctx.strokeStyle = `rgba(${c},${0.6 * (1-ring)})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, r + ring * r * 4, 0, TAU); ctx.stroke();

      if (this.armed){
        ctx.strokeStyle = 'rgba(107,255,176,0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.x, p.y, r * 1.9, 0, TAU); ctx.stroke();
      }
    }
    ctx.restore();
  }

  _drawWormhole(){
    const { ctx } = this;
    const p = this.px(this.path[this.path.length-1]);
    const base = Math.max(14, this.w * 0.021);
    const hot = this.wormholeHot;
    const r = base * (hot ? 1.16 : 1) * (1 + Math.sin(this.wormholePulse*2.2) * 0.055);

    ctx.save();

    const g = ctx.createRadialGradient(p.x, p.y, r*0.1, p.x, p.y, r*2.6);
    g.addColorStop(0,   hot ? 'rgba(230,200,255,0.95)' : 'rgba(190,150,255,0.75)');
    g.addColorStop(0.35,'rgba(150, 90, 255, 0.40)');
    g.addColorStop(0.7, 'rgba(90, 40, 190, 0.16)');
    g.addColorStop(1,   'rgba(60, 20, 140, 0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(p.x, p.y, r*2.6, 0, TAU); ctx.fill();

    // Swirling accretion arcs.
    for (let i=0;i<4;i++){
      const rr = r * (0.42 + i*0.24);
      const rot = this.wormholePulse * (1.5 - i*0.22) + i*1.1;
      ctx.strokeStyle = `rgba(${190+i*12}, ${120+i*24}, 255, ${0.62 - i*0.11})`;
      ctx.lineWidth = Math.max(1.4, r*0.13 - i*0.6);
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, rr, rr*0.72, rot, 0.3, Math.PI*1.7);
      ctx.stroke();
    }

    // Event horizon.
    ctx.fillStyle = 'rgba(10, 2, 30, 0.92)';
    ctx.beginPath(); ctx.arc(p.x, p.y, r*0.36, 0, TAU); ctx.fill();
    ctx.strokeStyle = hot ? 'rgba(255,255,255,0.95)' : 'rgba(200,160,255,0.7)';
    ctx.lineWidth = hot ? 2.6 : 1.6;
    ctx.shadowColor = '#c08bff'; ctx.shadowBlur = hot ? 26 : 12;
    ctx.beginPath(); ctx.arc(p.x, p.y, r*0.36, 0, TAU); ctx.stroke();
    ctx.restore();

    if (this.mode === 'chart'){
      ctx.save();
      ctx.font = `600 ${Math.max(9, this.w*0.0092)}px Orbitron, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = hot ? 'rgba(255,255,255,0.96)' : 'rgba(200,160,255,0.66)';
      ctx.letterSpacing = '2px';
      ctx.fillText(hot ? 'CLICK TO DIVE' : 'WORMHOLE', p.x, p.y + r*2.2);
      ctx.restore();
    }
  }

  _drawTrail(pts, color, alpha = 1, glow = false, weight = 1){
    const { ctx } = this;
    if (pts.length < 2) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    if (glow){
      ctx.beginPath();
      const p0 = this.px(pts[0]); ctx.moveTo(p0.x, p0.y);
      for (let i=1;i<pts.length;i++){ const p = this.px(pts[i]); ctx.lineTo(p.x, p.y); }
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha * 0.20;
      ctx.lineWidth = Math.max(6, this.w*0.010) * weight;
      ctx.stroke();
      ctx.globalAlpha = alpha;
    }

    ctx.beginPath();
    const q0 = this.px(pts[0]); ctx.moveTo(q0.x, q0.y);
    for (let i=1;i<pts.length;i++){ const p = this.px(pts[i]); ctx.lineTo(p.x, p.y); }
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, this.w*0.0028) * weight;
    ctx.shadowColor = color; ctx.shadowBlur = glow ? 12 : 6;
    ctx.stroke();
    ctx.restore();
  }

  _drawShip(pt, angle, color, thrusting){
    const { ctx } = this;
    const p = this.px(pt);
    const s = Math.max(9, this.w * 0.0125);

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(angle);

    if (thrusting){
      const fl = 0.6 + Math.random()*0.6;
      const fg = ctx.createLinearGradient(-s*0.6, 0, -s*(1.1+fl), 0);
      fg.addColorStop(0, 'rgba(255,220,150,0.85)');
      fg.addColorStop(0.4, 'rgba(255,140,60,0.5)');
      fg.addColorStop(1, 'rgba(255,80,20,0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(-s*0.55, -s*0.28);
      ctx.lineTo(-s*(1.1+fl), 0);
      ctx.lineTo(-s*0.55, s*0.28);
      ctx.closePath(); ctx.fill();
    }

    // Hull.
    ctx.shadowColor = color; ctx.shadowBlur = 14;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(s*1.05, 0);
    ctx.lineTo(-s*0.55, -s*0.62);
    ctx.lineTo(-s*0.25, 0);
    ctx.lineTo(-s*0.55, s*0.62);
    ctx.closePath();
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath();
    ctx.moveTo(s*0.72, 0);
    ctx.lineTo(s*0.05, -s*0.20);
    ctx.lineTo(s*0.05, s*0.20);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawParticles(){
    const { ctx } = this;
    ctx.save();
    for (const p of this.particles){
      const a = Math.max(0, p.life / p.max);
      const pt = this.px(p);
      ctx.globalAlpha = a * 0.85;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, p.r * a, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ---------------- reveal / replay ---------------- */

  /**
   * Draw each pilot's recorded flight up to replayT (ms of original
   * flight time). game.js advances replayT at 5x wall-clock.
   */
  _drawReplays(){
    const { ctx } = this;
    for (let i=0; i<this.replays.length; i++){
      const r = this.replays[i];
      if (!r.points || r.points.length < 2) continue;

      const sliced = this._sliceByTime(r.points, this.replayT);
      if (sliced.length < 2){
        if (sliced.length === 1) this._drawShip(sliced[0], 0, r.color, false);
        continue;
      }

      this._drawTrail(sliced, r.color, 1, true, 1.35);

      const a = sliced[sliced.length-2], b = sliced[sliced.length-1];
      // Angle in stage pixels, not normalized units, so the ship points true.
      const angle = Math.atan2((b.y - a.y) * this.h, (b.x - a.x) * this.w);
      const moving = !this.replayDone;
      this._drawShip(b, isFinite(angle) ? angle : 0, r.color, moving);

      if (moving && Math.random() < 0.4) this.thrust(b, r.color, angle);

      // Callsign tag riding along with the ship. Every ship converges on
      // the same wormhole, so stagger the tags by index or they collide.
      ctx.save();
      const p = this.px(b);
      const fs = Math.max(8, this.w*0.0080);
      ctx.font = `600 ${fs}px Orbitron, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = r.color;
      ctx.globalAlpha = 0.9;
      ctx.shadowColor = 'rgba(0,0,0,0.95)'; ctx.shadowBlur = 5;
      ctx.fillText(r.name.toUpperCase(), p.x, p.y - Math.max(14, this.w*0.019) - i * fs * 1.25);
      ctx.restore();
    }
  }

  _sliceByTime(points, tMs){
    const out = [];
    for (let i=0;i<points.length;i++){
      const p = points[i];
      if (p.t <= tMs){ out.push(p); continue; }
      // Interpolate the final partial segment for smooth motion.
      if (i > 0){
        const prev = points[i-1];
        const span = p.t - prev.t;
        const f = span > 0 ? (tMs - prev.t) / span : 0;
        out.push({ x: prev.x + (p.x-prev.x)*f, y: prev.y + (p.y-prev.y)*f, t: tMs });
      }
      break;
    }
    if (out.length === 0 && points.length) out.push(points[0]);
    return out;
  }
}
