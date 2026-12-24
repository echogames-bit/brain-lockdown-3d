/* BRAIN LOCKDOWN 3D — Client networking, lobby, puzzles, host dashboard, spectator UI, celebrations */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const HOST = 'syahirah';
  const KEY_HOST = 'bl_host_token';
  const KEY_PLAYER = 'bl_player';

  const socket = io({ reconnectionDelayMax: 3000 });

  // Shared state read by game.js (the 3D layer)
  const BL = (window.BL = window.BL || {});
  Object.assign(BL, {
    role: null, me: null, state: null, team: null,
    positions: [], posAll: [], hostDetail: null,
    mode: 'lobby', spectate: { on: false, team: 0, follow: null }, uiBlocking: false,
  });
  BL.sendMove = (d) => socket.emit('move', d);

  let cdEndLocal = 0, timerEndLocal = 0, lastCd = -1;
  let resultsDismissed = false, celebratedEnd = false;

    const STAGE_NAMES = ['Number Lock', 'Memory Wall', 'Logic Terminal', 'Secret Code', 'Final Team Puzzle', 'Hidden Key'];
  const OBJECTIVES = [
    'Find the glowing NUMBER LOCK terminal in this room and press E.',
    'The door is open! Find the MEMORY WALL terminal in the back room.',
    'Find the LOGIC TERMINAL and answer the question.',
    'Search the 4 glowing crystals for clues, then use the SECRET CODE terminal.',
     'FINAL PUZZLE: share your clues in Team Chat, then unlock the EXIT CONSOLE.',
    '🗝️ HIDDEN KEY: search the 7 glowing crates (press E). Split up to find it fast!',
  ];

  // ---------------- helpers ----------------
  function show(name) {
    ['join', 'lobby', 'host', 'game', 'spec'].forEach((s) =>
      $('#screen-' + s).classList.toggle('active', s === name));
  }
  function toast(msg, type = 'info') {
    const t = document.createElement('div');
    t.className = 'toast ' + type;
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const initials = (n) => n.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  function fmt(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }
  function fmtE(ms) {
    const s = Math.max(0, Math.round((ms || 0) / 1000));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }
  const setErr = (m) => { $('#join-error').textContent = m || ''; };
  const myTeam = () => (BL.state && BL.me)
    ? BL.state.teams.find((t) => t.players.some((p) => p.id === BL.me.id)) : null;

  // ---------------- sound (Web Audio, no files needed) ----------------
  let actx = null;
  function tone(freq, dur, type = 'sine', when = 0, vol = 0.15) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = type; o.frequency.value = freq;
      const t = actx.currentTime + when;
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g).connect(actx.destination);
      o.start(t); o.stop(t + dur);
    } catch (e) { /* audio not available */ }
  }
  function sfx(kind) {
    if (kind === 'ok') { tone(660, 0.15); tone(990, 0.25, 'sine', 0.12); }
    else if (kind === 'bad') tone(170, 0.35, 'square', 0, 0.07);
    else if (kind === 'tick') tone(880, 0.08, 'triangle', 0, 0.08);
    else if (kind === 'win') [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(f, 0.4, 'triangle', i * 0.14, 0.18));
  }

  function confetti(n = 150) {
    const box = $('#confetti');
    const cols = ['#00D4FF', '#8B5CF6', '#FFD700', '#FF3B6B', '#3EF0A0', '#FFFFFF'];
    for (let i = 0; i < n; i++) {
      const c = document.createElement('i');
      c.style.left = Math.random() * 100 + 'vw';
      c.style.background = cols[i % cols.length];
      c.style.animationDuration = (2.5 + Math.random() * 2.5) + 's';
      c.style.animationDelay = Math.random() * 0.8 + 's';
      box.appendChild(c);
      setTimeout(() => c.remove(), 6500);
    }
  }

  // ---------------- JOIN ----------------
  const nameIn = $('#name'), codeIn = $('#code'), pwIn = $('#password');
  const urlCode = new URLSearchParams(location.search).get('code');
  if (urlCode) codeIn.value = urlCode.toUpperCase().slice(0, 6);

  nameIn.addEventListener('input', () => {
    const isHost = nameIn.value.trim().toLowerCase() === HOST;
    $('#pw-row').hidden = !isHost;
    $('#code-row').hidden = isHost;
    $('#join-btn').textContent = isHost ? '👑 LOGIN AS HOST' : 'JOIN LOBBY';
  });
  codeIn.addEventListener('input', () => { codeIn.value = codeIn.value.toUpperCase(); });

  $('#join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    setErr('');
    const name = nameIn.value.trim();
    if (name.length < 2) return setErr('Please enter your name (at least 2 characters).');
    if (name.toLowerCase() === HOST) {
      if (!pwIn.value) return setErr('Please enter the host password.');
      socket.emit('host:login', { name, password: pwIn.value }, (res) => {
        pwIn.value = '';
        if (!res.ok) return setErr(res.error);
        sessionStorage.setItem(KEY_HOST, res.token);
        BL.role = 'host';
        show('host');
        toast('Welcome, Syahirah! Share the lobby code with players.', 'ok');
        render();
      });
    } else {
      const code = codeIn.value.trim().toUpperCase();
      if (code.length !== 6) return setErr('Please enter the 6-character room code.');
      const saved = JSON.parse(sessionStorage.getItem(KEY_PLAYER) || 'null');
      const token = saved && saved.name.toLowerCase() === name.toLowerCase() ? saved.token : undefined;
      joinAsPlayer({ name, code, token }, true);
    }
  });

  function joinAsPlayer(payload, fromForm) {
    socket.emit('player:join', payload, (res) => {
      if (!res.ok) {
        if (fromForm) setErr(res.error);
        else { sessionStorage.removeItem(KEY_PLAYER); BL.role = null; show('join'); toast(res.error, 'error'); }
        return;
      }
      BL.me = res;
      sessionStorage.setItem(KEY_PLAYER, JSON.stringify({ name: res.name, code: res.code, token: res.token }));
      BL.role = 'player';
      render();
    });
  }

  // ---------------- CONNECTION ----------------
  socket.on('connect', () => {
    $('#conn').classList.add('hidden');
    const hostToken = sessionStorage.getItem(KEY_HOST);
    if (hostToken) {
      socket.emit('host:resume', { token: hostToken }, (res) => {
        if (res.ok) { BL.role = 'host'; show('host'); render(); }
        else { sessionStorage.removeItem(KEY_HOST); BL.role = null; show('join'); toast(res.error, 'error'); }
      });
      return;
    }
    const saved = JSON.parse(sessionStorage.getItem(KEY_PLAYER) || 'null');
    if (saved) { nameIn.value = saved.name; codeIn.value = saved.code; joinAsPlayer(saved, false); }
  });
  socket.on('disconnect', () => $('#conn').classList.remove('hidden'));
  socket.on('connect_error', () => $('#conn').classList.remove('hidden'));

  function backToJoin(msg) {
    BL.role = null; BL.me = null; BL.state = null; BL.team = null; BL.mode = 'lobby';
    closeModal();
    ['#ov-countdown', '#ov-pause', '#ov-results', '#ov-menu'].forEach((id) => $(id).classList.add('hidden'));
    show('join');
    setErr(msg);
  }
  socket.on('kicked', (d) => {
    sessionStorage.removeItem(KEY_PLAYER);
    backToJoin(d.reason);
    setTimeout(() => socket.connect(), 500);
  });
  socket.on('host:replaced', () => {
    sessionStorage.removeItem(KEY_HOST);
    backToJoin('Host session opened in another tab/device.');
  });

  // ---------------- SERVER EVENTS ----------------
  socket.on('state', (s) => {
    const prev = BL.state && BL.state.phase;
    BL.state = s;
    cdEndLocal = performance.now() + s.countdownMs;
    timerEndLocal = performance.now() + s.timeLeftMs;
    if (prev !== s.phase) {
      if (s.phase === 'countdown') { resultsDismissed = false; celebratedEnd = false; }
      if (s.phase === 'playing' && prev === 'countdown') { toast('GO! Find the first terminal!', 'ok'); sfx('ok'); }
      if (s.phase === 'lobby' && prev && prev !== 'lobby') { toast('Back to the lobby.'); closeModal(); }
      if (s.phase === 'ended' && !celebratedEnd) {
        celebratedEnd = true;
        closeModal();
        if (s.rankings.length) { sfx('win'); confetti(); }
      }
    }
    render();
  });

  socket.on('team', (v) => {
    BL.team = v;
    if (modal.open && modal.kind === 'puzzle') {
      if (!v || v.stage !== modal.stage || v.escaped) closeModal();
      else if (modal.refresh) modal.refresh();
    }
    renderGame();
  });

  socket.on('pos', (d) => { BL.positions = (d && d.list) || []; });
  socket.on('posAll', (a) => { BL.posAll = a || []; });
  socket.on('hostDetail', (d) => {
    BL.hostDetail = d;
    if (BL.role === 'host' && BL.spectate.on) renderSpec();
  });

  socket.on('teamEvent', (e) => {
    if (e.type === 'solved') {
      toast(`✅ ${e.by} solved ${STAGE_NAMES[e.stage]}! +${e.gained}${e.bonuses.length ? ' (' + e.bonuses.join(', ') + ')' : ''}`, 'ok');
      sfx('ok');
            if (e.stage === 0) toast('🚪 The door is open! Head to the back room.', 'ok');
      if (e.stage === 4) toast('🗝️ The exit needs a KEY! Search the glowing crates!', 'ok');
        } else if (e.type === 'searched') {
      toast(`🔍 ${e.by} searched crate ${e.i + 1}: empty`);
    } else if (e.type === 'wrong') {
      toast(`❌ ${e.by} entered a wrong answer (-10)`, 'error');
      sfx('bad');
    }
  });

  socket.on('teamEscaped', (e) => {
    const t = BL.state && BL.state.teams[e.team];
    const name = t ? t.name.toUpperCase() : '';
    const mine = BL.role === 'player' && BL.team && BL.team.teamId === e.team;
    const b = $('#escape-banner');
    b.innerHTML = '';
    b.append(
      el('div', 'eb-1', mine ? '🏆 CONGRATULATIONS!' : e.first ? '🚨 FIRST ESCAPE!' : '🚪 ESCAPE!'),
      el('div', 'eb-2', `TEAM ${name} HAS ESCAPED!`),
      el('div', 'eb-3', `Time ${fmtE(e.ms)} · Rank #${e.rank}`));
    b.classList.remove('hidden');
    b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
    clearTimeout(b._t);
    b._t = setTimeout(() => b.classList.add('hidden'), 4500);
    if (mine || BL.role === 'host') { confetti(); sfx('win'); } else sfx('ok');
  });

  // ---------------- MAIN RENDER ----------------
  function render() {
    const s = BL.state;
    if (!BL.role || !s) return;
    const ph = s.phase;
    $('#ov-countdown').classList.toggle('hidden', ph !== 'countdown');
    $('#ov-pause').classList.toggle('hidden', !(ph === 'paused' && BL.role === 'player'));
    const showResults = ph === 'ended' && !resultsDismissed;
    $('#ov-results').classList.toggle('hidden', !showResults);
    if (showResults) renderResults();

    if (BL.role === 'host') {
      if (BL.spectate.on && ph !== 'lobby') {
        show('spec');
        BL.mode = showResults ? 'trophy' : 'spectate';
        renderSpec();
      } else {
        BL.spectate.on = false;
        show('host');
        BL.mode = showResults ? 'trophy' : 'lobby';
        renderHost();
      }
      return;
    }

    if (ph === 'lobby') {
      show('lobby');
      BL.mode = 'lobby';
      $('#ov-menu').classList.add('hidden');
      updateBlocking();
      renderLobby();
    } else {
      show('game');
      BL.mode = showResults ? 'trophy' : 'play';
      const touch = matchMedia('(pointer: coarse)').matches;
      $('#touch').classList.toggle('hidden', !touch || showResults);
      renderGame();
    }
  }

  // ---------------- LOBBY ----------------
  function renderLobby() {
    const s = BL.state;
    $('#l-code').textContent = s.code;
    $('#l-count').textContent = s.playerCount;
    $('#l-duration').textContent = s.durationMin;
    const team = myTeam();
    $('#l-myteam').textContent = team ? `Team ${team.name} (${team.room})` : '—';
    $('#l-status').textContent = s.hostOnline ? 'Waiting for Syahirah to start the game...' : 'Waiting for Syahirah to come online...';
    const mine = team && team.players.find((p) => p.id === BL.me.id);
    const btn = $('#ready-btn');
    btn.disabled = s.phase !== 'lobby';
    btn.textContent = mine && mine.ready ? '✅ READY' : "I'M READY";
    btn.classList.toggle('ready-on', !!(mine && mine.ready));
    renderTeams($('#l-teams'), false);
  }

  function renderTeams(container, editable) {
    const s = BL.state;
    container.innerHTML = '';
    const myId = myTeam() ? myTeam().id : -1;
    s.teams.forEach((t) => {
      const card = el('div', 'glass team-card' + (t.id === myId ? ' mine' : ''));
      card.style.setProperty('--team', t.color);
      const head = el('div', 'team-head');
      head.append(el('span', 'team-name', `TEAM ${t.name.toUpperCase()}`), el('span', 'team-count', `${t.players.length}/${s.teamSize}`));
      card.append(head, el('div', 'team-room', `Room ${t.id + 1}: ${t.room}`));
      t.players.forEach((p) => {
        const slot = el('div', 'slot' + (p.connected ? '' : ' offline'));
        const av = el('div', 'avatar', initials(p.name));
        av.style.background = p.color;
        const nm = el('span', 'pname', p.name + (BL.me && p.id === BL.me.id ? ' (you)' : ''));
        const badge = !p.connected ? el('span', 'badge off', 'OFFLINE')
          : p.ready ? el('span', 'badge ready', 'READY') : el('span', 'badge notready', 'NOT READY');
        slot.append(av, nm, badge);
        if (editable) {
          const sel = el('select');
          s.teams.forEach((tt) => {
            const o = el('option', null, tt.name);
            o.value = tt.id;
            if (tt.id === t.id) o.selected = true;
            sel.append(o);
          });
          sel.title = 'Move to team';
          sel.onchange = () => hostEmit('host:movePlayer', { playerId: p.id, team: Number(sel.value) });
          const k = el('button', 'kick', '✖');
          k.title = 'Remove player';
          k.onclick = () => { if (confirm(`Remove ${p.name} from the game?`)) hostEmit('host:kick', { playerId: p.id }); };
          slot.append(sel, k);
        }
        card.append(slot);
      });
      for (let i = t.players.length; i < s.teamSize; i++) card.append(el('div', 'slot empty', 'Open slot'));
      container.append(card);
    });
  }

  // ---------------- HOST ----------------
  function hostEmit(event, data = {}) {
    socket.emit(event, data, (res) => { if (res && !res.ok) toast(res.error, 'error'); });
  }

  function hostWarnings() {
    const s = BL.state, w = [];
    if (s.playerCount === 0) w.push('No players have joined yet.');
    s.teams.forEach((t) => {
      if (t.players.length === 0) w.push(`Team ${t.name} is empty and will sit out.`);
      else if (t.players.length < s.teamSize) w.push(`Team ${t.name} has only ${t.players.length}/4 players (final clues are shared out automatically).`);
    });
    const offline = s.playerCount - s.connectedCount;
    if (offline > 0) w.push(`${offline} player(s) are disconnected.`);
    const notReady = s.teams.flatMap((t) => t.players).filter((p) => p.connected && !p.ready).length;
    if (notReady > 0) w.push(`${notReady} player(s) are not ready.`);
    return w;
  }

  function renderHost() {
    const s = BL.state, ph = s.phase;
    $('#h-code').textContent = s.code;
    $('#h-count').textContent = s.playerCount;
    $('#h-phase').textContent = ph.toUpperCase();
    const dur = $('#h-duration');
    if (document.activeElement !== dur) dur.value = String(s.durationMin);
    dur.disabled = ph !== 'lobby';
    $('#btn-start').disabled = !(ph === 'lobby' && s.playerCount >= 1);
    $('#btn-pause').disabled = ph !== 'playing';
    $('#btn-resume').disabled = ph !== 'paused';
    $('#btn-end').disabled = !['countdown', 'playing', 'paused'].includes(ph);
    $('#btn-reset').disabled = ph === 'lobby';
    const ul = $('#h-warnings');
    ul.innerHTML = '';
    const lobby = ph === 'lobby';
    if (lobby) hostWarnings().forEach((w) => ul.append(el('li', null, '⚠ ' + w)));
    $('#h-lobby-view').classList.toggle('hidden', !lobby);
    $('#h-live-view').classList.toggle('hidden', lobby);
    if (lobby) renderTeams($('#h-teams'), true);
    else { renderRooms(); renderBoard($('#h-board'), false); }
  }

  function renderRooms() {
    const s = BL.state, box = $('#h-rooms');
    box.innerHTML = '';
    s.teams.forEach((t) => {
      const c = el('div', 'glass room-card' + (t.escaped ? ' escaped' : ''));
      c.style.setProperty('--team', t.color);
      c.append(el('div', 'team-name', `ROOM ${t.id + 1}: TEAM ${t.name.toUpperCase()}`), el('div', 'team-room', t.room));
      const line = (label, val) => { const d = el('div', 'rc-line', label + ': '); d.append(el('b', null, val)); return d; };
      c.append(line('Players', `${t.players.length}/${s.teamSize}`), line('Progress', `${t.progress}%`));
      const bar = el('div', 'bar'), fill = el('i');
      fill.style.width = t.progress + '%';
      bar.append(fill);
      c.append(bar, line('Status', t.status), line('Score', `${t.score} pts`));
      const chips = el('div', 'chips');
      t.players.forEach((p) => {
        const ch = el('span', 'chip' + (p.connected ? '' : ' off'), p.name);
        const k = el('button', 'kick', '✖');
        k.title = 'Remove player';
        k.onclick = () => { if (confirm(`Remove ${p.name}?`)) hostEmit('host:kick', { playerId: p.id }); };
        ch.append(k);
        chips.append(ch);
      });
      c.append(chips);
      const b = el('button', 'btn primary small', '🎥 SPECTATE ROOM');
      b.disabled = !t.active;
      b.onclick = () => startSpectate(t.id);
      c.append(b);
      box.append(c);
    });
  }

  function renderBoard(box, animate) {
    const s = BL.state;
    box.innerHTML = '';
    if (!s.rankings.length) { box.append(el('p', 'muted', 'No active teams.')); return; }
    s.rankings.forEach((id, i) => {
      const t = s.teams[id];
      const r = el('div', 'brow' + (i === 0 ? ' first' : '') + (animate ? ' anim' : ''));
      r.style.setProperty('--team', t.color);
      if (animate) r.style.animationDelay = (0.3 + i * 0.15) + 's';
      r.append(
        el('b', 'rank', ['🥇', '🥈', '🥉'][i] || `#${i + 1}`),
        el('span', 'bname', `Team ${t.name}`),
        el('span', 'bstat', t.escaped ? `Escaped ${fmtE(t.escapeMs)}` : `${t.progress}% · ${t.status}`),
        el('b', 'bscore', `${t.score} pts`));
      box.append(r);
    });
  }

  // ---------------- RESULTS / WINNER ----------------
  let lastResultsKey = '';
  function renderResults() {
    const s = BL.state;
    const key = JSON.stringify(s.rankings) + s.teams.map((t) => t.score).join(',');
    const top = s.rankings.length ? s.teams[s.rankings[0]] : null;
    if (!top) {
      $('#r-title').textContent = '🏁 ROUND OVER';
      $('#r-sub').textContent = 'No teams took part.';
    } else if (top.escaped) {
      $('#r-title').textContent = '🏆 CONGRATULATIONS!';
      $('#r-sub').textContent = `TEAM ${top.name.toUpperCase()} HAS ESCAPED!`;
    } else {
      $('#r-title').textContent = "⏰ TIME'S UP!";
      $('#r-sub').textContent = `TEAM ${top.name.toUpperCase()} WINS ON PROGRESS & POINTS`;
    }
    $('#r-sub').style.color = top ? top.color : '';
    const w = $('#r-winner');
    w.innerHTML = '';
    if (top) {
      const stat = (label, val) => { const d = el('div', 'stat', label + ': '); d.append(el('b', null, val)); return d; };
      w.append(
        stat('Players', top.players.map((p) => p.name).join(', ') || '—'),
        stat('Total score', `${top.score} pts`),
        stat('Completion time', top.escaped ? fmtE(top.escapeMs) : 'Did not escape'));
    }
    if (key !== lastResultsKey) { lastResultsKey = key; renderBoard($('#r-board'), true); }
    const reason = s.endReason === 'time' ? "Time's up! Submissions are locked."
      : s.endReason === 'allEscaped' ? 'Every team escaped!' : 'The host ended the round.';
    $('#r-foot').textContent = BL.role === 'host' ? reason : `${reason} Waiting for Syahirah to start another round…`;
    $('#r-again').classList.toggle('hidden', BL.role !== 'host');
    $('#r-close').classList.toggle('hidden', BL.role !== 'host');
  }
  $('#r-again').onclick = () => hostEmit('host:reset');
  $('#r-close').onclick = () => { resultsDismissed = true; render(); };

  // ---------------- PLAYER GAME HUD ----------------
  function renderDots(box, stage, escaped) {
    box.innerHTML = '';
        for (let i = 0; i < 6; i++) {
      box.append(el('i', escaped || i < stage ? 'done' : i === stage ? 'active' : ''));
    }
  }

  function renderChat(box, list) {
    list = list || [];
    const key = list.length + '|' + (list.length ? list[list.length - 1].t : '');
    if (box._key === key) return;
    box._key = key;
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    box.innerHTML = '';
    if (!list.length) box.append(el('div', 'empty', 'No messages yet. Say hi to your team!'));
    list.forEach((m) => {
      const d = el('div', 'msg');
      const n = el('b', null, m.n + ':');
      n.style.color = m.c;
      d.append(n, document.createTextNode(m.t));
      box.append(d);
    });
    if (atBottom || box._first !== true) { box.scrollTop = box.scrollHeight; box._first = true; }
  }

  function renderNotes(box, tv, isHost) {
    box.innerHTML = '';
    box.append(el('h5', null, `🔎 CRYSTAL CLUES (${tv.clues.length}/4)`));
    if (!tv.clues.length) box.append(el('div', 'muted', tv.stage >= 1 ? 'Find the glowing crystals in the back room.' : 'Open the first door to start searching.'));
    tv.clues.forEach((c) => box.append(el('div', 'note', `Crystal ${c.i + 1}: ${c.text}`)));
    if (tv.stage === 4 && !tv.escaped) {
      box.append(el('h5', null, isHost ? '🧩 ALL FINAL CLUES' : '🧩 YOUR FINAL CLUES'));
      tv.finalClues.forEach((c) => box.append(el('div', 'note final', c.text)));
      if (!isHost) box.append(el('div', 'muted', 'Your teammates hold the other clues. Share them in Team Chat!'));
    }
        if (tv.stage === 5 && !tv.escaped) {
      const sr = tv.searched || [];
      box.append(el('h5', null, `🗝️ CRATES SEARCHED (${sr.length}/7)`));
      box.append(el('div', 'muted', sr.length
        ? 'Empty: crate ' + sr.map((i) => i + 1).join(', ')
        : 'Search the glowing crates around the room.'));
      if (isHost && tv.keySpot != null) box.append(el('div', 'note final', `👑 Key is in crate ${tv.keySpot + 1}`));
    }
    if (tv.hint) { box.append(el('h5', null, '💡 HINT')); box.append(el('div', 'note', tv.hint)); }
  }

  function renderGame() {
    const s = BL.state, tv = BL.team;
    if (BL.role !== 'player' || !s) return;
    const team = myTeam();
    if (!team) return;
    $('#g-team').textContent = `TEAM ${team.name.toUpperCase()}`;
    $('#g-team').style.color = team.color;
    $('#g-room').textContent = `Room ${team.id + 1}: ${team.room}`;
    if (!tv) return;
    $('#g-score').textContent = tv.score;
    renderDots($('#g-dots'), tv.stage, tv.escaped);
    $('#g-obj').textContent = tv.escaped
      ? `🎉 ESCAPED in ${fmtE(tv.escapeMs)}! Watch the leaderboard.`
      : s.phase === 'countdown' ? 'Get ready… look around your room!' : `Puzzle ${tv.stage + 1}/6: ${OBJECTIVES[tv.stage]}`
    renderNotes($('#g-notes'), tv, false);
    renderChat($('#g-chat'), tv.chat);
  }

  document.querySelectorAll('.tab').forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));
  function switchTab(name) {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    $('#tab-chat').classList.toggle('hidden', name !== 'chat');
    $('#tab-notes').classList.toggle('hidden', name !== 'notes');
  }

  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('#chat-input');
    const text = inp.value.trim();
    if (!text) { inp.blur(); return; }
    socket.emit('chat:send', { text }, (res) => { if (!res.ok) toast(res.error, 'error'); });
    inp.value = '';
    inp.blur();
  });
  $('#btn-chat').onclick = () => $('#g-side').classList.toggle('open');

  // ---------------- SPECTATOR (HOST) ----------------
  function startSpectate(id) {
    BL.spectate = { on: true, team: id, follow: null };
    render();
  }
  $('#spec-back').onclick = () => { BL.spectate.on = false; render(); };

  function describePuzzle(box, d) {
    box.innerHTML = '';
    if (!d) { box.append(el('div', 'muted', 'Loading…')); return; }
    if (d.escaped) { box.append(el('div', 'note final', `🎉 Escaped in ${fmtE(d.escapeMs)}!`)); return; }
    const p = d.puzzle;
    if (!p) return;
    box.append(el('h5', null, `PUZZLE ${d.stage + 1}: ${p.title}`));
    if (p.type === 'number') box.append(el('div', 'note', `Sequence: ${p.seq}`));
    if (p.type === 'memory') box.append(el('div', 'note', `Sequence: ${p.seq.map((k) => p.symbols[k]).join(' ')}`));
    if (p.type === 'logic') {
      box.append(el('div', 'note', p.q));
      p.options.forEach((o, i) => box.append(el('div', 'muted', `${'ABCD'[i]}) ${o}`)));
    }
        if (p.type === 'code' || p.type === 'final' || p.type === 'key') renderNotes(box, d, true);
    else if (d.hint) box.append(el('div', 'note', '💡 Hint used: ' + d.hint));
  }

  function renderSpec() {
    const s = BL.state;
    if (!s || !BL.spectate.on) return;
    const id = BL.spectate.team, t = s.teams[id];
    const d = BL.hostDetail && BL.hostDetail[id];
    $('#s-team').textContent = `TEAM ${t.name.toUpperCase()}`;
    $('#s-team').style.color = t.color;
    $('#s-room').textContent = `Room ${id + 1}: ${t.room} · ${t.players.length}/4 players · ${t.progress}%`;
    $('#s-score').textContent = t.score;
    renderDots($('#s-dots'), t.stage, t.escaped);
    $('#s-obj').textContent = `Status: ${t.status}`;

    const rooms = $('#s-rooms');
    rooms.innerHTML = '';
    s.teams.forEach((tt) => {
      const b = el('button', 'btn' + (tt.id === id ? ' active' : ''), tt.name);
      b.disabled = !tt.active;
      b.onclick = () => { BL.spectate.team = tt.id; BL.spectate.follow = null; renderSpec(); };
      rooms.append(b);
    });

    const views = $('#s-views');
    views.innerHTML = '';
    const free = el('button', 'btn' + (!BL.spectate.follow ? ' active' : ''), '🎥 Free Camera');
    free.onclick = () => { BL.spectate.follow = null; renderSpec(); };
    views.append(free);
    t.players.filter((p) => p.connected).forEach((p) => {
      const b = el('button', 'btn' + (BL.spectate.follow === p.id ? ' active' : ''), '👤 ' + p.name);
      b.onclick = () => { BL.spectate.follow = p.id; renderSpec(); };
      views.append(b);
    });

    describePuzzle($('#s-puzzle'), d);
    renderChat($('#s-chat'), d ? d.chat : []);
  }

  // ---------------- PUZZLE MODAL ----------------
  const modal = { open: false, kind: null, stage: null, refresh: null };

  function openModal(title, kind, stage = null) {
    modal.open = true; modal.kind = kind; modal.stage = stage; modal.refresh = null;
    $('#m-title').textContent = title;
    $('#m-body').innerHTML = '';
    $('#m-msg').textContent = '';
    $('#m-msg').className = '';
    $('#m-hint').classList.add('hidden');
    $('#m-hintbtn').classList.toggle('hidden', kind !== 'puzzle');
    $('#modal').classList.remove('hidden');
    updateBlocking();
    return $('#m-body');
  }
  function closeModal() {
    modal.open = false;
    modal.refresh = null;
    $('#modal').classList.add('hidden');
    updateBlocking();
  }
  function updateBlocking() {
    BL.uiBlocking = modal.open || !$('#ov-menu').classList.contains('hidden');
  }
  function msg(text, type) { const m = $('#m-msg'); m.textContent = text; m.className = type || ''; }
  function shake() { const c = $('#modal-card'); c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake'); }

  $('#m-close').onclick = closeModal;
  $('#m-hintbtn').onclick = () => socket.emit('puzzle:hint', {}, (res) => { if (!res.ok) toast(res.error, 'error'); });

  function answerForm(placeholder, onSubmit, inputMode) {
    const f = el('form', 'answer-form');
    const inp = el('input');
    inp.placeholder = placeholder;
    inp.maxLength = 20;
    if (inputMode) inp.inputMode = inputMode;
    const b = el('button', 'btn primary', 'SUBMIT');
    b.type = 'submit';
    f.append(inp, b);
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!inp.value.trim()) return msg('Type an answer first.', 'err');
      onSubmit(inp.value.trim());
      inp.select();
    });
    setTimeout(() => inp.focus(), 50);
    return f;
  }

  function memoryUI(body, p, submit) {
    const display = el('div', 'mem-display');
    const cells = p.seq.map(() => el('span', 'mem-cell', '?'));
    display.append(...cells);
    const entered = [];
    const out = el('div', 'mem-entered', 'Your sequence: —');
    const showEntered = () => { out.textContent = 'Your sequence: ' + (entered.length ? entered.map((k) => p.symbols[k]).join(' ') : '—'); };
    const pad = el('div', 'mem-pad');
    p.symbols.forEach((sym, i) => {
      const b = el('button', 'btn sym', sym);
      b.onclick = () => { if (entered.length < p.seq.length) { entered.push(i); showEntered(); tone(400 + i * 90, 0.15, 'triangle', 0, 0.1); } };
      pad.append(b);
    });
    let timers = [];
    const play = () => {
      timers.forEach(clearTimeout);
      timers = [];
      const reset = () => cells.forEach((c) => { c.textContent = '?'; c.classList.remove('lit'); });
      reset();
      p.seq.forEach((k, i) => timers.push(setTimeout(() => {
        reset();
        cells[i].textContent = p.symbols[k];
        cells[i].classList.add('lit');
        tone(400 + k * 90, 0.2, 'triangle', 0, 0.1);
      }, 500 + i * 800)));
      timers.push(setTimeout(reset, 500 + p.seq.length * 800 + 300));
    };
    const row = el('div', 'm-row');
    const replay = el('button', 'btn small', '👁 Show Again');
    const clear = el('button', 'btn small', '⌫ Clear');
    const go = el('button', 'btn primary small', 'SUBMIT');
    replay.onclick = play;
    clear.onclick = () => { entered.length = 0; showEntered(); };
    go.onclick = () => {
      if (entered.length !== p.seq.length) return msg(`Enter all ${p.seq.length} symbols.`, 'err');
      submit(entered.slice());
      entered.length = 0;
      showEntered();
    };
    row.append(replay, clear, go);
    body.append(el('p', 'muted', 'Watch the glowing symbols, then repeat the sequence in order.'), display, pad, out, row);
    play();
  }

  function openPuzzle() {
    const tv = BL.team, p = tv && tv.puzzle;
    if (!p) return;
    const st = tv.stage;
        const body = openModal(`🧩 PUZZLE ${st + 1}/6 · ${p.title}`, 'puzzle', st);
    const submit = (answer) => {
      socket.emit('puzzle:submit', { stage: st, answer }, (res) => {
        if (!res.ok) return msg(res.error, 'err');
        if (res.correct) msg('✅ Correct!', 'ok');
        else { msg('❌ Wrong answer (-10 points). Try again!', 'err'); shake(); }
      });
    };
    let live = null;
    if (p.type === 'number') {
      body.append(el('p', 'muted', 'What number comes next in this pattern?'), el('div', 'seq', p.seq), answerForm('Your answer', submit, 'numeric'));
    } else if (p.type === 'memory') {
      memoryUI(body, p, submit);
    } else if (p.type === 'logic') {
      body.append(el('p', 'question', p.q));
      const opts = el('div', 'options');
      p.options.forEach((o, i) => {
        const b = el('button', 'btn', `${'ABCD'[i]}) ${o}`);
        b.onclick = () => submit(i);
        opts.append(b);
      });
      body.append(opts);
    } else if (p.type === 'code') {
      body.append(el('p', 'muted', 'Four glowing crystals in this room each hide one digit of the 4-digit code. Walk to each crystal and press E. Clues found by any teammate appear below.'));
      live = el('div', 'notes');
      body.append(live, answerForm('4-digit code', submit, 'numeric'));
    } else if (p.type === 'final') {
      body.append(el('p', 'muted', 'Each teammate sees different clues. Combine ALL clues in Team Chat to spell the 4-letter password.'));
      live = el('div', 'notes');
           body.append(live, answerForm('4-letter word', submit));
    } else if (p.type === 'key') {
      body.append(el('p', 'question', '🔒 The exit is locked with a physical key!'),
        el('p', 'muted', 'The key is hidden in ONE of the 7 glowing crates around the room. Walk to each crate and press E to search. Split up to find it faster!'));
      live = el('div', 'notes');
      body.append(live);
    }
    modal.refresh = () => {
      const t = BL.team;
      if (!t) return;
      const h = $('#m-hint');
      h.classList.toggle('hidden', !t.hint);
      h.textContent = t.hint ? '💡 ' + t.hint : '';
      $('#m-hintbtn').disabled = !!t.hint;
      if (live) renderNotes(live, t, false);
    };
    modal.refresh();
  }

  // Called by game.js when the player presses E near an object
  BL.interact = (o) => {
    const tv = BL.team, s = BL.state;
    if (!tv || !s) return;
    if (s.phase !== 'playing') return toast(s.phase === 'paused' ? 'The game is paused.' : 'The round is not active.', 'error');
    if (o.kind === 'clue') {
      socket.emit('clue:inspect', { i: o.i }, (res) => {
        if (!res.ok) return toast(res.error, 'error');
        const body = openModal(`🔎 CRYSTAL ${o.i + 1}`, 'clue');
        body.append(el('p', 'clue-text', res.text),
          el('p', 'muted', res.isNew ? "Added to your team's clue list (📜 Clues tab)!" : 'Your team already found this clue.'));
        if (res.isNew) sfx('ok');
      });
      return;
    }
        if (o.kind === 'crate') {
      socket.emit('key:search', { i: o.i }, (res) => {
        if (!res.ok) return toast(res.error, 'error');
        if (res.found) toast('🗝️ YOU FOUND THE HIDDEN KEY! The exit is opening!', 'ok');
        else { toast(`📦 Crate ${o.i + 1} is empty. Keep searching!`); sfx('bad'); }
      });
      return;
    }
    if (tv.escaped) return toast('Your team has already escaped! 🎉', 'ok');
    const keyStageAtExit = tv.stage === 5 && o.stage === 4;
    if (o.stage < tv.stage && !keyStageAtExit) return toast('✅ This puzzle is already solved.', 'ok');
    if (o.stage > tv.stage) return toast('🔒 Locked. Solve the earlier puzzles first.', 'error');
    openPuzzle();
  };

  let lastPrompt = null;
  BL.setPrompt = (t) => {
    if (t === lastPrompt) return;
    lastPrompt = t;
    const p = $('#prompt');
    p.textContent = t || '';
    p.classList.toggle('hidden', !t);
  };

  // ---------------- MENU & KEYBOARD ----------------
  $('#menu-resume').onclick = () => { $('#ov-menu').classList.add('hidden'); updateBlocking(); };
  $('#menu-leave').onclick = () => {
    if (!confirm('Leave the game? You can rejoin later with the same name.')) return;
    sessionStorage.removeItem(KEY_PLAYER);
    location.href = location.pathname;
  };

  document.addEventListener('keydown', (e) => {
    const a = document.activeElement;
    const typing = a && (a.tagName === 'INPUT' || a.tagName === 'SELECT' || a.tagName === 'TEXTAREA');
    if (e.key === 'Escape') {
      if (modal.open) { closeModal(); return; }
      if (typing) { a.blur(); return; }
      if (BL.role === 'player' && BL.mode === 'play') {
        $('#ov-menu').classList.toggle('hidden');
        updateBlocking();
      }
      return;
    }
    if (e.key === 'Enter' && !typing && BL.mode === 'play' && !BL.uiBlocking) {
      e.preventDefault();
      switchTab('chat');
      $('#g-side').classList.add('open');
      $('#chat-input').focus();
    }
  });

  // ---------------- HOST BUTTONS ----------------
  $('#ready-btn').onclick = () => {
    const t = myTeam();
    const mine = t && t.players.find((p) => p.id === BL.me.id);
    socket.emit('player:ready', { ready: !(mine && mine.ready) }, (res) => { if (!res.ok) toast(res.error, 'error'); });
  };
  $('#h-duration').onchange = (e) => hostEmit('host:setDuration', { minutes: Number(e.target.value) });
  $('#btn-start').onclick = () => {
    const w = hostWarnings();
    if (w.length && !confirm('Heads up:\n\n• ' + w.join('\n• ') + '\n\nStart the game anyway?')) return;
    hostEmit('host:start');
  };
  $('#btn-pause').onclick = () => hostEmit('host:pause');
  $('#btn-resume').onclick = () => hostEmit('host:resume');
  $('#btn-end').onclick = () => { if (confirm('End the current round for everyone?')) hostEmit('host:end'); };
  $('#btn-reset').onclick = () => { if (confirm('Reset to the lobby? Teams are kept.')) hostEmit('host:reset'); };
  $('#copy-link').onclick = async () => {
    const link = `${location.origin}/?code=${BL.state.code}`;
    try { await navigator.clipboard.writeText(link); toast('Invite link copied!', 'ok'); }
    catch (e) { prompt('Copy this invite link:', link); }
  };

  // ---------------- TIMER LOOP ----------------
  function tick() {
    const s = BL.state;
    if (s) {
      const now = performance.now();
      if (s.phase === 'countdown') {
        const n = Math.max(0, Math.ceil((cdEndLocal - now) / 1000));
        if (n !== lastCd) {
          lastCd = n;
          const numEl = $('#cd-num');
          numEl.textContent = n === 0 ? 'GO!' : n;
          numEl.classList.remove('pop'); void numEl.offsetWidth; numEl.classList.add('pop');
          if (n <= 3) sfx('tick');
        }
      } else lastCd = -1;
      const ms = s.phase === 'playing' ? timerEndLocal - now : s.timeLeftMs;
      const txt = fmt(ms);
      const low = s.phase === 'playing' && ms < 60_000;
      ['#h-timer', '#g-timer', '#s-timer'].forEach((id) => {
        const e = $(id);
        e.textContent = txt;
        e.classList.toggle('low', low);
      });
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();
