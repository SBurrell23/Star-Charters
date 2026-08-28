/* ============================================================
   main.js — Star Charters game orchestrator

   Host is authoritative: it generates each lane, collects every
   pilot's flown trail, scores them, and broadcasts the results.
   Clients render and report; they never compute their own score.
   ============================================================ */

import { audio } from './audio.js';
import { HostNet, ClientNet } from './net.js';
import { generatePath, DIFFICULTIES } from './path.js';
import { scoreRun, tolerance } from './scoring.js';
import { Renderer } from './render.js';
import {
  $, $$, showScreen, toast, shipSVG, copyText,
  PLAYER_COLORS, colorOf,
  initAudioUI, initAudioGesture, initButtonSounds, initStarfield
} from './ui.js';

/* ---------------- constants ---------------- */

const MAX_PLAYERS = 6;
const HOST_ID = 'HOST';
const INTRO_MS = 2000;
const REPLAY_SPEED = 5;          // "5x speed" replay of every flight
const REPLAY_HOLD_MS = 900;
const MAX_RUN_POINTS = 200;      // sent over the wire per pilot per leg
const RING_CIRC = 119.38;

const SETTING_LIMITS = {
  rounds:    { min:1,  max:12, step:1 },
  chartTime: { min:4,  max:30, step:1 },
  studyTime: { min:2,  max:15, step:1 },
  pathWidth: { min:4,  max:40, step:2 }
};

const DEFAULT_SETTINGS = {
  rounds: 5,
  chartTime: 10,
  studyTime: 5,
  pathWidth: 10,
  difficulty: 1
};

/* ---------------- state ---------------- */

const G = {
  role: null,            // 'host' | 'client'
  net: null,
  myId: HOST_ID,
  myName: 'NOVA',
  myColor: 0,
  players: [],           // [{id,name,colorIdx,total,connected}]
  settings: { ...DEFAULT_SETTINGS },
  round: 0,
  phase: 'idle',
  path: null,
  run: null,             // {points:[{x,y,t}], completed, elapsed, started}
  submissions: new Map(),// host only: id -> run
  entries: null,         // last results
  finished: false,
  renderer: null,
  timer: null,
  hostFallback: null,
  pointer: { x:0.5, y:0.5, inside:false },
  armed: false
};

/* ---------------- boot ---------------- */

initStarfield();
initAudioGesture();
initAudioUI();
initButtonSounds();

G.renderer = new Renderer($('#game-canvas'), $('#game-stage'));
G.renderer.resize();
G.renderer.start();

restoreIdentity();
renderColorPicker();
wireHome();
wireLobby();
wireGame();
wireFinal();

/* ============================================================
   IDENTITY
   ============================================================ */

function restoreIdentity(){
  let name = '';
  let color = Math.floor(Math.random() * PLAYER_COLORS.length);
  try{
    name = localStorage.getItem('starcharters.name') || '';
    const c = localStorage.getItem('starcharters.color');
    if (c !== null && !isNaN(+c)) color = +c;
  }catch(e){ /* storage unavailable */ }

  if (!name) name = randomCallsign();
  G.myName = name;
  G.myColor = color;
  $('#name-input').value = name;
}

function randomCallsign(){
  const a = ['NOVA','ORION','VEGA','LYRA','ATLAS','ZENITH','QUASAR','PULSAR','COMET','RIGEL','ALTAIR','DRACO'];
  return a[Math.floor(Math.random()*a.length)];
}

function persistIdentity(){
  try{
    localStorage.setItem('starcharters.name', G.myName);
    localStorage.setItem('starcharters.color', String(G.myColor));
  }catch(e){ /* ignore */ }
}

function renderColorPicker(){
  const wrap = $('#color-picker');
  wrap.innerHTML = '';
  PLAYER_COLORS.forEach((c, i)=>{
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'color-swatch' + (i === G.myColor ? ' selected' : '');
    b.style.setProperty('--sw', c.hex);
    b.title = c.name;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', i === G.myColor ? 'true' : 'false');
    b.addEventListener('click', ()=>{
      G.myColor = i;
      persistIdentity();
      renderColorPicker();
      if (G.net && G.role === 'client') G.net.send({ t:'color', colorIdx:i });
      if (G.role === 'host'){
        const me = playerById(HOST_ID);
        if (me){ me.colorIdx = resolveColor(i, HOST_ID); renderCrew(); broadcastLobby(); }
      }
    });
    wrap.appendChild(b);
  });
}

/* ============================================================
   HOME SCREEN
   ============================================================ */

function wireHome(){
  const nameIn = $('#name-input');
  nameIn.addEventListener('input', ()=>{
    G.myName = nameIn.value.toUpperCase().replace(/[^A-Z0-9 _-]/g, '').slice(0,14);
    if (nameIn.value !== G.myName) nameIn.value = G.myName;
    persistIdentity();
  });

  $('#host-btn').addEventListener('click', startHosting);

  const codeIn = $('#code-input');
  codeIn.addEventListener('input', ()=>{
    codeIn.value = codeIn.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0,5);
  });
  codeIn.addEventListener('keydown', (e)=>{ if (e.key === 'Enter') $('#join-btn').click(); });

  $('#join-btn').addEventListener('click', ()=>{
    const code = codeIn.value.trim().toUpperCase();
    if (code.length !== 5){
      homeStatus('Enter the 5-character voyage code.', 'err');
      audio.play('error');
      return;
    }
    startJoining(code);
  });
}

function homeStatus(msg, kind = ''){
  const el = $('#home-status');
  el.textContent = msg;
  el.className = 'hint' + (kind ? ' ' + kind : '');
}

function setHomeBusy(busy){
  $('#host-btn').disabled = busy;
  $('#join-btn').disabled = busy;
}

/* ============================================================
   HOSTING
   ============================================================ */

function startHosting(){
  if (!G.myName) G.myName = randomCallsign();
  setHomeBusy(true);
  homeStatus('Opening a comms channel…');

  G.role = 'host';
  G.myId = HOST_ID;
  G.settings = { ...DEFAULT_SETTINGS };
  G.players = [{ id:HOST_ID, name:G.myName, colorIdx:G.myColor, total:0, connected:true }];
  G.round = 0;
  G.finished = false;

  const net = new HostNet();
  G.net = net;

  net.on('open', (code)=>{
    setHomeBusy(false);
    $('#lobby-code').textContent = code;
    // Never yank the view out of a live voyage if this arrives late.
    if (G.round !== 0 || G.finished) return;
    showScreen('screen-lobby');
    renderCrew();
    renderSettings();
    lobbyStatus('You are the flight director. Set the plan and launch.');
    audio.play('join');
  });

  net.on('peer-open', (peerId)=>{
    // Registration completes on their 'hello'.
  });

  net.on('reopen', ()=>{
    console.log('[net] host re-attached to the broker');
  });

  net.on('data', (peerId, msg)=> hostHandle(peerId, msg));

  net.on('peer-close', (peerId)=>{
    const p = playerById(peerId);
    if (!p) return;
    G.players = G.players.filter(x => x.id !== peerId);
    G.submissions.delete(peerId);
    audio.play('leave');
    toast(`${p.name} lost contact`);
    renderCrew(); renderPilotStrip(); broadcastLobby();
    if (G.phase === 'wait' || G.phase === 'chart') maybeFinalizeRound();
  });

  net.on('error', (err)=>{
    setHomeBusy(false);
    console.error('host error', err);
    homeStatus('Could not open a channel. Check your connection and retry.', 'err');
    audio.play('error');
    showScreen('screen-home');
  });

  net.start();
}

function hostHandle(peerId, msg){
  if (!msg || typeof msg !== 'object') return;

  switch (msg.t){
    case 'hello': {
      if (G.round > 0 || G.finished){
        G.net.send(peerId, { t:'reject', reason:'The voyage is already underway.' });
        setTimeout(()=> G.net.kick(peerId), 400);
        return;
      }
      if (G.players.length >= MAX_PLAYERS){
        G.net.send(peerId, { t:'reject', reason:'This voyage is at full crew.' });
        setTimeout(()=> G.net.kick(peerId), 400);
        return;
      }
      const name = sanitizeName(msg.name) || 'PILOT';
      const colorIdx = resolveColor(msg.colorIdx | 0, peerId);
      G.players.push({ id:peerId, name, colorIdx, total:0, connected:true });

      G.net.send(peerId, {
        t:'welcome',
        id: peerId,
        players: publicPlayers(),
        settings: G.settings
      });
      broadcastLobby();
      renderCrew();
      audio.play('join');
      toast(`${name} docked`);
      break;
    }

    case 'color': {
      const p = playerById(peerId);
      if (!p || G.round > 0) return;
      p.colorIdx = resolveColor(msg.colorIdx | 0, peerId);
      renderCrew();
      broadcastLobby();
      break;
    }

    case 'submit': {
      if (msg.round !== G.round) return;
      if (G.submissions.has(peerId)) return;
      G.submissions.set(peerId, {
        points: sanitizeRun(msg.points),
        completed: !!msg.completed,
        elapsed: Math.max(0, +msg.elapsed || 0)
      });
      broadcastProgress();
      renderPilotStrip();
      maybeFinalizeRound();
      break;
    }
  }
}

function sanitizeName(n){
  return String(n || '').toUpperCase().replace(/[^A-Z0-9 _-]/g, '').slice(0, 14).trim();
}

function sanitizeRun(pts){
  if (!Array.isArray(pts)) return [];
  const out = [];
  for (const p of pts.slice(0, MAX_RUN_POINTS + 20)){
    const x = +p.x, y = +p.y, t = +p.t;
    if (!isFinite(x) || !isFinite(y) || !isFinite(t)) continue;
    out.push({ x: clamp01(x), y: clamp01(y), t: Math.max(0, t) });
  }
  return out;
}

const clamp01 = (v) => v < 0 ? 0 : (v > 1 ? 1 : v);

/* Give a joining pilot the colour they asked for, or the next free one. */
function resolveColor(want, forId){
  const taken = new Set(G.players.filter(p => p.id !== forId).map(p => p.colorIdx));
  let idx = ((want % PLAYER_COLORS.length) + PLAYER_COLORS.length) % PLAYER_COLORS.length;
  for (let i=0;i<PLAYER_COLORS.length;i++){
    const c = (idx + i) % PLAYER_COLORS.length;
    if (!taken.has(c)) return c;
  }
  return idx;
}

function publicPlayers(){
  return G.players.map(p => ({ id:p.id, name:p.name, colorIdx:p.colorIdx, total:p.total }));
}

function broadcastLobby(){
  if (G.role !== 'host' || !G.net) return;
  G.net.broadcast({ t:'lobby', players: publicPlayers(), settings: G.settings });
}

function broadcastProgress(){
  if (G.role !== 'host' || !G.net) return;
  G.net.broadcast({ t:'progress', done: Array.from(G.submissions.keys()) });
}

/* ============================================================
   JOINING
   ============================================================ */

function startJoining(code){
  if (!G.myName) G.myName = randomCallsign();
  setHomeBusy(true);
  homeStatus('Hailing voyage ' + code + '…');

  G.role = 'client';
  G.round = 0;
  G.finished = false;

  const net = new ClientNet();
  G.net = net;

  net.on('open', ()=>{
    net.send({ t:'hello', name:G.myName, colorIdx:G.myColor });
  });

  net.on('data', (msg)=> clientHandle(msg));

  net.on('close', ()=>{
    if (G.role !== 'client') return;
    toast('Host signal lost', 'err');
    audio.play('error');
    leaveToHome('The host ended the voyage.');
  });

  net.on('error', (err)=>{
    setHomeBusy(false);
    const type = err && err.type;
    let m = 'Could not reach that voyage.';
    if (type === 'peer-unavailable') m = 'No voyage found with that code.';
    else if (type === 'timeout') m = 'Connection timed out. Check the code and try again.';
    else if (type === 'network') m = 'Network unreachable. Check your connection.';
    homeStatus(m, 'err');
    audio.play('error');
    if (G.net){ G.net.destroy(); G.net = null; }
    G.role = null;
  });

  net.join(code);
}

function clientHandle(msg){
  if (!msg || typeof msg !== 'object') return;

  switch (msg.t){
    case 'welcome': {
      setHomeBusy(false);
      G.myId = msg.id;
      G.players = msg.players;
      G.settings = msg.settings;
      const me = playerById(G.myId);
      if (me) G.myColor = me.colorIdx;
      renderColorPicker();
      $('#lobby-code').textContent = G.net.code;
      showScreen('screen-lobby');
      renderCrew(); renderSettings();
      lobbyStatus('Awaiting the flight director.');
      audio.play('join');
      break;
    }

    case 'reject': {
      setHomeBusy(false);
      homeStatus(msg.reason || 'Docking refused.', 'err');
      audio.play('error');
      if (G.net){ G.net.destroy(); G.net = null; }
      G.role = null;
      break;
    }

    case 'lobby': {
      G.players = msg.players;
      G.settings = msg.settings;
      const me = playerById(G.myId);
      if (me) G.myColor = me.colorIdx;
      renderCrew(); renderSettings();
      break;
    }

    case 'round': {
      G.round = msg.n;
      G.settings = msg.settings;
      G.players = msg.players;
      beginRound(msg.path);
      break;
    }

    case 'progress': {
      G.submissions.clear();
      for (const id of (msg.done || [])) G.submissions.set(id, true);
      renderPilotStrip();
      break;
    }

    case 'results': {
      applyResults(msg);
      break;
    }

    case 'final': {
      G.players = msg.players;
      showFinal();
      break;
    }

    case 'lobbyReset': {
      G.players = msg.players;
      G.settings = msg.settings;
      G.round = 0;
      G.finished = false;
      showScreen('screen-lobby');
      renderCrew(); renderSettings();
      break;
    }
  }
}

/* ============================================================
   LOBBY
   ============================================================ */

function wireLobby(){
  $('#code-chip').addEventListener('click', async ()=>{
    const code = $('#lobby-code').textContent.trim();
    if (!code || code === '-----') return;
    const ok = await copyText(code);
    const chip = $('#code-chip');
    const hint = $('#code-chip-hint');
    if (ok){
      chip.classList.add('copied');
      hint.textContent = 'copied!';
      audio.play('copy');
      setTimeout(()=>{ chip.classList.remove('copied'); hint.textContent = 'click to copy'; }, 1800);
    }else{
      hint.textContent = 'press ctrl+c';
      audio.play('error');
    }
  });

  $$('.stepper').forEach(st=>{
    const key = st.dataset.setting;
    $$('.step-btn', st).forEach(b=>{
      b.addEventListener('click', ()=>{
        if (G.role !== 'host') return;
        const lim = SETTING_LIMITS[key];
        const delta = +b.dataset.delta;
        const next = Math.max(lim.min, Math.min(lim.max, G.settings[key] + delta));
        if (next === G.settings[key]) return;
        G.settings[key] = next;
        renderSettings();
        broadcastLobby();
      });
    });
  });

  $$('#difficulty-seg .seg-btn').forEach(b=>{
    b.addEventListener('click', ()=>{
      if (G.role !== 'host') return;
      G.settings.difficulty = +b.dataset.diff;
      renderSettings();
      broadcastLobby();
    });
  });

  $('#start-btn').addEventListener('click', ()=>{
    if (G.role !== 'host') return;
    G.players.forEach(p => p.total = 0);
    G.round = 0;
    G.finished = false;
    hostStartRound();
  });

  $('#leave-btn').addEventListener('click', ()=> leaveToHome());
}

function lobbyStatus(msg, kind = ''){
  const el = $('#lobby-status');
  el.textContent = msg;
  el.className = 'hint' + (kind ? ' ' + kind : '');
}

function renderCrew(){
  const list = $('#crew-list');
  list.innerHTML = '';
  G.players.forEach((p, i)=>{
    const li = document.createElement('li');
    li.className = 'crew-row';
    li.style.setProperty('--pc', colorOf(p.colorIdx));
    li.style.animationDelay = (i * 55) + 'ms';
    const tags = [];
    if (p.id === HOST_ID) tags.push('<span class="crew-tag host">Director</span>');
    if (p.id === G.myId) tags.push('<span class="crew-tag you">You</span>');
    li.innerHTML = shipSVG(colorOf(p.colorIdx)) +
      `<span class="crew-name">${escapeHtml(p.name)}</span>` + tags.join('');
    list.appendChild(li);
  });

  for (let i=G.players.length; i<MAX_PLAYERS; i++){
    const li = document.createElement('li');
    li.className = 'crew-empty';
    li.textContent = 'AWAITING PILOT';
    list.appendChild(li);
  }

  $('#crew-count').textContent = `${G.players.length} / ${MAX_PLAYERS}`;
}

function renderSettings(){
  $('#val-rounds').textContent    = G.settings.rounds;
  $('#val-chartTime').textContent = G.settings.chartTime;
  $('#val-studyTime').textContent = G.settings.studyTime;
  $('#val-pathWidth').textContent = G.settings.pathWidth;

  $$('#difficulty-seg .seg-btn').forEach(b=>{
    b.classList.toggle('active', +b.dataset.diff === G.settings.difficulty);
  });

  const isHost = G.role === 'host';
  $('#settings-list').classList.toggle('locked', !isHost);
  $('#settings-lock').textContent = isHost ? '' : 'director controlled';
  $('#start-btn').style.display = isHost ? '' : 'none';
  $('#leave-btn').textContent = isHost ? 'Close Dock' : 'Abandon Dock';
}

function escapeHtml(s){
  return String(s).replace(/[&<>"']/g, c => (
    { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]
  ));
}

function playerById(id){ return G.players.find(p => p.id === id); }

function leaveToHome(reason){
  clearTimer();
  clearTimeout(G.hostFallback);
  if (G.net){ G.net.destroy(); G.net = null; }
  G.role = null; G.round = 0; G.players = []; G.finished = false;
  G.submissions.clear();
  G.renderer.mode = 'idle';
  G.renderer.path = null;
  G.renderer.replays = null;
  $('#results-panel').classList.add('hidden');
  hideOverlay();
  setHomeBusy(false);
  homeStatus(reason || 'Up to 6 pilots per voyage.', reason ? 'err' : '');
  $('#lobby-code').textContent = '-----';
  showScreen('screen-home');
}

/* ============================================================
   ROUND FLOW
   ============================================================ */

function hostStartRound(){
  G.round++;
  G.submissions.clear();
  G.entries = null;

  const path = generatePath(G.settings.difficulty);
  G.net.broadcast({
    t:'round',
    n: G.round,
    path,
    settings: G.settings,
    players: publicPlayers()
  });

  beginRound(path);

  // Safety net: if a client never reports, score the leg anyway.
  clearTimeout(G.hostFallback);
  const budget = INTRO_MS + G.settings.studyTime*1000 + G.settings.chartTime*1000 + 6000;
  G.hostFallback = setTimeout(()=> finalizeRound(), budget);
}

function beginRound(path){
  G.path = path;
  G.run = { points: [], completed:false, elapsed:0, started:0 };
  G.armed = false;
  G.submissions.clear();

  const R = G.renderer;
  R.path = path;
  R.pathWidth = G.settings.pathWidth;
  R.tolerance = tolerance(G.settings.pathWidth, G.settings.difficulty);
  R.trail = null;
  R.ship = null;
  R.replays = null;
  R.replayDone = false;
  R.trailColor = colorOf(myColorIdx());
  R.particles.length = 0;

  $('#results-panel').classList.add('hidden');
  $('#game-stage').classList.remove('charting');
  showScreen('screen-game');
  G.renderer.resize();

  $('#hud-round').textContent = `Leg ${G.round} / ${G.settings.rounds}`;
  renderPilotStrip();

  phaseIntro();
}

function myColorIdx(){
  const me = playerById(G.myId);
  return me ? me.colorIdx : G.myColor;
}

/* ---- phase 1: leg announcement ---- */
function phaseIntro(){
  G.phase = 'intro';
  const R = G.renderer;
  R.mode = 'idle';
  R.showPath = false;
  setPhasePill('Approach');
  setTimerDisplay(null);
  audio.play('roundStart');

  showOverlay(
    `Leg ${G.round} of ${G.settings.rounds}`,
    DIFFICULTIES[G.settings.difficulty].name + ' Lane',
    'Memorize the lane, then fly it blind.'
  );

  runTimer(INTRO_MS, null, ()=>{
    hideOverlay();
    phaseStudy();
  });
}

/* ---- phase 2: memorize ---- */
function phaseStudy(){
  G.phase = 'study';
  const R = G.renderer;
  R.mode = 'study';
  R.showPath = true;
  R.pathReveal = 0;
  setPhasePill('Chart Uplink');
  audio.play('chartReveal');

  showHint('Park your ship on the home star');

  const total = G.settings.studyTime * 1000;
  runTimer(total, (remain)=>{
    const elapsed = total - remain;
    R.pathReveal = Math.min(1, elapsed / Math.min(900, total * 0.35));
    setTimerDisplay(remain, total, remain < 1600);
    checkArmed();
    R.armed = G.armed;
  }, ()=>{
    phaseChart();
  });
}

/* ---- phase 3: fly it blind ---- */
function phaseChart(){
  G.phase = 'chart';
  const R = G.renderer;
  R.mode = 'chart';
  R.showPath = false;
  R.pathReveal = 1;
  setPhasePill('Dead Reckoning');
  audio.play('chartHide');
  audio.startEngine();
  hideOverlay();

  $('#game-stage').classList.add('charting');

  const start = G.pointer.inside ? { ...G.pointer } : { ...G.path[0] };
  G.run = { points: [{ x:start.x, y:start.y, t:0 }], completed:false, elapsed:0, started: performance.now() };
  R.trail = G.run.points;
  R.ship = start;
  R.shipAngle = 0;

  const total = G.settings.chartTime * 1000;
  runTimer(total, (remain)=>{
    setTimerDisplay(remain, total, remain < 3000);
    if (remain < 3000) $('#phase-pill').classList.add('urgent');
  }, ()=>{
    if (G.phase === 'chart') endChart(false);
  });
}

function endChart(completed){
  if (G.phase !== 'chart') return;
  G.phase = 'wait';
  clearTimer();
  audio.stopEngine();
  $('#game-stage').classList.remove('charting');
  $('#phase-pill').classList.remove('urgent');

  G.run.completed = completed;
  G.run.elapsed = performance.now() - G.run.started;

  const R = G.renderer;
  if (completed){
    audio.play('warp');
    R.burst(G.path[G.path.length-1], '#c08bff', 34, 1.5);
    R.flash = 1;
  }else{
    audio.play('timeout');
  }

  setPhasePill('Telemetry');
  setTimerDisplay(null);
  showOverlay(
    completed ? 'Wormhole Breached' : 'Out of Time',
    'Awaiting Fleet',
    'Comparing every flight against the true lane…'
  );

  const payload = {
    t:'submit',
    round: G.round,
    points: compressRun(G.run.points),
    completed,
    elapsed: Math.round(G.run.elapsed)
  };

  if (G.role === 'host'){
    G.submissions.set(HOST_ID, {
      points: payload.points, completed, elapsed: payload.elapsed
    });
    broadcastProgress();
    renderPilotStrip();
    maybeFinalizeRound();
  }else{
    G.net.send(payload);
  }
}

/* Trim a flight down to something small enough to broadcast. */
function compressRun(points){
  if (points.length <= MAX_RUN_POINTS){
    return points.map(p => ({ x:+p.x.toFixed(4), y:+p.y.toFixed(4), t:Math.round(p.t) }));
  }
  const out = [];
  const stride = (points.length - 1) / (MAX_RUN_POINTS - 1);
  for (let i=0;i<MAX_RUN_POINTS;i++){
    const p = points[Math.round(i * stride)];
    out.push({ x:+p.x.toFixed(4), y:+p.y.toFixed(4), t:Math.round(p.t) });
  }
  out[out.length-1] = {
    x:+points[points.length-1].x.toFixed(4),
    y:+points[points.length-1].y.toFixed(4),
    t:Math.round(points[points.length-1].t)
  };
  return out;
}

/* ---- host scores the leg ---- */

function maybeFinalizeRound(){
  if (G.role !== 'host') return;
  const active = G.players.length;
  if (G.submissions.size >= active) finalizeRound();
}

function finalizeRound(){
  if (G.role !== 'host' || G.entries) return;
  clearTimeout(G.hostFallback);

  const tol = tolerance(G.settings.pathWidth, G.settings.difficulty);
  const limitMs = G.settings.chartTime * 1000;

  const entries = G.players.map(p=>{
    const sub = G.submissions.get(p.id) || { points:[], completed:false, elapsed:limitMs };
    const s = scoreRun(G.path, sub.points, {
      tolerance: tol,
      completed: sub.completed,
      elapsedMs: sub.elapsed,
      limitMs
    });
    p.total += s.total;
    return {
      id: p.id,
      name: p.name,
      colorIdx: p.colorIdx,
      points: sub.points,
      completed: sub.completed,
      score: s,
      total: p.total
    };
  });

  G.entries = entries;
  const payload = { t:'results', round:G.round, entries, players: publicPlayers() };
  G.net.broadcast(payload);
  applyResults(payload);
}

function applyResults(msg){
  G.entries = msg.entries;
  if (msg.players) G.players = msg.players;
  clearTimer();
  hideOverlay();
  phaseReveal();
}

/* ---- phase 4: the reveal + 5x replay ---- */
function phaseReveal(){
  G.phase = 'reveal';
  const R = G.renderer;
  R.mode = 'reveal';
  R.showPath = true;
  R.pathReveal = 0;
  R.replayDone = false;
  R.trail = null;
  R.ship = null;
  R.particles.length = 0;

  setPhasePill('True Lane');
  setTimerDisplay(null);
  audio.play('chartReveal');

  R.replays = G.entries.map(e => ({
    name: e.name,
    color: colorOf(e.colorIdx),
    points: e.points,
    completed: e.completed
  }));

  // Longest flight sets the replay timeline.
  let maxT = 0;
  for (const r of R.replays){
    if (r.points && r.points.length) maxT = Math.max(maxT, r.points[r.points.length-1].t);
  }
  if (maxT <= 0) maxT = G.settings.chartTime * 1000;

  const wall = maxT / REPLAY_SPEED;
  R.replayT = 0;

  G.entries.forEach((e, i)=> setTimeout(()=> audio.play('trail', { i }), 120 + i*70));

  // Draw the true lane on first, then run every ship at once.
  runTimer(wall + REPLAY_HOLD_MS, (remain)=>{
    const elapsed = (wall + REPLAY_HOLD_MS) - remain;
    R.pathReveal = Math.min(1, elapsed / Math.max(220, wall * 0.30));
    R.replayT = Math.min(maxT, elapsed * REPLAY_SPEED);
    if (elapsed >= wall) R.replayDone = true;
  }, ()=>{
    R.replayDone = true;
    showResultsPanel();
  });
}

function showResultsPanel(){
  const panel = $('#results-panel');
  const list = $('#results-list');
  list.innerHTML = '';

  const sorted = [...G.entries].sort((a,b)=> b.score.total - a.score.total);
  const medals = ['①','②','③'];

  sorted.forEach((e, i)=>{
    const li = document.createElement('li');
    li.className = 'result-row' + (e.completed ? '' : ' dnf');
    li.style.setProperty('--pc', colorOf(e.colorIdx));
    li.style.animationDelay = (i * 90) + 'ms';
    li.innerHTML =
      `<span class="result-medal">${i < 3 ? medals[i] : ''}</span>` +
      `<span class="result-name">${escapeHtml(e.name)}</span>` +
      `<span class="result-score">+${e.score.total}</span>` +
      `<span class="result-total">${e.total}</span>`;
    li.title = `${e.score.grade} — avg drift ${e.score.avgDevPx}px` +
               (e.completed ? '' : ' — never reached the wormhole');
    list.appendChild(li);
    setTimeout(()=> audio.play('scoreTick', { i }), i * 90);
  });

  $('#results-h').textContent = `Leg ${G.round} Report`;
  audio.play('scoreReveal');

  const isHost = G.role === 'host';
  const isLast = G.round >= G.settings.rounds;
  const btn = $('#next-btn');
  btn.style.display = isHost ? '' : 'none';
  btn.textContent = isLast ? 'Final Standings' : 'Next Leg';
  $('#next-hint').textContent = isHost ? '' : 'Awaiting the flight director…';

  panel.classList.remove('hidden');
  G.phase = 'results';
}

function wireGame(){
  $('#next-btn').addEventListener('click', ()=>{
    if (G.role !== 'host') return;
    $('#results-panel').classList.add('hidden');
    if (G.round >= G.settings.rounds){
      G.finished = true;
      G.net.broadcast({ t:'final', players: publicPlayers() });
      showFinal();
    }else{
      hostStartRound();
    }
  });

  const stage = $('#game-stage');

  stage.addEventListener('pointermove', (e)=>{
    const R = G.renderer;
    const rect = R.canvas.getBoundingClientRect();
    const x = clamp01((e.clientX - rect.left) / rect.width);
    const y = clamp01((e.clientY - rect.top) / rect.height);
    G.pointer.x = x; G.pointer.y = y; G.pointer.inside = true;

    if (G.phase === 'chart') recordPoint(x, y);
    if (G.phase === 'chart' || G.phase === 'study') updateWormholeHover(x, y);
  });

  stage.addEventListener('pointerleave', ()=>{ G.pointer.inside = false; });

  stage.addEventListener('pointerdown', (e)=>{
    if (G.phase !== 'chart') return;
    const R = G.renderer;
    const rect = R.canvas.getBoundingClientRect();
    const x = clamp01((e.clientX - rect.left) / rect.width);
    const y = clamp01((e.clientY - rect.top) / rect.height);
    if (isOnWormhole(x, y)){
      recordPoint(x, y, true);
      endChart(true);
    }
  });
}

function recordPoint(x, y, force){
  const run = G.run;
  if (!run) return;
  const t = performance.now() - run.started;
  const last = run.points[run.points.length-1];
  const moved = Math.hypot(x - last.x, y - last.y);

  if (!force && moved < 0.0015 && t - last.t < 90) return;
  if (run.points.length > 1600) return;

  run.points.push({ x, y, t });

  const R = G.renderer;
  R.ship = { x, y };
  if (moved > 0.0005){
    R.shipAngle = Math.atan2((y - last.y) * R.h, (x - last.x) * R.w);
    R.thrust({ x, y }, R.trailColor, R.shipAngle);
  }
  const speed = Math.min(1, moved / 0.02);
  audio.setEngineIntensity(speed);
}

function updateWormholeHover(x, y){
  G.renderer.wormholeHot = G.phase === 'chart' && isOnWormhole(x, y);
}

function isOnWormhole(x, y){
  if (!G.path) return false;
  const R = G.renderer;
  const end = G.path[G.path.length-1];
  const dx = (x - end.x) * R.w;
  const dy = (y - end.y) * R.h;
  const hit = Math.max(20, R.w * 0.021) * 1.9;
  return Math.hypot(dx, dy) <= hit;
}

/* Green ring on the home star once the pilot is parked and ready. */
function checkArmed(){
  if (!G.path) return;
  const R = G.renderer;
  const s = G.path[0];
  const dx = (G.pointer.x - s.x) * R.w;
  const dy = (G.pointer.y - s.y) * R.h;
  const wasArmed = G.armed;
  G.armed = G.pointer.inside && Math.hypot(dx, dy) <= Math.max(22, R.w * 0.026);
  if (G.armed && !wasArmed){
    audio.play('tick');
    showHint('Locked on — hold steady');
  }else if (!G.armed && wasArmed){
    showHint('Park your ship on the home star');
  }
}

/* ============================================================
   FINAL
   ============================================================ */

function showFinal(){
  G.phase = 'final';
  clearTimer();
  const sorted = [...G.players].sort((a,b)=> b.total - a.total);
  const list = $('#final-list');
  list.innerHTML = '';

  sorted.forEach((p, i)=>{
    const li = document.createElement('li');
    li.className = 'final-row' + (i === 0 ? ' first' : '');
    li.style.setProperty('--pc', colorOf(p.colorIdx));
    li.style.animationDelay = (240 + i * 130) + 'ms';
    li.innerHTML =
      `<span class="final-rank">${i+1}</span>` +
      shipSVG(colorOf(p.colorIdx)) +
      `<span class="final-name">${escapeHtml(p.name)}</span>` +
      `<span class="final-score">${p.total}</span>`;
    list.appendChild(li);
  });

  const champ = sorted[0];
  $('#final-winner').textContent = champ ? champ.name : '—';
  $('#trophy').style.color = champ ? colorOf(champ.colorIdx) : '';

  $('#again-btn').style.display = G.role === 'host' ? '' : 'none';

  showScreen('screen-final');
  audio.play('fanfare');
}

function wireFinal(){
  $('#again-btn').addEventListener('click', ()=>{
    if (G.role !== 'host') return;
    G.players.forEach(p => p.total = 0);
    G.round = 0;
    G.finished = false;
    G.entries = null;
    G.net.broadcast({ t:'lobbyReset', players: publicPlayers(), settings: G.settings });
    showScreen('screen-lobby');
    renderCrew(); renderSettings();
    lobbyStatus('Adjust the plan and launch again.');
  });

  $('#home-btn').addEventListener('click', ()=> leaveToHome());
}

/* ============================================================
   HUD helpers
   ============================================================ */

function setPhasePill(text){
  const el = $('#phase-pill');
  el.textContent = text;
  el.classList.remove('urgent');
}

function setTimerDisplay(remainMs, totalMs, urgent){
  const ring = $('#timer-ring-fg');
  const num  = $('#timer-num');
  if (remainMs === null || remainMs === undefined){
    ring.style.strokeDashoffset = RING_CIRC;
    num.textContent = '–';
    ring.classList.remove('urgent');
    return;
  }
  const frac = Math.max(0, Math.min(1, remainMs / totalMs));
  ring.style.strokeDashoffset = String(RING_CIRC * (1 - frac));
  num.textContent = String(Math.ceil(remainMs / 1000));
  ring.classList.toggle('urgent', !!urgent);
}

let lastBeep = -1;
function beepCountdown(remainMs){
  const s = Math.ceil(remainMs / 1000);
  if (s !== lastBeep && s <= 3 && s > 0){
    lastBeep = s;
    audio.play('tick', { last: s === 1 });
  }
}

function showOverlay(kicker, title, sub){
  $('#overlay-kicker').textContent = kicker || '';
  $('#overlay-title').textContent = title || '';
  $('#overlay-sub').textContent = sub || '';
  const ov = $('#stage-overlay');
  ov.classList.remove('hint-mode');
  ov.classList.add('show');
}

/* A hint strip pinned low on the stage — never dims the lane. */
function showHint(text){
  $('#overlay-kicker').textContent = '';
  $('#overlay-title').textContent = '';
  $('#overlay-sub').textContent = text;
  const ov = $('#stage-overlay');
  ov.classList.add('show', 'hint-mode');
}

function hideOverlay(){
  $('#stage-overlay').classList.remove('show', 'hint-mode');
}

/* rAF countdown so the ring animates smoothly. */
function runTimer(durationMs, onTick, onDone){
  clearTimer();
  const start = performance.now();
  lastBeep = -1;
  const step = (now)=>{
    const elapsed = now - start;
    const remain = Math.max(0, durationMs - elapsed);
    if (onTick) onTick(remain, durationMs);
    if (G.phase === 'study' || G.phase === 'chart') beepCountdown(remain);
    if (remain <= 0){
      G.timer = null;
      if (onDone) onDone();
      return;
    }
    G.timer = requestAnimationFrame(step);
  };
  G.timer = requestAnimationFrame(step);
}

function clearTimer(){
  if (G.timer) cancelAnimationFrame(G.timer);
  G.timer = null;
}

/* ---------------- pilot strip ---------------- */

function renderPilotStrip(){
  const strip = $('#pilot-strip');
  strip.innerHTML = '';
  G.players.forEach(p=>{
    const done = G.submissions.has(p.id);
    const el = document.createElement('div');
    el.className = 'pilot-chip' + (done ? ' done' : ' flying');
    el.style.setProperty('--pc', colorOf(p.colorIdx));
    el.innerHTML = `<span class="dot"></span>${escapeHtml(p.name)}` +
      (G.round > 0 ? `<span class="sc">${p.total}</span>` : '');
    strip.appendChild(el);
  });
}

window.addEventListener('beforeunload', ()=>{
  if (G.net) G.net.destroy();
});

/* Local dev / ?debug=1 only: lets a console or test driver inspect state. */
if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) ||
    new URLSearchParams(location.search).has('debug')){
  window.StarCharters = { G, renderer: G.renderer, generatePath, scoreRun };
}
