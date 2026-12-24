'use strict';
/**
 * BRAIN LOCKDOWN 3D — Server (Phase 1)
 * Express serves /public, Socket.IO runs on the same HTTP server.
 * The server is authoritative for: host auth, teams, capacity, phases, timers.
 */
require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');

// ---------------- CONFIG ----------------
const PORT = process.env.PORT || 3000;
const HOST_NAME = 'syahirah';
const HOST_PASSWORD = process.env.HOST_PASSWORD || '';
const MAX_PLAYERS = 20;
const TEAM_SIZE = 4;
const COUNTDOWN_MS = 10_000;
const DURATIONS = [3, 5, 10, 15]; // minutes
const TEAMS = [
  { id: 0, name: 'Alpha',   room: 'Cyber Lab',       color: '#00D4FF' },
  { id: 1, name: 'Charlie',   room: 'Mystery Library', color: '#E0A458' },
  { id: 2, name: 'Delta', room: 'Laser Vault',     color: '#FF3B6B' },
  { id: 3, name: 'Foxtrot',   room: 'Space Station',   color: '#8B5CF6' },
  { id: 4, name: 'Golf',    room: 'Temple of Logic', color: '#FFD700' },
];

if (!HOST_PASSWORD) {
  console.warn('⚠️  HOST_PASSWORD is not set. Host login is DISABLED until you set it.');
}

// ---------------- HTTP ----------------
const app = express();
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (req, res) => res.json({ ok: true, uptime: process.uptime() }));

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e4, pingTimeout: 20000 });

// ---------------- STATE (in memory) ----------------
let session = null;                       // one game session at a time
const host = { token: null, socketId: null };
const failedAuth = new Map();             // ip -> { count, until }

// ---------------- HELPERS ----------------
const uid = (n = 16) => crypto.randomBytes(n).toString('hex');

function genCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I confusion
  let s = '';
  for (let i = 0; i < 6; i++) s += alphabet[crypto.randomInt(alphabet.length)];
  return s;
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function cleanName(n) {
  if (typeof n !== 'string') return null;
  n = n.trim().replace(/\s+/g, ' ');
  if (n.length < 2 || n.length > 16) return null;
  if (!/^[\p{L}\p{N} _.\-]+$/u.test(n)) return null;
  return n;
}

function colorFor(name) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return `hsl(${h % 360} 85% 60%)`;
}

function createSession() {
  session = {
    code: genCode(),
    phase: 'lobby',          // lobby | countdown | playing | paused | ended
    durationMin: 10,
    players: new Map(),      // playerId -> player
    countdownEnd: 0,
    endsAt: 0,
    remainingMs: 0,
    endReason: null,
  };
  console.log(`🎮 New session created. Lobby code: ${session.code}`);
}

const playersArr = () => [...session.players.values()];
const teamCount = (t) => playersArr().filter((p) => p.team === t).length;

function pickTeam() {
  let best = -1, bestCount = Infinity;
  for (let t = 0; t < TEAMS.length; t++) {
    const c = teamCount(t);
    if (c < TEAM_SIZE && c < bestCount) { best = t; bestCount = c; }
  }
  return best;
}

const findByName = (name) => playersArr().find((p) => p.name.toLowerCase() === name.toLowerCase()) || null;
const findByToken = (tok) => playersArr().find((p) => safeEqual(p.token, tok)) || null;

function timeLeft() {
  if (!session) return 0;
  switch (session.phase) {
    case 'playing': return Math.max(0, session.endsAt - Date.now());
    case 'paused':
    case 'ended':   return session.remainingMs;
    default:        return session.durationMin * 60_000;
  }
}

function publicState() {
  return {
    code: session.code,
    phase: session.phase,
    durationMin: session.durationMin,
    durations: DURATIONS,
    maxPlayers: MAX_PLAYERS,
    teamSize: TEAM_SIZE,
    playerCount: session.players.size,
    connectedCount: playersArr().filter((p) => p.connected).length,
    hostOnline: !!host.socketId,
    countdownMs: session.phase === 'countdown' ? Math.max(0, session.countdownEnd - Date.now()) : 0,
    timeLeftMs: timeLeft(),
    endReason: session.endReason,
    teams: TEAMS.map((t) => ({
      ...t,
      players: playersArr()
        .filter((p) => p.team === t.id)
        .sort((a, b) => a.joinedAt - b.joinedAt)
        .map((p) => ({ id: p.id, name: p.name, ready: p.ready, connected: p.connected, color: p.color })),
    })),
  };
}

function broadcast() {
  if (session) io.to(session.code).emit('state', publicState());
}

function endGame(reason) {
  session.remainingMs = timeLeft();
  session.phase = 'ended';
  session.endReason = reason;
  console.log(`🏁 Round ended (${reason})`);
  broadcast();
}

// ---------------- SERVER-AUTHORITATIVE GAME LOOP ----------------
setInterval(() => {
  if (!session) return;
  const now = Date.now();
  if (session.phase === 'countdown') {
    if (now >= session.countdownEnd) {
      session.phase = 'playing';
      session.endsAt = now + session.durationMin * 60_000;
      console.log('▶️  Game started');
    }
    broadcast();
  } else if (session.phase === 'playing') {
    if (now >= session.endsAt) endGame('time');
    else broadcast();
  }
}, 1000);

// ---------------- SOCKETS ----------------
io.on('connection', (socket) => {
  const ip = String(socket.handshake.headers['x-forwarded-for'] || socket.handshake.address || '')
    .split(',')[0].trim();

  // Token-bucket rate limiter: burst 20, refills 5 events/sec
  const bucket = { tokens: 20, last: Date.now() };
  function allow() {
    const now = Date.now();
    bucket.tokens = Math.min(20, bucket.tokens + ((now - bucket.last) / 1000) * 5);
    bucket.last = now;
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }

  function on(event, handler) {
    socket.on(event, (data, ack) => {
      if (typeof ack !== 'function') ack = () => {};
      if (!allow()) return ack({ ok: false, error: 'Slow down! Too many requests.' });
      try {
        handler(data && typeof data === 'object' ? data : {}, ack);
      } catch (err) {
        console.error(`Error in ${event}:`, err);
        ack({ ok: false, error: 'Server error. Please try again.' });
      }
    });
  }

  const isHost = () => !!host.token && host.socketId === socket.id;

  function hostOnly(event, handler) {
    on(event, (d, ack) => {
      if (!isHost()) return ack({ ok: false, error: 'Only the authenticated host can do that.' });
      if (!session) return ack({ ok: false, error: 'No active session.' });
      handler(d, ack);
    });
  }

  function becomeHost(token) {
    if (host.socketId && host.socketId !== socket.id) {
      const old = io.sockets.sockets.get(host.socketId);
      if (old) {
        old.emit('host:replaced');
        old.data.role = null;
        if (session) old.leave(session.code);
      }
    }
    host.token = token;
    host.socketId = socket.id;
    if (!session) createSession();
    socket.data.role = 'host';
    socket.join(session.code);
    broadcast();
  }

  // ----- HOST LOGIN -----
  on('host:login', (d, ack) => {
    const f = failedAuth.get(ip);
    if (f && f.until > Date.now() && f.count >= 5) {
      return ack({ ok: false, error: 'Too many failed attempts. Try again in 10 minutes.' });
    }
    if (String(d.name || '').trim().toLowerCase() !== HOST_NAME) {
      return ack({ ok: false, error: 'Only Syahirah can log in as host.' });
    }
    if (!HOST_PASSWORD) {
      return ack({ ok: false, error: 'Host password is not configured on the server (set HOST_PASSWORD).' });
    }
    if (!safeEqual(d.password || '', HOST_PASSWORD)) {
      const rec = f && f.until > Date.now() ? f : { count: 0, until: Date.now() + 10 * 60_000 };
      rec.count++;
      failedAuth.set(ip, rec);
      return ack({ ok: false, error: 'Incorrect host password.' });
    }
    failedAuth.delete(ip);
    becomeHost(uid());
    console.log('👑 Host authenticated');
    ack({ ok: true, token: host.token, code: session.code });
  });

  on('host:resume', (d, ack) => {
    if (!host.token || typeof d.token !== 'string' || !safeEqual(d.token, host.token)) {
      return ack({ ok: false, error: 'Host session expired. Please log in again.' });
    }
    becomeHost(host.token);
    ack({ ok: true, token: host.token, code: session.code });
  });

  // ----- PLAYER JOIN / REJOIN -----
  on('player:join', (d, ack) => {
    if (socket.data.role) return ack({ ok: false, error: 'You have already joined.' });

    const name = cleanName(d.name);
    if (!name) return ack({ ok: false, error: 'Name must be 2–16 characters (letters, numbers, spaces, _ . -).' });
    if (name.toLowerCase() === HOST_NAME) {
      return ack({ ok: false, error: '"syahirah" is reserved for the host. Enter the host password to log in.' });
    }

    const code = String(d.code || '').trim().toUpperCase();
    if (!session || code !== session.code) {
      return ack({ ok: false, error: 'Room code not found. Please check the code with the host.' });
    }

    let p = null;
    if (typeof d.token === 'string' && d.token.length > 0) {
      p = findByToken(d.token);
      if (p && p.name.toLowerCase() !== name.toLowerCase()) p = null;
    }
    if (!p) {
      const existing = findByName(name);
      if (existing) {
        if (existing.connected) return ack({ ok: false, error: 'That name is already in use. Please choose another.' });
        p = existing; // reclaim a disconnected slot
      }
    }

    if (p) {
      // Rejoin: kick any older socket still bound to this player
      if (p.connected && p.socketId && p.socketId !== socket.id) {
        const old = io.sockets.sockets.get(p.socketId);
        if (old) {
          old.emit('kicked', { reason: 'You joined from another tab or device.' });
          old.data.role = null;
          old.disconnect(true);
        }
      }
    } else {
      if (session.phase !== 'lobby') return ack({ ok: false, error: 'The game has already started. Please wait for the next round.' });
      if (session.players.size >= MAX_PLAYERS) return ack({ ok: false, error: 'The lobby is full (20/20).' });
      const team = pickTeam();
      if (team < 0) return ack({ ok: false, error: 'All teams are full.' });
      p = {
        id: uid(6), token: uid(24), name, team,
        ready: false, connected: false, socketId: null,
        color: colorFor(name), joinedAt: Date.now(),
      };
      session.players.set(p.id, p);
      console.log(`➕ ${name} joined Team ${TEAMS[team].name}`);
    }

    p.connected = true;
    p.socketId = socket.id;
    socket.data.role = 'player';
    socket.data.playerId = p.id;
    socket.join(session.code);
    ack({ ok: true, token: p.token, id: p.id, name: p.name, code: session.code });
    broadcast();
  });

  on('player:ready', (d, ack) => {
    if (socket.data.role !== 'player' || !session) return ack({ ok: false, error: 'Not in a lobby.' });
    if (session.phase !== 'lobby') return ack({ ok: false, error: 'Ready status can only change in the lobby.' });
    const p = session.players.get(socket.data.playerId);
    if (!p) return ack({ ok: false, error: 'Player not found.' });
    p.ready = !!d.ready;
    ack({ ok: true });
    broadcast();
  });

  // ----- HOST CONTROLS (server-enforced) -----
  hostOnly('host:setDuration', (d, ack) => {
    if (session.phase !== 'lobby') return ack({ ok: false, error: 'Duration can only change in the lobby.' });
    const m = Number(d.minutes);
    if (!DURATIONS.includes(m)) return ack({ ok: false, error: 'Invalid duration.' });
    session.durationMin = m;
    ack({ ok: true });
    broadcast();
  });

  hostOnly('host:movePlayer', (d, ack) => {
    if (session.phase !== 'lobby') return ack({ ok: false, error: 'Teams can only change before the game starts.' });
    const p = session.players.get(String(d.playerId));
    const team = Number(d.team);
    if (!p) return ack({ ok: false, error: 'Player not found.' });
    if (!Number.isInteger(team) || team < 0 || team >= TEAMS.length) return ack({ ok: false, error: 'Invalid team.' });
    if (p.team === team) return ack({ ok: true });
    if (teamCount(team) >= TEAM_SIZE) return ack({ ok: false, error: `Team ${TEAMS[team].name} is full (4/4).` });
    p.team = team;
    ack({ ok: true });
    broadcast();
  });

  hostOnly('host:kick', (d, ack) => {
    const p = session.players.get(String(d.playerId));
    if (!p) return ack({ ok: false, error: 'Player not found.' });
    session.players.delete(p.id);
    if (p.socketId) {
      const s = io.sockets.sockets.get(p.socketId);
      if (s) {
        s.emit('kicked', { reason: 'You were removed from the lobby by the host.' });
        s.data.role = null;
        s.leave(session.code);
        s.disconnect(true);
      }
    }
    console.log(`➖ ${p.name} removed by host`);
    ack({ ok: true });
    broadcast();
  });

  hostOnly('host:start', (d, ack) => {
    if (session.phase !== 'lobby') return ack({ ok: false, error: 'The game can only start from the lobby.' });
    if (session.players.size < 1) return ack({ ok: false, error: 'At least one player must join first.' });
    session.phase = 'countdown';
    session.countdownEnd = Date.now() + COUNTDOWN_MS;
    session.endReason = null;
    ack({ ok: true });
    broadcast();
  });

  hostOnly('host:pause', (d, ack) => {
    if (session.phase !== 'playing') return ack({ ok: false, error: 'You can only pause during gameplay.' });
    session.remainingMs = Math.max(0, session.endsAt - Date.now());
    session.phase = 'paused';
    ack({ ok: true });
    broadcast();
  });

  hostOnly('host:resume', (d, ack) => {
    if (session.phase !== 'paused') return ack({ ok: false, error: 'The game is not paused.' });
    session.endsAt = Date.now() + session.remainingMs;
    session.phase = 'playing';
    ack({ ok: true });
    broadcast();
  });

  hostOnly('host:end', (d, ack) => {
    if (!['countdown', 'playing', 'paused'].includes(session.phase)) return ack({ ok: false, error: 'No game is running.' });
    endGame('host');
    ack({ ok: true });
  });

  hostOnly('host:reset', (d, ack) => {
    session.phase = 'lobby';
    session.endReason = null;
    session.remainingMs = 0;
    for (const p of session.players.values()) p.ready = false;
    console.log('🔄 Game reset to lobby');
    ack({ ok: true });
    broadcast();
  });

  // ----- DISCONNECT -----
  socket.on('disconnect', () => {
    if (!session) return;
    if (socket.data.role === 'player') {
      const p = session.players.get(socket.data.playerId);
      if (p && p.socketId === socket.id) {
        p.connected = false;
        p.ready = false;
        p.socketId = null;
        broadcast();
      }
    } else if (socket.data.role === 'host' && host.socketId === socket.id) {
      host.socketId = null;
      broadcast();
    }
  });
});

server.listen(PORT, () => {
  console.log(`🧠 Brain Lockdown 3D running on http://localhost:${PORT}`);
});
