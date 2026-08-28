/* ============================================================
   audio.js — synthesized FX bus + looping music bus
   All sound effects are computed in JS via the Web Audio API.
   ============================================================ */

const STORE_KEY = 'starcharters.audio';

class AudioSystem {
  constructor(){
    this.ctx = null;
    this.fxGain = null;
    this.musicEl = null;
    this.musicSrc = null;
    this.musicGain = null;
    this.noiseBuffer = null;
    this.engine = null;
    this.started = false;

    const saved = this._load();
    this.fxVolume = saved.fx;
    this.musicVolume = saved.music;
  }

  _load(){
    try{
      const raw = localStorage.getItem(STORE_KEY);
      if (raw){
        const o = JSON.parse(raw);
        return {
          fx: typeof o.fx === 'number' ? o.fx : 0.7,
          music: typeof o.music === 'number' ? o.music : 0.45
        };
      }
    }catch(e){ /* storage unavailable */ }
    return { fx: 0.7, music: 0.45 };
  }

  _save(){
    try{
      localStorage.setItem(STORE_KEY, JSON.stringify({ fx:this.fxVolume, music:this.musicVolume }));
    }catch(e){ /* ignore */ }
  }

  /* Must be called from a user gesture the first time. */
  init(musicEl){
    if (this.ctx) { this.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();

    this.fxGain = this.ctx.createGain();
    this.fxGain.gain.value = this.fxVolume;
    this.fxGain.connect(this.ctx.destination);

    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = this.musicVolume;
    this.musicGain.connect(this.ctx.destination);

    if (musicEl){
      this.musicEl = musicEl;
      try{
        this.musicSrc = this.ctx.createMediaElementSource(musicEl);
        this.musicSrc.connect(this.musicGain);
      }catch(e){
        // Fall back to element volume if routing fails.
        this.musicSrc = null;
        musicEl.volume = this.musicVolume;
      }
    }

    // 2 seconds of white noise, reused by every noise-based effect.
    const len = this.ctx.sampleRate * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuffer.getChannelData(0);
    for (let i=0;i<len;i++) d[i] = Math.random()*2 - 1;
  }

  resume(){
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  startMusic(){
    if (!this.musicEl) return;
    this.started = true;
    this.musicEl.loop = true;
    if (!this.musicSrc) this.musicEl.volume = this.musicVolume;
    const p = this.musicEl.play();
    if (p && p.catch) p.catch(()=>{ /* awaiting gesture */ });
  }

  setFxVolume(v){
    this.fxVolume = Math.max(0, Math.min(1, v));
    if (this.fxGain) this.fxGain.gain.setTargetAtTime(this.fxVolume, this.ctx.currentTime, 0.01);
    this._save();
  }

  setMusicVolume(v){
    this.musicVolume = Math.max(0, Math.min(1, v));
    if (this.musicGain) this.musicGain.gain.setTargetAtTime(this.musicVolume, this.ctx.currentTime, 0.05);
    else if (this.musicEl) this.musicEl.volume = this.musicVolume;
    this._save();
  }

  /* ---------- low level helpers ---------- */

  _t(){ return this.ctx.currentTime; }

  _osc({ type='sine', freq=440, freqEnd=null, start=0, dur=0.2, peak=0.3,
         attack=0.006, decay=null, dest=null, detune=0, curve='exp' }){
    if (!this.ctx) return;
    const t0 = this._t() + start;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.detune.value = detune;
    o.frequency.setValueAtTime(freq, t0);
    if (freqEnd !== null){
      if (curve === 'exp' && freq > 0 && freqEnd > 0)
        o.frequency.exponentialRampToValueAtTime(freqEnd, t0 + dur);
      else
        o.frequency.linearRampToValueAtTime(freqEnd, t0 + dur);
    }
    const dec = decay === null ? dur : decay;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + dec);
    o.connect(g);
    g.connect(dest || this.fxGain);
    o.start(t0);
    o.stop(t0 + attack + dec + 0.05);
    return { o, g };
  }

  _noise({ start=0, dur=0.3, peak=0.3, type='lowpass', freq=1200, freqEnd=null,
           q=1, attack=0.005, dest=null }){
    if (!this.ctx || !this.noiseBuffer) return;
    const t0 = this._t() + start;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuffer;
    s.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t0);
    if (freqEnd !== null) f.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f); f.connect(g); g.connect(dest || this.fxGain);
    s.start(t0);
    s.stop(t0 + dur + 0.06);
    return { s, f, g };
  }

  /* ---------- effects ---------- */

  play(name, opt){
    if (!this.ctx) return;
    this.resume();
    const fn = this['fx_' + name];
    if (fn) fn.call(this, opt || {});
  }

  fx_hover(){
    this._osc({ type:'sine', freq:1180, freqEnd:1500, dur:0.06, peak:0.045, decay:0.05 });
  }

  fx_click(){
    this._osc({ type:'square', freq:640, freqEnd:900, dur:0.05, peak:0.10, decay:0.05 });
    this._osc({ type:'sine',   freq:1300, freqEnd:1900, dur:0.07, peak:0.06, decay:0.07 });
    this._noise({ dur:0.05, peak:0.035, type:'highpass', freq:2600 });
  }

  fx_back(){
    this._osc({ type:'triangle', freq:520, freqEnd:300, dur:0.13, peak:0.10, decay:0.13 });
  }

  fx_error(){
    this._osc({ type:'sawtooth', freq:180, freqEnd:110, dur:0.28, peak:0.13, decay:0.26 });
    this._osc({ type:'square',   freq:92,  freqEnd:70,  dur:0.30, peak:0.08, decay:0.30 });
  }

  fx_join(){
    [660, 880, 1320].forEach((f,i)=>{
      this._osc({ type:'sine', freq:f, dur:0.16, peak:0.10, decay:0.18, start:i*0.055 });
    });
  }

  fx_leave(){
    [880, 620, 440].forEach((f,i)=>{
      this._osc({ type:'sine', freq:f, dur:0.14, peak:0.08, decay:0.16, start:i*0.055 });
    });
  }

  fx_copy(){
    this._osc({ type:'sine', freq:1046, dur:0.09, peak:0.11, decay:0.10 });
    this._osc({ type:'sine', freq:1568, dur:0.13, peak:0.09, decay:0.15, start:0.07 });
  }

  /* Countdown blip; `last` gives the higher "go" pitch. */
  fx_tick({ last=false } = {}){
    const f = last ? 1046 : 660;
    this._osc({ type:'triangle', freq:f, dur:0.1, peak:last?0.18:0.12, decay:0.14 });
    this._osc({ type:'sine', freq:f*2, dur:0.08, peak:0.05, decay:0.1 });
  }

  /* Star lane materializes on screen. */
  fx_chartReveal(){
    this._noise({ dur:0.75, peak:0.10, type:'bandpass', freq:400, freqEnd:4200, q:1.4 });
    this._osc({ type:'sine', freq:220, freqEnd:880, dur:0.7, peak:0.09, decay:0.75 });
    this._osc({ type:'sine', freq:330, freqEnd:1320, dur:0.7, peak:0.05, decay:0.75, start:0.06 });
  }

  /* Lane vanishes — you're flying blind now. */
  fx_chartHide(){
    this._noise({ dur:0.5, peak:0.10, type:'lowpass', freq:5000, freqEnd:180, q:1 });
    this._osc({ type:'sine', freq:660, freqEnd:120, dur:0.45, peak:0.10, decay:0.5 });
  }

  /* Continuous thruster rumble while charting. */
  startEngine(){
    if (!this.ctx || this.engine) return;
    this.resume();
    const t = this._t();
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer; src.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 340; lp.Q.value = 3.0;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.020, t + 0.35);

    const sub = this.ctx.createOscillator();
    sub.type = 'sine'; sub.frequency.value = 62;
    const subG = this.ctx.createGain();
    subG.gain.setValueAtTime(0.0001, t);
    subG.gain.exponentialRampToValueAtTime(0.030, t + 0.35);

    src.connect(lp); lp.connect(g); g.connect(this.fxGain);
    sub.connect(subG); subG.connect(this.fxGain);
    src.start(t); sub.start(t);
    this.engine = { src, sub, g, subG, lp };
  }

  /* speed: 0..1 — modulates thruster brightness and pitch. */
  setEngineIntensity(speed){
    if (!this.engine) return;
    const t = this._t();
    const s = Math.max(0, Math.min(1, speed));
    this.engine.lp.frequency.setTargetAtTime(300 + s*1500, t, 0.06);
    this.engine.g.gain.setTargetAtTime(0.016 + s*0.055, t, 0.06);
    this.engine.subG.gain.setTargetAtTime(0.024 + s*0.030, t, 0.08);
    this.engine.sub.frequency.setTargetAtTime(56 + s*40, t, 0.08);
  }

  stopEngine(){
    if (!this.engine) return;
    const e = this.engine; this.engine = null;
    const t = this._t();
    try{
      e.g.gain.cancelScheduledValues(t);
      e.g.gain.setTargetAtTime(0.0001, t, 0.06);
      e.subG.gain.cancelScheduledValues(t);
      e.subG.gain.setTargetAtTime(0.0001, t, 0.06);
      e.src.stop(t + 0.4); e.sub.stop(t + 0.4);
    }catch(err){ /* already stopped */ }
  }

  /* Diving the wormhole — the payoff sound. */
  fx_warp(){
    this._osc({ type:'sawtooth', freq:110, freqEnd:1760, dur:0.55, peak:0.11, decay:0.6 });
    this._osc({ type:'sine',     freq:220, freqEnd:3520, dur:0.55, peak:0.08, decay:0.6, start:0.03 });
    this._noise({ dur:0.8, peak:0.13, type:'bandpass', freq:300, freqEnd:6000, q:2.2 });
    [1046, 1318, 1568, 2093].forEach((f,i)=>{
      this._osc({ type:'sine', freq:f, dur:0.5, peak:0.075, decay:0.55, start:0.34 + i*0.045 });
    });
  }

  /* Ran out of time. */
  fx_timeout(){
    this._osc({ type:'sawtooth', freq:300, freqEnd:70, dur:0.7, peak:0.13, decay:0.75 });
    this._noise({ dur:0.6, peak:0.08, type:'lowpass', freq:900, freqEnd:100 });
  }

  /* Replay flyby — pitched per player index so the ships sing in a chord. */
  fx_trail({ i=0 } = {}){
    const base = [523, 587, 659, 784, 880, 988][i % 6];
    this._osc({ type:'sine', freq:base, freqEnd:base*1.5, dur:0.3, peak:0.055, decay:0.34 });
  }

  fx_scoreTick({ i=0 } = {}){
    this._osc({ type:'square', freq:900 + i*70, dur:0.035, peak:0.05, decay:0.05 });
  }

  fx_scoreReveal(){
    this._noise({ dur:0.3, peak:0.06, type:'highpass', freq:2000 });
    [784, 1046].forEach((f,i)=> this._osc({ type:'sine', freq:f, dur:0.28, peak:0.09, decay:0.3, start:i*0.08 }));
  }

  /* End of voyage. */
  fx_fanfare(){
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((f,i)=>{
      this._osc({ type:'triangle', freq:f, dur:0.45, peak:0.13, decay:0.5, start:i*0.13 });
      this._osc({ type:'sine',     freq:f*2, dur:0.35, peak:0.05, decay:0.4, start:i*0.13 });
    });
    this._osc({ type:'sine', freq:1046.5, dur:1.4, peak:0.11, decay:1.5, start:0.66 });
    this._osc({ type:'sine', freq:1568,   dur:1.4, peak:0.08, decay:1.5, start:0.66 });
    this._noise({ dur:1.0, peak:0.05, type:'highpass', freq:3000, start:0.6 });
  }

  fx_roundStart(){
    this._osc({ type:'sine', freq:440, freqEnd:880, dur:0.3, peak:0.10, decay:0.34 });
    this._noise({ dur:0.35, peak:0.06, type:'bandpass', freq:800, freqEnd:2600, q:1.5 });
  }
}

export const audio = new AudioSystem();
