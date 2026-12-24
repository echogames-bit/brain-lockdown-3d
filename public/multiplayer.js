/* BRAIN LOCKDOWN 3D — Client networking & lobby UI (Phase 1) */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const HOST = 'syahirah';
  // sessionStorage is per-tab: each test tab acts as a separate player and survives refresh.
  const KEY_HOST = 'bl_host_token';
  const KEY_PLAYER = 'bl_player';

  const socket = io({ reconnectionDelayMax: 3000 });
  let role = null;          // 'host' | 'player' | null
  let me = null;            // { id, name, token, code }
  let state = null;
  let cdEndLocal = 0, timerEndLocal = 0, lastCd = -1;

  // ---------- UI helpers ----------
  function show(name) {
    ['join', 'lobby', 'host', 'game'].forEach((s) =>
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
  const setErr = (m) => { $('#join-error').textContent = m || ''; };
  const myTeam = () => state && me ? state.teams.find((t) => t.players.some((p) => p.id === me.id)) : null;

  // ---------- JOIN FORM ----------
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
        role = 'host';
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
        else { sessionStorage.removeItem(KEY_PLAYER); role = null; show('join'); toast(res.error, 'error'); }
        return;
      }
      me = res;
      sessionStorage.setItem(KEY_PLAYER, JSON.stringify({ name: res.name, code: res.code, token: res.token }));
      role = 'player';
      render();
    });
  }

  // ---------- CONNECTION / RECONNECTION ----------
  socket.on('connect', () => {
    $('#conn').classList.add('hidden');
    const hostToken = sessionStorage.getItem(KEY_HOST);
    if (hostToken) {
      socket.emit('host:resume', { token: hostToken }, (res) => {
        if (res.ok) { role = 'host'; show('host'); render(); }
        else { sessionStorage.removeItem(KEY_HOST); role = null; show('join'); toast(res.error, 'error'); }
      });
      return;
    }
    const saved = JSON.parse(sessionStorage.getItem(KEY_PLAYER) || 'null');
    if (saved) {
      nameIn.value = saved.name;
      codeIn.value = saved.code;
      joinAsPlayer(saved, false);
    }
  });
  socket.on('disconnect', () => $('#conn').classList.remove('hidden'));
  socket.on('connect_error', () => $('#conn').classList.remove('hidden'));

  socket.on('kicked', (d) => {
    sessionStorage.removeItem(KEY_PLAYER);
    role = null; me = null; state = null;
    hideOverlays();
    show('join');
    setErr(d.reason);
    setTimeout(() => socket.connect(), 500); // reconnect so they could join again
  });
  socket.on('host:replaced', () => {
    sessionStorage.removeItem(KEY_HOST);
    role = null; state = null;
    hideOverlays();
    show('join');
    setErr('Host session opened in another tab/device.');
  });

  socket.on('state', (s) => {
    const prevPhase = state && state.phase;
    state = s;
    cdEndLocal = performance.now() + s.countdownMs;
    timerEndLocal = performance.now() + s.timeLeftMs;
    if (prevPhase && prevPhase !== s.phase) {
      if (s.phase === 'playing' && prevPhase === 'countdown') toast('GO! The game has started!', 'ok');
      if (s.phase === 'lobby' && prevPhase !== 'lobby') toast('Game reset. Back to the lobby.');
    }
    render();
  });

  // ---------- RENDERING ----------
  function hideOverlays() {
    ['#ov-countdown', '#ov-pause', '#ov-ended'].forEach((id) => $(id).classList.add('hidden'));
  }

  function render() {
    if (!role || !state) return;
    window.BL_STATE = { role, me, state }; // used by game.js in later phases
    const ph = state.phase;

    $('#ov-countdown').classList.toggle('hidden', ph !== 'countdown');
    $('#ov-pause').classList.toggle('hidden', !(ph === 'paused' && role === 'player'));
    $('#ov-ended').classList.toggle('hidden', !(ph === 'ended' && role === 'player'));
    if (ph === 'ended') {
      $('#ended-msg').textContent = state.endReason === 'time'
        ? "⏰ Time's up! Submissions are locked."
        : 'The host has ended the round.';
    }

    if (role === 'host') return renderHost();

    if (ph === 'lobby' || ph === 'countdown') {
      show('lobby');
      renderLobby();
    } else {
      show('game');
      renderGame();
    }
  }

  function renderLobby() {
    $('#l-code').textContent = state.code;
    $('#l-count').textContent = state.playerCount;
    $('#l-duration').textContent = state.durationMin;
    const team = myTeam();
    $('#l-myteam').textContent = team ? `Team ${team.name} (${team.room})` : '—';
    $('#l-status').textContent = state.phase === 'countdown'
      ? 'Game starting!'
      : (state.hostOnline ? 'Waiting for Syahirah to start the game...' : 'Waiting for Syahirah to come online...');
    const mine = team && team.players.find((p) => p.id === me.id);
    const btn = $('#ready-btn');
    btn.disabled = state.phase !== 'lobby';
    btn.textContent = mine && mine.ready ? '✅ READY' : "I'M READY";
    btn.classList.toggle('ready-on', !!(mine && mine.ready));
    renderTeams($('#l-teams'), false);
  }

  function renderTeams(container, editable) {
    container.innerHTML = '';
    const myTeamId = myTeam()?.id;
    state.teams.forEach((t) => {
      const card = el('div', 'glass team-card' + (t.id === myTeamId ? ' mine' : ''));
      card.style.setProperty('--team', t.color);
      const head = el('div', 'team-head');
      head.append(el('span', 'team-name', `TEAM ${t.name.toUpperCase()}`),
                  el('span', 'team-count', `${t.players.length}/${state.teamSize}`));
      card.append(head, el('div', 'team-room', `Room ${t.id + 1}: ${t.room}`));

      t.players.forEach((p) => {
        const slot = el('div', 'slot' + (p.connected ? '' : ' offline'));
        const av = el('div', 'avatar', initials(p.name));
        av.style.background = p.color;
        av.style.color = '#101629';
        const nm = el('span', 'pname', p.name + (me && p.id === me.id ? ' (you)' : ''));
        const badge = !p.connected ? el('span', 'badge off', 'OFFLINE')
          : p.ready ? el('span', 'badge ready', 'READY') : el('span', 'badge notready', 'NOT READY');
        slot.append(av, nm, badge);

        if (editable) {
          if (state.phase === 'lobby') {
            const sel = el('select');
            state.teams.forEach((tt) => {
              const o = el('option', null, tt.name);
              o.value = tt.id;
              if (tt.id === t.id) o.selected = true;
              sel.append(o);
            });
            sel.title = 'Move to team';
            sel.onchange = () => hostEmit('host:movePlayer', { playerId: p.id, team: Number(sel.value) });
            slot.append(sel);
          }
          const k = el('button', 'kick', '✖');
          k.title = 'Remove player';
          k.onclick = () => { if (confirm(`Remove ${p.name} from the game?`)) hostEmit('host:kick', { playerId: p.id }); };
          slot.append(k);
        }
        card.append(slot);
      });
      for (let i = t.players.length; i < state.teamSize; i++) card.append(el('div', 'slot empty', 'Open slot'));
      container.append(card);
    });
  }

  function hostEmit(event, data = {}) {
    socket.emit(event, data, (res) => { if (res && !res.ok) toast(res.error, 'error'); });
  }

  function hostWarnings() {
    const w = [];
    if (state.playerCount === 0) w.push('No players have joined yet.');
    state.teams.forEach((t) => {
      if (t.players.length === 0) w.push(`Team ${t.name} is empty and will sit out.`);
      else if (t.players.length < state.teamSize) w.push(`Team ${t.name} has only ${t.players.length}/4 players.`);
    });
    const offline = state.playerCount - state.connectedCount;
    if (offline > 0) w.push(`${offline} player(s) are disconnected.`);
    const notReady = state.teams.flatMap((t) => t.players).filter((p) => p.connected && !p.ready).length;
    if (notReady > 0) w.push(`${notReady} player(s) are not ready.`);
    return w;
  }

  function renderHost() {
    show('host');
    const ph = state.phase;
    $('#h-code').textContent = state.code;
    $('#h-count').textContent = state.playerCount;
    $('#h-phase').textContent = ph.toUpperCase();
    const dur = $('#h-duration');
    if (document.activeElement !== dur) dur.value = String(state.durationMin);
    dur.disabled = ph !== 'lobby';
    $('#btn-start').disabled = !(ph === 'lobby' && state.playerCount >= 1);
    $('#btn-pause').disabled = ph !== 'playing';
    $('#btn-resume').disabled = ph !== 'paused';
    $('#btn-end').disabled = !['countdown', 'playing', 'paused'].includes(ph);
    $('#btn-reset').disabled = ph === 'lobby';

    const ul = $('#h-warnings');
    ul.innerHTML = '';
    if (ph === 'lobby') hostWarnings().forEach((w) => ul.append(el('li', null, '⚠ ' + w)));
    renderTeams($('#h-teams'), true);
  }

  function renderGame() {
    const team = myTeam();
    if (!team) return;
    $('#g-team').textContent = `TEAM ${team.name.toUpperCase()}`;
    $('#g-team').style.color = team.color;
    $('#g-room').textContent = `Room ${team.id + 1}: ${team.room}`;
    const ul = $('#g-mates');
    ul.innerHTML = '';
    team.players.forEach((p) => {
      const li = el('li', 'slot' + (p.connected ? '' : ' offline'));
      const av = el('div', 'avatar', initials(p.name));
      av.style.background = p.color;
      li.append(av, el('span', 'pname', p.name + (p.id === me.id ? ' (you)' : '')));
      if (!p.connected) li.append(el('span', 'badge off', 'OFFLINE'));
      ul.append(li);
    });
  }

  // ---------- CONTROLS ----------
  $('#ready-btn').onclick = () => {
    const mine = myTeam()?.players.find((p) => p.id === me.id);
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
    const link = `${location.origin}/?code=${state.code}`;
    try { await navigator.clipboard.writeText(link); toast('Invite link copied!', 'ok'); }
    catch { prompt('Copy this invite link:', link); }
  };

  // ---------- SMOOTH TIMER / COUNTDOWN LOOP ----------
  function tick() {
    if (state) {
      const now = performance.now();
      if (state.phase === 'countdown') {
        const n = Math.max(0, Math.ceil((cdEndLocal - now) / 1000));
        const numEl = $('#cd-num');
        if (n !== lastCd) {
          lastCd = n;
          numEl.textContent = n === 0 ? 'GO!' : n;
          numEl.classList.remove('pop'); void numEl.offsetWidth; numEl.classList.add('pop');
        }
      } else lastCd = -1;

      const ms = state.phase === 'playing' ? timerEndLocal - now : state.timeLeftMs;
      const txt = fmt(ms);
      const low = state.phase === 'playing' && ms < 60_000;
      ['#h-timer', '#g-timer'].forEach((id) => {
        const e = $(id);
        e.textContent = txt;
        e.classList.toggle('low', low);
      });
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();