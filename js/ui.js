/* ============================================================
   ui.js — DOM plumbing: screens, toasts, audio console
   ============================================================ */

import { audio } from './audio.js';

export const $  = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export const PLAYER_COLORS = [
  { key:'ion',     hex:'#8ef4ff', name:'Ion Blue' },
  { key:'solar',   hex:'#ffd76a', name:'Solar Gold' },
  { key:'plasma',  hex:'#c08bff', name:'Plasma Violet' },
  { key:'verdant', hex:'#6bffb0', name:'Verdant Green' },
  { key:'ember',   hex:'#ff8a5c', name:'Ember Orange' },
  { key:'rose',    hex:'#ff6b9d', name:'Nebula Rose' }
];

export const colorOf = (i) => PLAYER_COLORS[((i % PLAYER_COLORS.length) + PLAYER_COLORS.length) % PLAYER_COLORS.length].hex;

/* ---------------- screens ---------------- */

export function showScreen(id){
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === id));
}

/* ---------------- toast ---------------- */

let toastTimer = null;
export function toast(msg, kind = ''){
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast show' + (kind ? ' ' + kind : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=> { el.className = 'toast' + (kind ? ' ' + kind : ''); }, 2400);
}

/* ---------------- ship glyph for lists ---------------- */

export function shipSVG(color){
  return `<svg class="crew-ship" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M22 12 L6 4 L9 12 L6 20 Z" fill="${color}" opacity="0.95"/>
    <path d="M16 12 L9.5 9 L9.5 15 Z" fill="rgba(255,255,255,0.9)"/>
  </svg>`;
}

/* ---------------- audio console ---------------- */

export function initAudioUI(){
  const modal   = $('#audio-modal');
  const btn     = $('#audio-btn');
  const musicIn = $('#music-vol');
  const fxIn    = $('#fx-vol');
  const musicVal= $('#music-val');
  const fxVal   = $('#fx-val');

  const paint = (input) => {
    input.style.setProperty('--fill', input.value + '%');
  };

  musicIn.value = Math.round(audio.musicVolume * 100);
  fxIn.value    = Math.round(audio.fxVolume * 100);
  musicVal.textContent = musicIn.value + '%';
  fxVal.textContent    = fxIn.value + '%';
  paint(musicIn); paint(fxIn);

  const refreshMuteState = ()=>{
    btn.classList.toggle('muted', audio.musicVolume === 0 && audio.fxVolume === 0);
  };
  refreshMuteState();

  musicIn.addEventListener('input', ()=>{
    const v = +musicIn.value;
    musicVal.textContent = v + '%';
    paint(musicIn);
    audio.setMusicVolume(v / 100);
    refreshMuteState();
  });

  fxIn.addEventListener('input', ()=>{
    const v = +fxIn.value;
    fxVal.textContent = v + '%';
    paint(fxIn);
    audio.setFxVolume(v / 100);
    refreshMuteState();
  });

  let fxPreviewTimer = null;
  fxIn.addEventListener('change', ()=>{
    clearTimeout(fxPreviewTimer);
    fxPreviewTimer = setTimeout(()=> audio.play('tick'), 40);
  });

  const open = ()=>{
    modal.classList.remove('hidden');
    audio.play('click');
  };
  const close = ()=>{
    modal.classList.add('hidden');
    audio.play('back');
  };

  btn.addEventListener('click', open);
  $$('[data-close-modal]', modal).forEach(el => el.addEventListener('click', close));
  $('#test-fx').addEventListener('click', ()=> audio.play('warp'));

  document.addEventListener('keydown', (e)=>{
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) close();
  });
}

/* ---------------- global gesture bootstrap ---------------- */

export function initAudioGesture(){
  const boot = ()=>{
    audio.init($('#bgm'));
    audio.startMusic();
    window.removeEventListener('pointerdown', boot);
    window.removeEventListener('keydown', boot);
  };
  window.addEventListener('pointerdown', boot, { once:false });
  window.addEventListener('keydown', boot, { once:false });
}

/* Click/hover chirps on every button, without wiring each one. */
export function initButtonSounds(){
  document.addEventListener('pointerdown', (e)=>{
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.id === 'audio-btn' || b.hasAttribute('data-close-modal')) return;
    audio.play('click');
  });
  document.addEventListener('pointerover', (e)=>{
    const b = e.target.closest('button, .color-swatch');
    if (!b || b.disabled) return;
    if (b === initButtonSounds._last) return;
    initButtonSounds._last = b;
    audio.play('hover');
  });
  document.addEventListener('pointerout', (e)=>{
    if (e.target.closest('button, .color-swatch') === initButtonSounds._last) initButtonSounds._last = null;
  });
}

/* ---------------- page starfield ---------------- */

export function initStarfield(){
  const cv = $('#starfield');
  const ctx = cv.getContext('2d');
  let stars = [], w = 0, h = 0, dpr = 1;

  const build = ()=>{
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth; h = window.innerHeight;
    cv.width = Math.floor(w*dpr); cv.height = Math.floor(h*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const count = Math.round((w*h) / 6200);
    stars = [];
    for (let i=0;i<count;i++){
      const depth = Math.random();
      stars.push({
        x: Math.random()*w, y: Math.random()*h,
        r: depth*1.5 + 0.25,
        a: depth*0.6 + 0.12,
        sp: depth*10 + 1.5,
        tw: Math.random()*Math.PI*2,
        tws: Math.random()*1.4 + 0.4
      });
    }
  };
  build();
  window.addEventListener('resize', build);

  let last = performance.now();
  const frame = (now)=>{
    const dt = Math.min(80, now - last) / 1000; last = now;
    ctx.clearRect(0,0,w,h);
    for (const s of stars){
      s.x -= s.sp * dt;
      if (s.x < -2){ s.x = w + 2; s.y = Math.random()*h; }
      s.tw += s.tws * dt;
      const a = s.a * (0.6 + 0.4*Math.sin(s.tw));
      ctx.globalAlpha = a;
      ctx.fillStyle = '#dcecff';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI*2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/* ---------------- clipboard ---------------- */

export async function copyText(text){
  try{
    if (navigator.clipboard && window.isSecureContext){
      await navigator.clipboard.writeText(text);
      return true;
    }
  }catch(e){ /* fall through to legacy path */ }

  try{
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  }catch(e){ return false; }
}
