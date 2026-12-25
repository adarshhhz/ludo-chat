// Screens and rendering. Reads state from net.js and only ever sends requests back.
(function () {
  const $ = (id) => document.getElementById(id);
  const L = window.Ludo;
  const { Net, FX } = window;
  const S = FX.settings;
  const NAMES = { red: 'Red', green: 'Green', yellow: 'Yellow', blue: 'Blue' };

  // Board geometry as [row, col] on a 15x15 grid.
  const TRACK = [[6,1],[6,2],[6,3],[6,4],[6,5],[5,6],[4,6],[3,6],[2,6],[1,6],[0,6],[0,7],[0,8],[1,8],[2,8],[3,8],[4,8],[5,8],[6,9],[6,10],[6,11],[6,12],[6,13],[6,14],[7,14],[8,14],[8,13],[8,12],[8,11],[8,10],[8,9],[9,8],[10,8],[11,8],[12,8],[13,8],[14,8],[14,7],[14,6],[13,6],[12,6],[11,6],[10,6],[9,6],[8,5],[8,4],[8,3],[8,2],[8,1],[8,0],[7,0],[6,0]];
  const HOMEPATH = {
    red: [[7,1],[7,2],[7,3],[7,4],[7,5]], green: [[1,7],[2,7],[3,7],[4,7],[5,7]],
    yellow: [[7,13],[7,12],[7,11],[7,10],[7,9]], blue: [[13,7],[12,7],[11,7],[10,7],[9,7]],
  };
  const YARDS = { red: [0,0], green: [0,9], yellow: [9,9], blue: [9,0] };
  const FINISH = { red: [7,6.3], green: [6.3,7], yellow: [7,7.7], blue: [7.7,7] };

  let room = null;
  let boardView = null, diceView = null, view3d = null, viewRun = 0;
  let seenRoll = null, rolling = false, wasMyTurn = false, celebrated = null, unread = 0;

  const read = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  let profile = { name: '', avatar: Net.AVATARS[0], ...read('ludo-profile', {}) };
  if (!profile.name) { try { profile.name = localStorage.getItem('ludo-name') || ''; } catch {} }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const player = (color) => room && room.players.find((p) => p.color === color);

  // ---------- board ----------
  function position(color, progress, i) {
    if (progress === L.YARD) {
      const [r, c] = YARDS[color];
      return [r + 2 + Math.floor(i / 2) * 2, c + 2 + (i % 2) * 2];
    }
    let rc;
    if (progress === L.HOME) rc = FINISH[color];
    else if (progress > 50) rc = HOMEPATH[color][progress - 51];
    else rc = TRACK[L.trackIndex(color, progress)];
    return [rc[0] + 0.5, rc[1] + 0.5];
  }

  const tokenEls = {};
  function buildBoard() {
    const board = $('board');
    const place = (node, r, c, span = 1) => {
      node.style.gridArea = `${r + 1} / ${c + 1} / span ${span} / span ${span}`;
      board.append(node);
    };
    L.COLORS.forEach((color) => place(el('div', 'yard ' + color), ...YARDS[color], 6));
    place(el('div', 'center'), 6, 6, 3);
    TRACK.forEach(([r, c], i) => {
      const owner = L.COLORS.find((k) => L.START[k] === i);
      place(el('div', 'cell' + (owner ? ' painted ' + owner : ''), L.SAFE.includes(i) ? '★' : ''), r, c);
    });
    L.COLORS.forEach((color) => HOMEPATH[color].forEach(([r, c]) => place(el('div', 'cell painted ' + color), r, c)));
    L.COLORS.forEach((color) => {
      tokenEls[color] = [0, 1, 2, 3].map((i) => {
        const t = el('button', 'token ' + color);
        t.hidden = true;
        t.setAttribute('aria-label', 'Move ' + color + ' token ' + (i + 1));
        t.onclick = () => Net.request({ type: 'move', token: i });
        board.append(t);
        return t;
      });
    });
  }

  function tokenList() {
    const g = room.game;
    const mine = Net.color;
    const can = g && !g.over && !rolling && g.turn === mine && g.dice !== null ? L.movable(g, mine, g.dice) : [];
    const list = [];
    L.COLORS.forEach((color) => {
      if (!(g ? g.order.includes(color) : player(color))) return;
      for (let i = 0; i < 4; i++) list.push({ color, i, progress: g ? g.tokens[color][i] : L.YARD, can: color === mine && can.includes(i) });
    });
    const targets = can.map((i) => {
      const p = g.tokens[mine][i];
      return position(mine, p === L.YARD ? 0 : p + g.dice, i);
    });
    return { list, targets };
  }

  function placeButtons() {
    if (!room) return;
    const { list } = tokenList();
    const groups = new Map();
    Object.values(tokenEls).flat().forEach((n) => (n.hidden = true));
    list.forEach((t) => {
      const key = position(t.color, t.progress, t.i).join();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    });
    groups.forEach((members, key) => members.forEach((t, k) => {
      const node = tokenEls[t.color][t.i];
      const shift = members.length > 1 ? (k - (members.length - 1) / 2) * Math.min(0.28, 0.7 / members.length) : 0;
      let x, y;
      if (boardView) ({ x, y } = boardView.screen(t.color, t.i));
      else {
        const [r, c] = key.split(',').map(Number);
        x = ((c + shift) / 15) * 100;
        y = ((r + shift) / 15) * 100;
      }
      node.hidden = false;
      node.style.left = x + '%';
      node.style.top = y + '%';
      node.classList.toggle('can', t.can);
      node.disabled = !t.can;
    }));
  }

  function renderBoard() {
    if (!room) return;
    boardView?.update(tokenList());
    placeButtons();
  }

  // Three.js is only downloaded once a room is opened.
  async function mount3d() {
    const run = ++viewRun;
    boardView?.dispose(); diceView?.dispose();
    boardView = diceView = null;
    $('board').classList.remove('is3d'); $('dice').classList.remove('is3d');
    if (S.graphics === 'off' || $('room').hidden) return renderBoard();
    try {
      view3d = view3d || await import('./view3d.js');
      if (run !== viewRun) return;
      $('board').classList.add('is3d');
      boardView = view3d.createBoard($('board'), {
        geometry: { track: TRACK, homepaths: HOMEPATH, yards: YARDS, safe: L.SAFE, starts: L.START },
        position, quality: S.graphics, onFrame: placeButtons,
        onStep: (sound) => { FX.play(sound); if (sound === 'capture') FX.vibrate([40, 40, 80]); },
      });
      boardView.configure(motion());
      diceView = view3d.createDice($('dice'), { quality: S.graphics });
      $('dice').classList.add('is3d');
      if (room?.game?.lastRoll) diceView.show(room.game.lastRoll.value);
    } catch (e) {
      console.warn('3D unavailable, using the flat board.', e);
      boardView?.dispose(); boardView = null;
      $('board').classList.remove('is3d');
    }
    renderBoard();
  }
  const motion = () => ({ reducedMotion: S.reducedMotion, speed: { full: 1, fast: 2, off: 0 }[S.animation] });

  // The result is already in room.game.lastRoll; this only shows it.
  async function animateRoll(value) {
    const ms = S.reducedMotion || S.animation === 'off' ? 0 : S.animation === 'fast' ? 600 : 1100;
    const seq = seenRoll;
    rolling = ms > 0;
    FX.play('roll'); FX.vibrate(30);
    render();
    if (diceView && ms) await diceView.roll(value, ms);
    else {
      diceView?.show(value);
      if (ms) await new Promise((r) => setTimeout(r, ms / 2));
    }
    if (seq !== seenRoll) return;
    rolling = false;
    FX.play('land');
    render();
  }

  // ---------- room screen ----------
  function renderPlayers() {
    const g = room.game;
    $('players').replaceChildren(...L.COLORS.map(player).filter(Boolean).map((p) => {
      const li = el('li', p.color + (g && !g.over && g.turn === p.color ? ' turn' : ''));
      const who = el('span', 'who');
      const state = el('small');
      const rank = g ? g.ranking.indexOf(p.color) : -1;
      state.append(el('span', 'dot' + (p.online ? '' : ' off')),
        rank >= 0 ? 'Finished #' + (rank + 1) : !p.online ? 'Disconnected' : p.bot ? 'Computer' : NAMES[p.color]);
      who.append(el('b', '', p.name + (p.color === Net.color ? ' (you)' : '')), state);
      li.append(el('span', 'avatar ' + p.color, p.avatar), who);
      return li;
    }));
  }

  function renderWaiting() {
    const list = room.players;
    $('count').textContent = list.length + ' / 4 players';
    $('seats').replaceChildren(...[0, 1, 2, 3].map((n) => {
      const p = L.COLORS.map(player).filter(Boolean)[n];
      const li = el('li', p ? p.color : '');
      const text = el('div');
      text.style.minWidth = 0;
      if (p) {
        const tag = p.color === Net.color && Net.isHost ? 'Host' : !p.online ? 'Disconnected' : p.ready ? '✅ Ready' : 'Not ready';
        text.append(el('b', '', p.name), el('small', '', NAMES[p.color] + ' · ' + tag));
      } else text.append(el('b', 'muted', 'Empty seat'), el('small', '', 'Share the code'));
      li.append(el('span', 'avatar', p ? p.avatar : '＋'), text);
      return li;
    }));
    const me = player(Net.color);
    $('ready').hidden = Net.isHost;
    $('ready').textContent = me?.ready ? '✅ Ready' : "I'm ready";
    $('addBot').hidden = $('start').hidden = !Net.isHost;
    $('addBot').disabled = list.length >= 4;
    $('start').disabled = list.length < 2;
    const unready = list.filter((p) => !p.ready && p.color !== Net.color).length;
    $('waitText').textContent = list.length < 2 ? 'Invite a friend, or add a computer player.'
      : !Net.isHost ? 'Waiting for the host to start.'
      : unready ? 'You can start now, or wait until everyone is ready.' : 'Everyone is ready!';
  }

  function render() {
    if (!room) return;
    const g = room.game;
    renderPlayers();
    $('waiting').hidden = !!g;
    $('dock').hidden = !g;
    if (!g) renderWaiting();
    renderBoard();
    if (!g) { wasMyTurn = false; return; }

    const myTurn = !g.over && g.turn === Net.color;
    const canRoll = myTurn && g.dice === null && !rolling;
    $('roll').disabled = $('diceHit').disabled = !canRoll;
    $('roll').hidden = g.over;
    $('again').hidden = !(g.over && Net.isHost);
    if (!diceView) $('diceFlat').textContent = g.lastRoll && !rolling ? ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'][g.lastRoll.value - 1] : '🎲';

    let status;
    if (rolling) status = 'Rolling…';
    else if (g.over) status = '🏆 ' + player(g.ranking[0]).name + ' wins!';
    else if (myTurn) status = g.dice === null ? 'Your turn. Roll the dice.' : 'Tap a glowing token.';
    else status = player(g.turn).name + "'s turn";
    $('status').textContent = status;
    $('last').textContent = rolling ? '' : room.note || (g.lastRoll ? 'Last roll: ' + g.lastRoll.value : 'Roll a 6 to leave home.');

    if (myTurn && !wasMyTurn && !rolling) { FX.play('turn'); FX.vibrate(60); }
    if (!rolling) wasMyTurn = myTurn;
    if (g.over && !rolling) finish();
  }

  function finish() {
    const key = Net.code + ':' + room.gameNo;
    if (celebrated === key) return;
    celebrated = key;
    FX.play('win'); FX.confetti(); FX.vibrate([80, 60, 80, 60, 200]);
    const list = read('ludo-history', []);
    if (!S.history || list.some((h) => h.key === key)) return;
    const winner = room.game.ranking[0];
    list.unshift({ key, at: Date.now(), winner: player(winner).name, won: winner === Net.color, players: room.players.length });
    write('ludo-history', list.slice(0, 50));
  }

  function renderHome() {
    $('name').value = profile.name;
    $('avatarBtn').textContent = profile.avatar;
    $('netState').textContent = navigator.onLine ? '🟢 You are online' : '🔴 You are offline';
    const list = read('ludo-history', []);
    const wins = list.filter((h) => h.won).length;
    $('stats').replaceChildren(...[['Played', list.length], ['Won', wins], ['Win rate', list.length ? Math.round((wins / list.length) * 100) + '%' : '–']].map(([k, v]) => {
      const box = el('div');
      box.append(el('dt', '', k), el('dd', '', v));
      return box;
    }));
    $('recent').replaceChildren(...(list.length ? list.slice(0, 5).map((h) => {
      const li = el('li');
      li.append(el('span', '', (h.won ? '🏆 You won' : h.winner + ' won') + ' · ' + h.players + ' players'),
        el('span', 'muted', new Date(h.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })));
      return li;
    }) : [el('li', 'muted', 'No finished games yet.')]));
  }

  function showHome(message) {
    viewRun++;
    boardView?.dispose(); diceView?.dispose();
    boardView = diceView = null;
    $('board').classList.remove('is3d'); $('dice').classList.remove('is3d');
    room = null; seenRoll = null; rolling = false; celebrated = null;
    $('room').hidden = true;
    $('home').hidden = false;
    $('banner').hidden = true;
    $('lobbyError').textContent = message || '';
    $('create').disabled = $('join').disabled = false;
    history.replaceState(null, '', location.pathname);
    renderHome();
  }

  // ---------- chat ----------
  function reactions(li, id, map) {
    const bar = el('div', 'reacts');
    Net.REACTIONS.forEach((emoji) => {
      const who = map[emoji] || [];
      const b = el('button', who.length ? '' : 'zero', emoji + (who.length ? ' ' + who.length : ''));
      b.type = 'button';
      b.setAttribute('aria-pressed', who.includes(Net.color));
      b.onclick = () => Net.request({ type: 'react', id, emoji });
      bar.append(b);
    });
    li.querySelector('.reacts')?.remove();
    li.append(bar);
  }

  function addMessage(entry, live) {
    const li = el('li', entry.color ? entry.color + (entry.color === Net.color ? ' mine' : '') : 'system');
    li.dataset.id = entry.id;
    if (entry.color) {
      const meta = el('div', 'meta');
      meta.append(el('b', '', entry.name), el('time', '', new Date(entry.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })));
      li.append(meta, el('div', '', entry.text));
      reactions(li, entry.id, entry.reactions);
      li.onclick = (e) => { if (e.target.tagName !== 'BUTTON') li.classList.toggle('open'); };
    } else li.textContent = entry.text;
    const list = $('messages');
    const stick = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    list.append(li);
    while (list.children.length > 100) list.firstChild.remove();
    if (stick || entry.color === Net.color) list.scrollTop = list.scrollHeight;
    if (live && entry.color && entry.color !== Net.color) {
      FX.play('chat');
      if ($('chat').classList.contains('compact') || document.hidden) {
        $('unread').textContent = ++unread;
        $('unread').hidden = false;
      }
    }
  }
  const clearUnread = () => { unread = 0; $('unread').hidden = true; };

  // ---------- settings ----------
  function applySettings() {
    const root = document.documentElement;
    root.dataset.theme = S.theme;
    root.dataset.calm = S.reducedMotion;
    root.dataset.gfx = S.graphics === 'off' ? 'medium' : S.graphics;
    document.querySelector('meta[name="theme-color"]').content = S.theme === 'light' ? '#e9edfb' : '#0b1026';
    document.querySelectorAll('[data-toggle="mute"]').forEach((b) => (b.textContent = S.mute ? '🔇' : '🔊'));
    document.querySelectorAll('[data-toggle="theme"]').forEach((b) => (b.textContent = S.theme === 'dark' ? '🌙' : '☀️'));
    document.querySelectorAll('[data-set]').forEach((n) => {
      if (n.type === 'checkbox') n.checked = S[n.dataset.set];
      else n.value = S[n.dataset.set];
    });
    boardView?.configure(motion());
  }
  function change(key, value) {
    FX.set(key, value);
    applySettings();
    if (key === 'graphics') mount3d();
    if (key === 'music' || key === 'mute') FX.music();
  }
  function saveProfile(patch) {
    profile = { ...profile, ...patch };
    write('ludo-profile', profile);
    $('name').value = $('username').value = profile.name;
    $('avatarBtn').textContent = profile.avatar;
    $('avatars').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', b.textContent === profile.avatar));
  }

  // ---------- wiring ----------
  Net.on('entered', (code) => {
    $('lobbyError').textContent = '';
    history.replaceState(null, '', '?room=' + code);
    $('roomCode').textContent = code;
    const fresh = $('room').hidden;
    $('home').hidden = true;
    $('room').hidden = false;
    seenRoll = null; rolling = false;
    if (fresh) mount3d();
  });
  Net.on('state', (next) => {
    room = next;
    const rolled = seenRoll !== null && room.rollSeq !== seenRoll;
    seenRoll = room.rollSeq;
    if (rolled && room.game?.lastRoll) return animateRoll(room.game.lastRoll.value);
    if (!room.game) rolling = false;
    else if (!rolling && room.game.lastRoll) diceView?.show(room.game.lastRoll.value);
    render();
  });
  Net.on('chat', (entry) => addMessage(entry, true));
  Net.on('chatReset', (list) => { $('messages').replaceChildren(); clearUnread(); list.forEach((m) => addMessage(m)); });
  Net.on('reaction', (id, map) => {
    const li = $('messages').querySelector(`[data-id="${Number(id)}"]`);
    if (li) reactions(li, id, map);
  });
  Net.on('status', (text) => { $('banner').textContent = text || ''; $('banner').hidden = !text; });
  Net.on('fail', showHome);
  Net.on('ended', showHome);

  function begin(action) {
    const name = $('name').value.replace(/\s+/g, ' ').trim().slice(0, 16);
    if (!name) { $('lobbyError').textContent = 'Please enter your name.'; $('name').focus(); return; }
    if (!window.Peer) { $('lobbyError').textContent = 'Could not load the connection library. Refresh and try again.'; return; }
    saveProfile({ name });
    $('lobbyError').textContent = 'Connecting…';
    $('create').disabled = $('join').disabled = true;
    FX.music();
    action({ name, avatar: profile.avatar });
  }
  $('create').onclick = () => begin((p) => Net.host(p));
  $('join').onclick = () => {
    const code = $('code').value.trim().toUpperCase();
    if (code.length !== 6) { $('lobbyError').textContent = 'Room codes have 6 characters.'; return; }
    begin((p) => Net.join(code, p));
  };
  $('code').onkeydown = (e) => { if (e.key === 'Enter') $('join').click(); };
  $('name').onchange = () => saveProfile({ name: $('name').value.trim() });
  $('username').onchange = () => saveProfile({ name: $('username').value.trim() });

  async function share(url, button, copyOnly) {
    try {
      if (!copyOnly && navigator.share) await navigator.share({ title: 'Ludo & Chat', text: 'Play Ludo with me!', url });
      else {
        await navigator.clipboard.writeText(url);
        const old = button.textContent;
        button.textContent = button.classList.contains('icon') ? '✓' : 'Link copied ✓';
        setTimeout(() => (button.textContent = old), 1800);
      }
    } catch (e) {
      if (e.name !== 'AbortError') prompt('Copy this link', url);
    }
  }
  $('shareSite').onclick = (e) => share(location.origin + location.pathname, e.currentTarget);
  $('share').onclick = (e) => share(location.href, e.currentTarget);
  $('copy').onclick = $('invite').onclick = (e) => share(location.href, e.currentTarget, true);

  function leave() {
    if (!confirm(Net.isHost ? 'Leave? This closes the room for everyone.' : 'Leave this room?')) return;
    $('settings').close();
    Net.leave();
    showHome();
  }
  $('leave').onclick = $('leave2').onclick = leave;

  $('ready').onclick = () => Net.request({ type: 'ready', value: !player(Net.color)?.ready });
  $('addBot').onclick = () => Net.addBot();
  $('start').onclick = () => Net.start();
  $('again').onclick = () => Net.again();
  $('roll').onclick = $('diceHit').onclick = () => {
    $('roll').disabled = $('diceHit').disabled = true;
    Net.request({ type: 'roll' });
  };

  Net.REACTIONS.concat('😎', '😭', '👏', '😡').forEach((emoji) => {
    const b = el('button', '', emoji);
    b.type = 'button';
    b.onclick = () => Net.request({ type: 'chat', text: emoji });
    $('emojis').append(b);
  });
  $('chatForm').onsubmit = (e) => {
    e.preventDefault();
    const text = $('chatInput').value.trim();
    if (text) Net.request({ type: 'chat', text });
    $('chatInput').value = '';
  };
  $('chatInput').onfocus = () => { document.body.classList.add('typing'); clearUnread(); setTimeout(() => $('chatForm').scrollIntoView({ block: 'nearest' }), 300); };
  $('chatInput').onblur = () => document.body.classList.remove('typing');
  $('compact').onclick = () => {
    const on = $('chat').classList.toggle('compact');
    $('compact').textContent = on ? '▴' : '▾';
    clearUnread();
    $('messages').scrollTop = $('messages').scrollHeight;
  };

  Net.AVATARS.forEach((a) => {
    const b = el('button', '', a);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.onclick = () => saveProfile({ avatar: a });
    $('avatars').append(b);
  });
  document.querySelectorAll('[data-open="settings"]').forEach((b) => (b.onclick = () => {
    saveProfile({ name: $('name').value.trim() });
    $('leave2').hidden = $('room').hidden;
    $('settings').showModal();
  }));
  document.querySelectorAll('[data-toggle]').forEach((b) => (b.onclick = () => {
    if (b.dataset.toggle === 'mute') change('mute', !S.mute);
    else change('theme', S.theme === 'dark' ? 'light' : 'dark');
  }));
  document.querySelectorAll('[data-set]').forEach((n) => (n.onchange = () =>
    change(n.dataset.set, n.type === 'checkbox' ? n.checked : n.type === 'range' ? Number(n.value) : n.value)));
  $('wipe').onclick = () => {
    if (!confirm('Clear your game history and name from this device?')) return;
    try { ['ludo-history', 'ludo-profile', 'ludo-name'].forEach((k) => localStorage.removeItem(k)); } catch {}
    profile = { name: '', avatar: Net.AVATARS[0] };
    saveProfile({});
    renderHome();
  };

  document.addEventListener('click', (e) => { if (e.target.closest('button:not(.token):not(#roll):not(#diceHit)')) FX.play('tap'); });
  addEventListener('online', renderHome);
  addEventListener('offline', renderHome);
  addEventListener('beforeunload', (e) => { if (Net.isHost && Net.hasGuests) e.preventDefault(); });

  buildBoard();
  applySettings();
  saveProfile({});
  renderHome();
  const invited = (new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 6);
  $('code').value = invited;
  if (invited && profile.name && window.Peer) Net.resume(invited, { name: profile.name, avatar: profile.avatar });
})();
