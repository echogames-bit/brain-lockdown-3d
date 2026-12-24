'use strict';
/**
 * BRAIN LOCKDOWN 3D — Server (complete)
 * Server-authoritative: host auth, teams, timer, puzzles, scoring, positions, rankings.
 */
require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');

// ======================= CONFIG =======================
const PORT = process.env.PORT || 3000;
const HOST_NAME = 'syahirah';
const HOST_PASSWORD = process.env.HOST_PASSWORD || '';
const MAX_PLAYERS = 20;
const TEAM_SIZE = 4;
const STAGES = 6;
const COUNTDOWN_MS = 10_000;
const DURATIONS = [3, 5, 10, 15];
const FAST_MS = 60_000;
const SCORE = { correct: 100, fast: 50, noHint: 25, wrong: -10, firstEscape: 200 };
const MOVE_SPEED = 4.5;

const TEAMS = [
  { id: 0, name: 'Alpha',   room: 'Cyber Lab',       color: '#00D4FF' },
  { id: 1, name: 'Charlie',   room: 'Mystery Library', color: '#E0A458' },
  { id: 2, name: 'Delta', room: 'Laser Vault',     color: '#FF3B6B' },
  { id: 3, name: 'Foxtrot',   room: 'Space Station',   color: '#8B5CF6' },
  { id: 4, name: 'Golf',    room: 'Temple of Logic', color: '#FFD700' },
];

// Shared room geometry (must match public/game.js)
const ROOM = { minX: -7.3, maxX: 7.3, minZ: -13.3, maxZ: 13.3, doorHalf: 1.1, wallHalf: 0.5 };
const CLUE_POS = [[6, -12], [-6.4, -1.8], [5.8, -7.8], [-2.5, -12.4]];
const SPAWNS = [[-1.5, 10.5], [1.5, 10.5], [-1.5, 12.3], [1.5, 12.3]];
const KEY_SPOTS = [[-6.8, -13], [6.8, -5.8], [-3.2, -2.8], [2.2, -6], [-6.8, 9], [6.6, 3.5], [-2.4, 12.9]];

// ======================= PUZZLE BANKS =======================
const NUMBER_BANK = [
  { seq: '2, 4, 8, 16, ?',      answer: '32', hint: 'Each number is double the previous one.' },
  { seq: '1, 1, 2, 3, 5, 8, ?', answer: '13', hint: 'Add the two previous numbers together.' },
  { seq: '3, 6, 11, 18, 27, ?', answer: '38', hint: 'The gaps grow: +3, +5, +7, +9…' },
  { seq: '1, 4, 9, 16, 25, ?',  answer: '36', hint: 'Square numbers: 1×1, 2×2, 3×3…' },
  { seq: '2, 6, 12, 20, 30, ?', answer: '42', hint: 'n × (n+1): 1×2, 2×3, 3×4…' },
  { seq: '81, 27, 9, 3, ?',     answer: '1',  hint: 'Divide by 3 each time.' },
];

const LOGIC_BANK = [
  { q: 'All Bloops are Razzies. All Razzies are Lazzies. Therefore, all Bloops are definitely…',
    options: ['Lazzies', 'Not Lazzies', 'Only Razzies', 'Impossible to tell'], answer: 0,
    hint: 'Follow the chain: Bloop → Razzie → Lazzie.' },
  { q: 'A bat and a ball cost $1.10 in total. The bat costs $1.00 more than the ball. How much is the ball?',
    options: ['$0.10', '$0.05', '$1.00', '$0.55'], answer: 1,
    hint: 'If the ball were $0.10, the bat would be $1.10, making $1.20 total.' },
  { q: "Mary's father has five daughters: Nana, Nene, Nini and Nono. What is the fifth daughter's name?",
    options: ['Nunu', 'Mary', 'Nina', 'Nobody'], answer: 1,
    hint: 'Re-read the first two words of the question.' },
  { q: 'How many months of the year have 28 days?',
    options: ['1', '2', '6', '12'], answer: 3,
    hint: 'Every month has at least 28 days.' },
  { q: 'If 5 machines take 5 minutes to make 5 widgets, how long would 100 machines take to make 100 widgets?',
    options: ['100 minutes', '20 minutes', '5 minutes', '1 minute'], answer: 2,
    hint: 'Each machine makes one widget in 5 minutes.' },
  { q: 'In a race, you overtake the person in 2nd place. What place are you in now?',
    options: ['1st', '2nd', '3rd', 'Last'], answer: 1,
    hint: "You took their position, not the leader's." },
];

const SYMBOLS = ['▲', '●', '■', '★', '◆', '✚'];
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const WORD_BANK = ['MIND', 'GLOW', 'KEYS', 'EXIT', 'CODE', 'STAR', 'LOCK', 'TEAM'];

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// Every team gets the SAME puzzles each round (fair competition).
function genRound() {
  const pick = (a) => a[crypto.randomInt(a.length)];
  const places = ['FIRST', 'SECOND', 'THIRD', 'FOURTH'];
  const digits = Array.from({ length: 4 }, () => crypto.randomInt(10));
  const codeClues = digits.map((d, i) => {
    const style = crypto.randomInt(3);
    if (style === 0) return `The ${places[i]} digit is ${d}.`;
    if (style === 1) { const a = crypto.randomInt(d + 1); return `The ${places[i]} digit equals ${a} + ${d - a}.`; }
    const m = 2 + crypto.randomInt(4);
    return `The ${places[i]} digit equals ${d * m} ÷ ${m}.`;
  });
  const word = pick(WORD_BANK);
  return {
    number: pick(NUMBER_BANK),
    logic: pick(LOGIC_BANK),
    memory: Array.from({ length: 6 }, () => crypto.randomInt(SYMBOLS.length)),
        code: digits.join(''),
    keySpot: crypto.randomInt(KEY_SPOTS.length),
    codeClues,
    word,
    finalClues: [...word].map((ch, i) =>
      `Letter #${i + 1} is the ${ordinal(ALPHA.indexOf(ch) + 1)} letter of the alphabet.`),
  };
}

if (!HOST_PASSWORD) console.warn('⚠️  HOST_PASSWORD is not set. Host login is DISABLED until you set it.');

// ======================= HTTP =======================
const app = express();
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (req, res) => res.json({ ok: true, uptime: process.uptime() }));

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e4, pingTimeout: 20000 });

// ======================= STATE =======================
let session = null;
const host = { token: null, socketId: null };
const failedAuth = new Map();

// ======================= HELPERS =======================
const uid = (n = 16) => crypto.randomBytes(n).toString('hex');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function genCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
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
  return `hsl(${h % 360}, 85%, 60%)`;
}

function fmtMs(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// Same collision logic as the client: room bounds + middle wall with a door.
function constrain(prev, next, doorOpen) {
  const x = clamp(next.x, ROOM.minX, ROOM.maxX);
  let z = clamp(next.z, ROOM.minZ, ROOM.maxZ);
  const prevSide = prev.z >= 0 ? 1 : -1;
  const inGap = Math.abs(x) < ROOM.doorHalf;
  if (Math.abs(z) < ROOM.wallHalf || (z >= 0 ? 1 : -1) !== prevSide) {
    if (!(doorOpen && inGap)) z = prevSide * ROOM.wallHalf;
  }
  return { x, z };
}

function createSession() {
  session = {
    code: genCode(),
    phase: 'lobby',
    durationMin: 10,
    players: new Map(),
    countdownEnd: 0,
    endsAt: 0,
    remainingMs: 0,
    endReason: null,
    round: null,
    teamState: null,
    firstEscapeTeam: null,
    chats: TEAMS.map(() => []),
  };
  console.log(`🎮 New session created. Lobby code: ${session.code}`);
}

const playersArr = () => [...session.players.values()];
const teamPlayers = (t) => playersArr().filter((p) => p.team === t).sort((a, b) => a.joinedAt - b.joinedAt);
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
    case 'ended': return session.remainingMs;
    default: return session.durationMin * 60_000;
  }
}
const gameElapsed = () => session.durationMin * 60_000 - timeLeft();

function initRound() {
  session.round = genRound();
  session.firstEscapeTeam = null;
  session.chats = TEAMS.map(() => []);
  session.teamState = TEAMS.map((t) => ({
    active: teamCount(t.id) > 0,
    stage: 0, score: 0, stageStart: 0,
    hints: Array(STAGES).fill(false),
    wrong: 0, escaped: false, escapeMs: null,
        clues: new Set(), lastSubmit: 0, searched: new Set(),
  }));
  TEAMS.forEach((t) => {
    teamPlayers(t.id).forEach((p, i) => {
      const [x, z] = SPAWNS[i % SPAWNS.length];
      p.pos = { x, z, ry: Math.PI, m: false };
    });
  });
}

function statusText(id) {
  const ts = session.teamState && session.teamState[id];
  if (!ts) return teamCount(id) ? 'Waiting in lobby' : 'Empty';
  if (!ts.active) return 'No players';
  if (ts.escaped) return `Escaped in ${fmtMs(ts.escapeMs)}`;
    if (ts.stage === STAGES - 1) return 'Searching for Hidden Key';
  if (ts.stage === STAGES - 2) return 'Final Challenge';
  return `Solving Puzzle ${ts.stage + 1}`;
}

// Ranking: escaped → fastest escape → points → progress → team order (deterministic)
function rankings() {
  if (!session.teamState) return [];
  return TEAMS.map((t) => ({ id: t.id, ...session.teamState[t.id] }))
    .filter((t) => t.active)
    .sort((a, b) =>
      (Number(b.escaped) - Number(a.escaped)) ||
      ((a.escaped && b.escaped) ? a.escapeMs - b.escapeMs : 0) ||
      (b.score - a.score) ||
      (b.stage - a.stage) ||
      (a.id - b.id))
    .map((t) => t.id);
}

function publicState() {
  return {
    code: session.code,
    phase: session.phase,
    durationMin: session.durationMin,
    durations: DURATIONS,
    maxPlayers: MAX_PLAYERS,
    teamSize: TEAM_SIZE,
    stages: STAGES,
    playerCount: session.players.size,
    connectedCount: playersArr().filter((p) => p.connected).length,
    hostOnline: !!host.socketId,
    countdownMs: session.phase === 'countdown' ? Math.max(0, session.countdownEnd - Date.now()) : 0,
    timeLeftMs: timeLeft(),
    endReason: session.endReason,
    firstEscapeTeam: session.firstEscapeTeam,
    rankings: rankings(),
    teams: TEAMS.map((t) => {
      const ts = session.teamState && session.teamState[t.id];
      return {
        ...t,
        players: teamPlayers(t.id).map((p) => ({ id: p.id, name: p.name, ready: p.ready, connected: p.connected, color: p.color })),
        active: ts ? ts.active : null,
        stage: ts ? ts.stage : 0,
        score: ts ? ts.score : 0,
        escaped: ts ? ts.escaped : false,
        escapeMs: ts ? ts.escapeMs : null,
        progress: ts ? Math.round((ts.stage / STAGES) * 100) : 0,
        status: statusText(t.id),
      };
    }),
  };
}

function broadcast() {
  if (session) io.to(session.code).emit('state', publicState());
}

function hintText(stage) {
  const r = session.round;
  switch (stage) {
    case 0: return r.number.hint;
    case 1: return `The sequence starts with ${SYMBOLS[r.memory[0]]} ${SYMBOLS[r.memory[1]]}.`;
    case 2: return r.logic.hint;
    case 3: return 'Search the glowing crystals in the back half of the room. Each one holds one digit.';
        case 4: return 'Convert positions to letters: A=1, B=2 … Z=26. Share your clue in team chat!';
    case 5: {
      const [x, z] = KEY_SPOTS[r.keySpot];
      return `The key is in the ${z < 0 ? 'BACK' : 'FRONT'} room, on the ${x < 0 ? 'LEFT' : 'RIGHT'} side.`;
    }
    default: return null;
  }
}

// Per-player view of the team's puzzle. Answers are NEVER sent to clients.
function teamView(teamId, playerId) {
  const ts = session.teamState && session.teamState[teamId];
  if (!ts) return null;
  const r = session.round;
  const st = ts.stage;
  let puzzle = null;
  if (!ts.escaped) {
    if (st === 0) puzzle = { type: 'number', title: 'NUMBER LOCK', seq: r.number.seq };
    if (st === 1) puzzle = { type: 'memory', title: 'MEMORY WALL', seq: r.memory, symbols: SYMBOLS };
    if (st === 2) puzzle = { type: 'logic', title: 'LOGIC TERMINAL', q: r.logic.q, options: r.logic.options };
    if (st === 3) puzzle = { type: 'code', title: 'SECRET CODE', clueCount: 4 };
        if (st === 4) puzzle = { type: 'final', title: 'FINAL TEAM PUZZLE' };
    if (st === 5) puzzle = { type: 'key', title: 'HIDDEN KEY', spots: KEY_SPOTS.length };
  }
  const mates = teamPlayers(teamId).filter((p) => p.connected);
  let finalClues = [];
  if (st === 4 && !ts.escaped) {
    const all = r.finalClues.map((text, i) => ({ i, text }));
    if (playerId === null) finalClues = all; // host spectator sees all clues
    else {
      const idx = mates.findIndex((p) => p.id === playerId);
      // Fewer than 4 players online → clues are redistributed so it stays solvable.
      if (idx >= 0) finalClues = all.filter((c) => c.i % mates.length === idx);
    }
  }
  return {
    teamId,
    active: ts.active,
    stage: st,
    escaped: ts.escaped,
    escapeMs: ts.escapeMs,
    score: ts.score,
    puzzle,
    hint: !ts.escaped && ts.hints[st] ? hintText(st) : null,
    clues: [...ts.clues].sort().map((i) => ({ i, text: r.codeClues[i] })),
        finalClues,
    searched: [...ts.searched].sort((a, b) => a - b),
    keySpot: (playerId === null || ts.escaped) ? r.keySpot : null,
    teamSize: mates.length,
    chat: session.chats[teamId].slice(-30),
  };
}

function emitHost() {
  if (host.socketId && session && session.teamState) {
    io.to(host.socketId).emit('hostDetail', TEAMS.map((t) => teamView(t.id, null)));
  }
}

function emitTeam(teamId, alsoHost = true) {
  if (!session || !session.teamState) return;
  for (const p of teamPlayers(teamId)) {
    if (p.socketId) io.to(p.socketId).emit('team', teamView(teamId, p.id));
  }
  if (alsoHost) emitHost();
}

function emitAllTeams() {
  TEAMS.forEach((t) => emitTeam(t.id, false));
  emitHost();
}

function emitToTeam(teamId, event, data) {
  for (const p of teamPlayers(teamId)) if (p.socketId) io.to(p.socketId).emit(event, data);
}

function endGame(reason) {
  if (session.phase === 'ended') return;
  session.remainingMs = timeLeft();
  session.phase = 'ended';
  session.endReason = reason;
  console.log(`🏁 Round ended (${reason})`);
  broadcast();
  emitAllTeams();
}

function checkAnswer(stage, a) {
  const r = session.round;
  const norm = (s) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (typeof a === 'string' && a.length > 40) return false;
  switch (stage) {
    case 0: return norm(a) === r.number.answer;
    case 1: return Array.isArray(a) && a.length === r.memory.length && a.every((v, i) => Number(v) === r.memory[i]);
    case 2: return Number(a) === r.logic.answer;
    case 3: return norm(a) === r.code;
    case 4: return norm(a) === r.word;
    default: return false;
  }
}

// Awards points for the current stage, advances the team, handles escape.
function completeStage(p, ts) {
  const el = gameElapsed();
  let gained = SCORE.correct;
  const bonuses = [];
  if (el - ts.stageStart <= FAST_MS) { gained += SCORE.fast; bonuses.push('Fast +50'); }
  if (!ts.hints[ts.stage]) { gained += SCORE.noHint; bonuses.push('No hint +25'); }
  const solvedStage = ts.stage;
  ts.score += gained;
  ts.stage++;
  ts.stageStart = el;

  let escaped = false, first = false;
  if (ts.stage >= STAGES) {
    ts.escaped = true;
    ts.escapeMs = el;
    escaped = true;
    if (session.firstEscapeTeam === null) {
      session.firstEscapeTeam = p.team;
      ts.score += SCORE.firstEscape;
      gained += SCORE.firstEscape;
      bonuses.push('First escape +200');
      first = true;
    }
    console.log(`🏆 Team ${TEAMS[p.team].name} escaped in ${fmtMs(el)}`);
  }

  emitToTeam(p.team, 'teamEvent', { type: 'solved', by: p.name, stage: solvedStage, gained, bonuses });
  if (escaped) {
    io.to(session.code).emit('teamEscaped', { team: p.team, first, ms: el, rank: rankings().indexOf(p.team) + 1 });
  }
  broadcast();
  emitTeam(p.team);
  if (session.teamState.filter((t) => t.active).every((t) => t.escaped)) endGame('allEscaped');
  return { gained, bonuses };
}

// ======================= GAME LOOPS =======================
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

// Position sync: ~15 updates/sec. Each team only receives its own room.
setInterval(() => {
  if (!session || !session.teamState || session.phase === 'lobby') return;
  const now = Date.now();
  const all = TEAMS.map((t) => ({
    team: t.id,
    list: teamPlayers(t.id).filter((p) => p.connected).map((p) => ({
      id: p.id, name: p.name, color: p.color,
      x: Math.round(p.pos.x * 100) / 100,
      z: Math.round(p.pos.z * 100) / 100,
      ry: Math.round(p.pos.ry * 100) / 100,
      m: !!p.pos.m && now - p.lastMoveAt < 250,
    })),
  }));
  for (const p of playersArr()) if (p.socketId) io.to(p.socketId).emit('pos', all[p.team]);
  if (host.socketId) io.to(host.socketId).emit('posAll', all);
}, 66);

// ======================= SOCKETS =======================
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

  function currentPlayer() {
    if (socket.data.role !== 'player' || !session) return null;
    return session.players.get(socket.data.playerId) || null;
  }

  function playCtx(ack) {
    const p = currentPlayer();
    if (!p) { ack({ ok: false, error: 'You are not in a game.' }); return null; }
    const ts = session.teamState && session.teamState[p.team];
    if (!ts) { ack({ ok: false, error: 'The game has not started yet.' }); return null; }
    return { p, ts };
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
    emitHost();
  }

  // ---------- HOST LOGIN ----------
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
    const token = uid();
    ack({ ok: true, token });
    becomeHost(token);
    console.log('👑 Host authenticated');
  });

  on('host:resume', (d, ack) => {
    if (!host.token || typeof d.token !== 'string' || !safeEqual(d.token, host.token)) {
      return ack({ ok: false, error: 'Host session expired. Please log in again.' });
    }
    ack({ ok: true, token: host.token });
    becomeHost(host.token);
  });

  // ---------- PLAYER JOIN / REJOIN ----------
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
        p = existing; // reclaim a disconnected slot (rejoin)
      }
    }

    if (p) {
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
        pos: { x: 0, z: 11, ry: Math.PI, m: false }, lastMoveAt: 0, lastMoveRecv: 0,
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
    emitTeam(p.team);
  });

  on('player:ready', (d, ack) => {
    const p = currentPlayer();
    if (!p) return ack({ ok: false, error: 'Not in a lobby.' });
    if (session.phase !== 'lobby') return ack({ ok: false, error: 'Ready status can only change in the lobby.' });
    p.ready = !!d.ready;
    ack({ ok: true });
    broadcast();
  });

  // ---------- MOVEMENT (validated, throttled) ----------
  socket.on('move', (d) => {
    if (!session || session.phase !== 'playing' || !d || typeof d !== 'object') return;
    const p = currentPlayer();
    if (!p || !session.teamState) return;
    const now = Date.now();
    const elapsed = now - (p.lastMoveRecv || now - 100);
    if (elapsed < 30) return;
    p.lastMoveRecv = now;
    let x = Number(d.x), z = Number(d.z);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const maxStep = Math.min(2.5, MOVE_SPEED * 1.6 * (elapsed / 1000) + 0.15);
    const dx = x - p.pos.x, dz = z - p.pos.z, dist = Math.hypot(dx, dz);
    if (dist > maxStep) { x = p.pos.x + (dx / dist) * maxStep; z = p.pos.z + (dz / dist) * maxStep; }
    const c = constrain(p.pos, { x, z }, session.teamState[p.team].stage >= 1);
    p.pos.x = c.x;
    p.pos.z = c.z;
    const ry = Number(d.ry);
    if (Number.isFinite(ry)) p.pos.ry = ry;
    p.pos.m = !!d.m;
    p.lastMoveAt = now;
  });

  // ---------- PUZZLES (server-authoritative) ----------
  on('puzzle:submit', (d, ack) => {
    const ctx = playCtx(ack); if (!ctx) return;
    const { p, ts } = ctx;
    if (session.phase !== 'playing') {
      return ack({ ok: false, error: session.phase === 'paused' ? 'The game is paused.' : 'Submissions are locked.' });
    }
    if (ts.escaped) return ack({ ok: false, error: 'Your team has already escaped!' });
    if (Number(d.stage) !== ts.stage) return ack({ ok: false, error: 'That puzzle is already solved.' });
    const now = Date.now();
    if (now - ts.lastSubmit < 700) return ack({ ok: false, error: 'Wait a moment before trying again.' });
    ts.lastSubmit = now;

    if (!checkAnswer(ts.stage, d.answer)) {
      ts.score += SCORE.wrong;
      ts.wrong++;
      emitToTeam(p.team, 'teamEvent', { type: 'wrong', by: p.name, stage: ts.stage });
      ack({ ok: true, correct: false });
      broadcast();
      emitTeam(p.team);
      return;
    }

    const result = completeStage(p, ts);
    ack({ ok: true, correct: true, ...result });
  });

  on('puzzle:hint', (d, ack) => {
    const ctx = playCtx(ack); if (!ctx) return;
    const { ts } = ctx;
    if (session.phase !== 'playing') return ack({ ok: false, error: 'Hints are only available during play.' });
    if (ts.escaped) return ack({ ok: false, error: 'Your team has already escaped!' });
    ts.hints[ts.stage] = true;
    ack({ ok: true });
    emitTeam(ctx.p.team);
  });

  on('clue:inspect', (d, ack) => {
    const ctx = playCtx(ack); if (!ctx) return;
    const { p, ts } = ctx;
    if (session.phase !== 'playing') return ack({ ok: false, error: 'You can only search during play.' });
    const i = Number(d.i);
    if (!Number.isInteger(i) || i < 0 || i >= CLUE_POS.length) return ack({ ok: false, error: 'Nothing here.' });
    if (ts.stage < 1) return ack({ ok: false, error: 'Open the first door to reach this.' });
    const [cx, cz] = CLUE_POS[i];
    if (Math.hypot(p.pos.x - cx, p.pos.z - cz) > 3.2) return ack({ ok: false, error: 'Move closer to inspect this.' });
    const isNew = !ts.clues.has(i);
    ts.clues.add(i);
    ack({ ok: true, text: session.round.codeClues[i], isNew });
    if (isNew) emitTeam(p.team);
  });

    // ---------- HIDDEN KEY SEARCH (server-authoritative) ----------
  on('key:search', (d, ack) => {
    const ctx = playCtx(ack); if (!ctx) return;
    const { p, ts } = ctx;
    if (session.phase !== 'playing') return ack({ ok: false, error: 'You can only search during play.' });
    if (ts.escaped) return ack({ ok: false, error: 'Your team has already escaped!' });
    if (ts.stage < STAGES - 1) return ack({ ok: false, error: '🔒 The crates are sealed. Solve all 5 puzzles first!' });
    const i = Number(d.i);
    if (!Number.isInteger(i) || i < 0 || i >= KEY_SPOTS.length) return ack({ ok: false, error: 'Nothing here.' });
    const [kx, kz] = KEY_SPOTS[i];
    if (Math.hypot(p.pos.x - kx, p.pos.z - kz) > 3.2) return ack({ ok: false, error: 'Move closer to search this crate.' });
    const now = Date.now();
    if (now - ts.lastSubmit < 500) return ack({ ok: false, error: 'Searching… wait a moment.' });
    ts.lastSubmit = now;

    ts.searched.add(i);
    if (i !== session.round.keySpot) {
      emitToTeam(p.team, 'teamEvent', { type: 'searched', by: p.name, i });
      ack({ ok: true, found: false });
      emitTeam(p.team);
      return;
    }
    ack({ ok: true, found: true });
    completeStage(p, ts);
  });

  // ---------- TEAM CHAT ----------
  on('chat:send', (d, ack) => {
    const p = currentPlayer();
    if (!p || !session.teamState) return ack({ ok: false, error: 'Chat is available during the game.' });
    const text = String(d.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!text) return ack({ ok: false, error: 'Message is empty.' });
    const list = session.chats[p.team];
    list.push({ n: p.name, c: p.color, t: text });
    if (list.length > 50) list.shift();
    ack({ ok: true });
    emitTeam(p.team);
  });

  // ---------- HOST CONTROLS (server-enforced) ----------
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
        s.emit('kicked', { reason: 'You were removed from the game by the host.' });
        s.data.role = null;
        s.leave(session.code);
        s.disconnect(true);
      }
    }
    console.log(`➖ ${p.name} removed by host`);
    ack({ ok: true });
    broadcast();
    emitTeam(p.team);
  });

  hostOnly('host:start', (d, ack) => {
    if (session.phase !== 'lobby') return ack({ ok: false, error: 'The game can only start from the lobby.' });
    if (session.players.size < 1) return ack({ ok: false, error: 'At least one player must join first.' });
    initRound();
    session.phase = 'countdown';
    session.countdownEnd = Date.now() + COUNTDOWN_MS;
    session.endReason = null;
    ack({ ok: true });
    broadcast();
    emitAllTeams();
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
    session.teamState = null;
    session.round = null;
    session.firstEscapeTeam = null;
    for (const p of session.players.values()) p.ready = false;
    console.log('🔄 Game reset to lobby');
    ack({ ok: true });
    io.to(session.code).emit('team', null);
    broadcast();
  });

  // ---------- DISCONNECT ----------
  socket.on('disconnect', () => {
    if (!session) return;
    if (socket.data.role === 'player') {
      const p = session.players.get(socket.data.playerId);
      if (p && p.socketId === socket.id) {
        p.connected = false;
        p.ready = false;
        p.socketId = null;
        broadcast();
        emitTeam(p.team); // redistribute final-puzzle clues among remaining teammates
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
