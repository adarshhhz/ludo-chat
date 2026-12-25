// Room, networking and UI. The room creator's browser is the referee:
// guests send requests, the host checks them and sends everyone the new state.
(function () {
  const $ = (id) => document.getElementById(id);
  const L = window.Ludo;
  const PREFIX = 'ludo-chat-v1-';
  const DICE = ['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
  const BOT_DELAY = 900;

  // Board geometry as [row, col] on a 15x15 grid.
  const TRACK = [[6,1],[6,2],[6,3],[6,4],[6,5],[5,6],[4,6],[3,6],[2,6],[1,6],[0,6],[0,7],[0,8],[1,8],[2,8],[3,8],[4,8],[5,8],[6,9],[6,10],[6,11],[6,12],[6,13],[6,14],[7,14],[8,14],[8,13],[8,12],[8,11],[8,10],[8,9],[9,8],[10,8],[11,8],[12,8],[13,8],[14,8],[14,7],[14,6],[13,6],[12,6],[11,6],[10,6],[9,6],[8,5],[8,4],[8,3],[8,2],[8,1],[8,0],[7,0],[6,0]];
  const HOMEPATH = {
    red: [[7,1],[7,2],[7,3],[7,4],[7,5]], green: [[1,7],[2,7],[3,7],[4,7],[5,7]],
    yellow: [[7,13],[7,12],[7,11],[7,10],[7,9]], blue: [[13,7],[12,7],[11,7],[10,7],[9,7]],
  };
  const YARDS = { red: [0,0], green: [0,9], yellow: [9,9], blue: [9,0] };
  const FINISH = { red: [7,6.3], green: [6.3,7], yellow: [7,7.7], blue: [7.7,7] };

  let me = { id: getId(), name: '', color: null };
  let peer, isHost = false, roomId = '', hostConn = null;
  let room = null; // { players:[{color,name,bot,online}], game, note }
  let chatLog = [];
  const conns = new Map(); // host only: connection -> player id
  const ids = {}; // host only: color -> secret player id, never sent to guests
  let botTimer = null;

  function getId() {
    try {
      let v = sessionStorage.getItem('ludo-id');
      if (!v) { v = crypto.randomUUID(); sessionStorage.setItem('ludo-id', v); }
      return v;
    } catch { return String(Math.random()).slice(2) + Date.now(); }
  }
  const remember = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const recall = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
  const clean = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const player = (color) => room.players.find((p) => p.color === color);

  // ---------- host ----------
  function hostRoom() {
    isHost = true;
    const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[n % 31]).join('');
    peer = new Peer(PREFIX + code);
    peer.on('open', () => {
      roomId = code;
      room = { players: [], game: null, note: '' };
      me.color = seat(me.id, me.name).color;
      enterRoom();
      broadcast();
    });
    peer.on('connection', (conn) => {
      conn.on('data', (msg) => onGuest(conn, msg));
      conn.on('close', () => dropGuest(conn));
    });
    peer.on('error', (e) => (roomId ? banner('Connection problem: ' + e.type) : fail('Could not create a room (' + e.type + '). Please try again.')));
    peer.on('disconnected', () => { if (!peer.destroyed) peer.reconnect(); });
  }

  function seat(id, name) {
    let color = Object.keys(ids).find((c) => ids[c] === id);
    if (color) { const p = player(color); p.online = true; p.bot = false; return p; }
    if (room.game) return null;
    // Two players sit opposite each other.
    color = ['red', 'yellow', 'green', 'blue'].find((c) => !player(c));
    if (!color) return null;
    ids[color] = id;
    const p = { color, name, bot: false, online: true };
    room.players.push(p);
    return p;
  }

  function onGuest(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'hello') {
      const id = clean(msg.id, 60);
      const name = clean(msg.name, 16) || 'Guest';
      if (!id || id === me.id) return;
      const p = seat(id, name);
      if (!p) {
        conn.send({ type: 'refused', reason: room.game ? 'That game has already started.' : 'That room is full.' });
        return;
      }
      conns.set(conn, id);
      conn.send({ type: 'welcome', color: p.color, chat: chatLog });
      say(null, p.name + ' joined');
      broadcast();
      return;
    }
    const color = Object.keys(ids).find((c) => ids[c] === conns.get(conn));
    if (color) act(color, msg);
  }

  function dropGuest(conn) {
    const id = conns.get(conn);
    conns.delete(conn);
    if (!id || [...conns.values()].includes(id)) return;
    const color = Object.keys(ids).find((c) => ids[c] === id);
    if (!color) return;
    const p = player(color);
    say(null, p.name + ' left');
    if (room.game) p.online = false; // computer plays until they return
    else { room.players.splice(room.players.indexOf(p), 1); delete ids[color]; }
    broadcast();
  }

  function act(color, msg) {
    const g = room.game;
    if (msg.type === 'chat') {
      const text = clean(msg.text, 300);
      if (text) say(color, text);
      return;
    }
    if (!g || g.over || g.turn !== color) return;
    if (msg.type === 'roll') doRoll();
    else if (msg.type === 'move') doMove(msg.token);
  }

  function doRoll() {
    const color = room.game.turn;
    // Rejection sampling keeps every face equally likely.
    const buf = new Uint8Array(1);
    do crypto.getRandomValues(buf); while (buf[0] >= 252);
    const result = L.roll(room.game, (buf[0] % 6) + 1);
    if (!result) return;
    const who = player(color).name;
    room.note = result.event === 'threesixes' ? who + ' rolled three sixes. Turn lost!'
      : result.event === 'nomove' ? who + ' rolled ' + result.value + '. No move.'
      : who + ' rolled ' + result.value + '.';
    broadcast();
  }

  function doMove(token) {
    const color = room.game.turn;
    const result = L.move(room.game, token);
    if (!result) return;
    const who = player(color).name;
    if (result.captured.length) say(null, who + ' captured ' + player(result.captured[0]).name + "'s token! 💥");
    if (result.finished) say(null, who + ' got all tokens home! 🏆');
    room.note = '';
    broadcast();
  }

  function scheduleBot() {
    clearTimeout(botTimer);
    const g = room.game;
    if (!g || g.over) return;
    const p = player(g.turn);
    if (!p.bot && p.online) return;
    botTimer = setTimeout(() => (g.dice === null ? doRoll() : doMove(L.pickMove(g))), BOT_DELAY);
  }

  function sendAll(msg) { conns.forEach((_, c) => c.open && c.send(msg)); }

  function say(color, text) {
    const entry = { color, name: color ? player(color).name : '', text };
    chatLog.push(entry);
    if (chatLog.length > 100) chatLog.shift();
    addMessage(entry);
    sendAll({ type: 'chat', entry });
  }

  function broadcast() {
    sendAll({ type: 'state', room });
    render();
    scheduleBot();
  }

  // ---------- guest ----------
  function joinRoom(code) {
    isHost = false;
    peer = new Peer();
    const timer = setTimeout(() => fail('Could not connect. Check the code, or try another network.'), 15000);
    peer.on('open', () => {
      hostConn = peer.connect(PREFIX + code, { reliable: true });
      hostConn.on('open', () => hostConn.send({ type: 'hello', id: me.id, name: me.name }));
      hostConn.on('data', (msg) => {
        if (msg.type === 'refused') { clearTimeout(timer); fail(msg.reason); }
        else if (msg.type === 'welcome') {
          clearTimeout(timer);
          roomId = code;
          me.color = msg.color;
          $('messages').textContent = '';
          msg.chat.forEach(addMessage);
          enterRoom();
        } else if (msg.type === 'chat') addMessage(msg.entry);
        else if (msg.type === 'state') { room = msg.room; render(); }
      });
      hostConn.on('close', () => banner('Lost connection to the host. Refresh the page to rejoin.'));
    });
    peer.on('error', (e) => {
      clearTimeout(timer);
      fail(e.type === 'peer-unavailable' ? 'No room with that code. The host must keep their page open.' : 'Connection problem: ' + e.type);
    });
  }

  function request(msg) {
    if (isHost) act(me.color, msg);
    else if (hostConn && hostConn.open) hostConn.send(msg);
  }

  // ---------- UI ----------
  function fail(text) {
    if (peer) peer.destroy();
    peer = null; roomId = '';
    $('lobbyError').textContent = text;
    $('create').disabled = $('join').disabled = false;
  }
  function banner(text) { $('banner').textContent = text; $('banner').hidden = false; }

  function enterRoom() {
    $('lobby').hidden = true;
    $('room').hidden = false;
    $('roomCode').textContent = roomId;
    history.replaceState(null, '', '?room=' + roomId);
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function addMessage(entry) {
    const li = el('li', entry.color ? entry.color : 'system');
    if (entry.color) li.append(el('b', '', entry.name));
    li.append(entry.text);
    const list = $('messages');
    list.append(li);
    list.scrollTop = list.scrollHeight;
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
      const cell = el('div', 'cell' + (owner ? ' painted ' + owner : ''), L.SAFE.includes(i) ? '★' : '');
      place(cell, r, c);
    });
    L.COLORS.forEach((color) => HOMEPATH[color].forEach(([r, c]) => place(el('div', 'cell painted ' + color), r, c)));
    L.COLORS.forEach((color) => {
      tokenEls[color] = [0, 1, 2, 3].map((i) => {
        const t = el('button', 'token ' + color);
        t.setAttribute('aria-label', color + ' token ' + (i + 1));
        t.onclick = () => request({ type: 'move', token: i });
        board.append(t);
        return t;
      });
    });
  }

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

  function renderTokens() {
    const g = room.game;
    const groups = new Map();
    L.COLORS.forEach((color) => {
      const inPlay = g ? g.order.includes(color) : !!player(color);
      tokenEls[color].forEach((node, i) => {
        node.hidden = !inPlay;
        if (!inPlay) return;
        const pos = position(color, g ? g.tokens[color][i] : L.YARD, i);
        const key = pos.join(',');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ node, pos, color, i });
      });
    });
    const can = g && !g.over && g.turn === me.color && g.dice !== null ? L.movable(g, me.color, g.dice) : [];
    groups.forEach((list) => list.forEach((t, k) => {
      // Fan out tokens that share a square.
      const shift = list.length > 1 ? (k - (list.length - 1) / 2) * Math.min(0.28, 0.7 / list.length) : 0;
      t.node.style.left = ((t.pos[1] + shift) / 15) * 100 + '%';
      t.node.style.top = ((t.pos[0] + shift) / 15) * 100 + '%';
      t.node.classList.toggle('can', t.color === me.color && can.includes(t.i));
    }));
  }

  function render() {
    if (!room) return;
    const g = room.game;
    $('players').textContent = '';
    L.COLORS.map(player).filter(Boolean).forEach((p) => {
      const li = el('li', p.color + (g && !g.over && g.turn === p.color ? ' turn' : ''));
      const rank = g ? g.ranking.indexOf(p.color) : -1;
      li.textContent = p.name + (p.color === me.color ? ' (you)' : '') + (p.bot ? ' 🤖' : '') + (!p.online ? ' (away)' : '') + (rank >= 0 ? ' #' + (rank + 1) : '');
      $('players').append(li);
    });

    renderTokens();

    const myTurn = g && !g.over && g.turn === me.color;
    const dice = $('dice');
    dice.disabled = !(myTurn && g.dice === null);
    dice.textContent = g && g.lastRoll ? DICE[g.lastRoll.value - 1] : '🎲';
    dice.className = g ? g.turn : '';

    let status;
    if (!g) status = room.players.length < 2 ? 'Share the room code, or add a computer player.' : isHost ? 'Ready when you are.' : 'Waiting for the host to start.';
    else if (g.over) status = '🏆 ' + player(g.ranking[0]).name + ' wins!';
    else if (myTurn) status = g.dice === null ? 'Your turn. Roll the dice.' : 'Tap a glowing token.';
    else status = player(g.turn).name + "'s turn.";
    $('status').textContent = (room.note && !(g && g.over) ? room.note + ' ' : '') + status;

    $('hostControls').hidden = !isHost;
    $('addBot').hidden = !!g || room.players.length >= 4;
    $('start').hidden = !!g;
    $('start').disabled = room.players.length < 2;
    $('again').hidden = !(g && g.over);
  }

  $('addBot').onclick = () => {
    const p = seat('bot-' + crypto.randomUUID(), '');
    if (!p) return;
    p.bot = true;
    p.name = 'Bot ' + p.color[0].toUpperCase() + p.color.slice(1);
    broadcast();
  };
  $('start').onclick = () => {
    if (room.game || room.players.length < 2) return;
    room.game = L.createGame(room.players.map((p) => p.color));
    say(null, 'Game started. Roll a 6 to bring a token out.');
    broadcast();
  };
  $('again').onclick = () => {
    room.players.filter((p) => !p.online).forEach((p) => { room.players.splice(room.players.indexOf(p), 1); delete ids[p.color]; });
    room.game = null;
    room.note = '';
    broadcast();
  };
  $('dice').onclick = () => { $('dice').disabled = true; request({ type: 'roll' }); };
  $('chatForm').onsubmit = (e) => {
    e.preventDefault();
    const text = clean($('chatInput').value, 300);
    if (text) request({ type: 'chat', text });
    $('chatInput').value = '';
  };
  $('emojis').onclick = (e) => { if (e.target.tagName === 'BUTTON') request({ type: 'chat', text: e.target.textContent }); };
  $('invite').onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); $('invite').textContent = 'Link copied ✓'; }
    catch { prompt('Copy this link', location.href); }
    setTimeout(() => ($('invite').textContent = 'Copy invite link'), 2000);
  };

  function begin(action) {
    me.name = clean($('name').value, 16);
    if (!me.name) { $('lobbyError').textContent = 'Please enter your name.'; $('name').focus(); return; }
    if (!window.Peer) { $('lobbyError').textContent = 'Could not load the connection library. Refresh and try again.'; return; }
    remember('ludo-name', me.name);
    $('lobbyError').textContent = 'Connecting…';
    $('create').disabled = $('join').disabled = true;
    action();
  }
  $('create').onclick = () => begin(hostRoom);
  $('join').onclick = () => {
    const code = $('code').value.trim().toUpperCase();
    if (code.length !== 6) { $('lobbyError').textContent = 'Room codes have 6 characters.'; return; }
    begin(() => joinRoom(code));
  };
  window.addEventListener('beforeunload', (e) => { if (isHost && roomId && conns.size) e.preventDefault(); });

  buildBoard();
  $('name').value = recall('ludo-name');
  $('code').value = (new URLSearchParams(location.search).get('room') || '').slice(0, 6);
})();
