/* ============================================================
   net.js — PeerJS transport

   Star topology: the host is the authority and the only peer
   everyone connects to. Clients talk to the host; the host
   relays whatever the table needs to see.
   ============================================================ */

const PREFIX = 'starcharters-v1-';
// Ambiguity-free alphabet: no I/O/0/1 to keep codes readable aloud.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LEN = 5;

const PEER_OPTS = {
  debug: 0,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' }
    ]
  }
};

function makeCode(){
  let s = '';
  for (let i=0;i<CODE_LEN;i++) s += ALPHABET[Math.floor(Math.random()*ALPHABET.length)];
  return s;
}

/* Minimal event emitter — keeps the call sites tidy. */
class Emitter {
  constructor(){ this._h = {}; }
  on(evt, fn){ (this._h[evt] || (this._h[evt] = [])).push(fn); return this; }
  emit(evt, ...args){
    const list = this._h[evt];
    if (list) for (const fn of list.slice()) { try{ fn(...args); }catch(e){ console.error(e); } }
  }
}

/* ---------------- HOST ---------------- */

export class HostNet extends Emitter {
  constructor(){
    super();
    this.peer = null;
    this.code = null;
    this.conns = new Map();   // peerId -> DataConnection
    this.closed = false;
    this._attempts = 0;
    this._opened = false;
  }

  start(){
    this._open(makeCode());
  }

  _open(code){
    this._attempts++;
    this.code = code;
    if (this.peer){ try{ this.peer.destroy(); }catch(e){} }
    this.peer = new Peer(PREFIX + code, PEER_OPTS);

    // The broker drops idle sockets and we reconnect below, which makes
    // PeerJS emit 'open' again. Only the first one is a lobby opening —
    // later ones must not yank the host out of a live game.
    this.peer.on('open', ()=>{
      if (this._opened){ this.emit('reopen', this.code); return; }
      this._opened = true;
      this.emit('open', this.code);
    });

    this.peer.on('connection', (conn)=>{
      // Late joins after the lobby fills are rejected by the game layer.
      conn.on('open', ()=>{
        this.conns.set(conn.peer, conn);
        this.emit('peer-open', conn.peer);
      });
      conn.on('data', (msg)=> this.emit('data', conn.peer, msg));
      conn.on('close', ()=>{
        if (this.conns.delete(conn.peer)) this.emit('peer-close', conn.peer);
      });
      conn.on('error', ()=>{
        if (this.conns.delete(conn.peer)) this.emit('peer-close', conn.peer);
      });
    });

    this.peer.on('error', (err)=>{
      if (err && err.type === 'unavailable-id' && this._attempts < 6){
        this._open(makeCode());   // code collision, try another
        return;
      }
      if (err && err.type === 'peer-unavailable') return;  // a client vanished
      this.emit('error', err);
    });

    this.peer.on('disconnected', ()=>{
      if (!this.closed) { try{ this.peer.reconnect(); }catch(e){} }
    });
  }

  send(peerId, msg){
    const c = this.conns.get(peerId);
    if (c && c.open) { try{ c.send(msg); }catch(e){} }
  }

  broadcast(msg, exceptId){
    for (const [id, c] of this.conns){
      if (id === exceptId) continue;
      if (c.open) { try{ c.send(msg); }catch(e){} }
    }
  }

  kick(peerId){
    const c = this.conns.get(peerId);
    if (c) { try{ c.close(); }catch(e){} }
    this.conns.delete(peerId);
  }

  destroy(){
    this.closed = true;
    for (const [, c] of this.conns){ try{ c.close(); }catch(e){} }
    this.conns.clear();
    if (this.peer){ try{ this.peer.destroy(); }catch(e){} }
    this.peer = null;
  }
}

/* ---------------- CLIENT ---------------- */

export class ClientNet extends Emitter {
  constructor(){
    super();
    this.peer = null;
    this.conn = null;
    this.code = null;
    this.closed = false;
    this._timer = null;
    this._opened = false;
  }

  join(code){
    this.code = code.toUpperCase();
    this.peer = new Peer(PEER_OPTS);

    this._timer = setTimeout(()=>{
      if (!this.conn || !this.conn.open){
        this.emit('error', { type:'timeout' });
        this.destroy();
      }
    }, 15000);

    this.peer.on('open', ()=>{
      this.conn = this.peer.connect(PREFIX + this.code, { reliable: true });

      this.conn.on('open', ()=>{
        clearTimeout(this._timer);
        // Same reasoning as the host: a re-open must not re-register us.
        if (this._opened){ this.emit('reopen'); return; }
        this._opened = true;
        this.emit('open');
      });
      this.conn.on('data', (msg)=> this.emit('data', msg));
      this.conn.on('close', ()=>{
        if (!this.closed) this.emit('close');
      });
      this.conn.on('error', (err)=> this.emit('error', err));
    });

    this.peer.on('error', (err)=>{
      clearTimeout(this._timer);
      this.emit('error', err);
    });

    this.peer.on('disconnected', ()=>{
      if (!this.closed) { try{ this.peer.reconnect(); }catch(e){} }
    });
  }

  send(msg){
    if (this.conn && this.conn.open){ try{ this.conn.send(msg); }catch(e){} }
  }

  destroy(){
    this.closed = true;
    clearTimeout(this._timer);
    if (this.conn){ try{ this.conn.close(); }catch(e){} }
    if (this.peer){ try{ this.peer.destroy(); }catch(e){} }
    this.conn = null; this.peer = null;
  }
}

export { makeCode, PREFIX };
