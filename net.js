// Rooms and synchronisation. No DOM. The room creator's browser is the referee:
// guests send requests, the host validates them with game.js and broadcasts state.
(function () {
  const L = window.Ludo;
  const PREFIX = 'ludo-chat-v1-';
  const BOT_DELAY = 1900; // long enough for the dice and token animations
  const OFFLINE_GRACE = 8000; // time to reconnect before the computer takes over
  const BEAT = 4000;
  const SILENCE = 15000;
  const AVATARS = ['🦁', '🐯', '🐼', '🦊', '🐸', '🐵', '🦄', '🐙', '🐧', '🐲', '🤠', '😎'];
  const REACTIONS = ['👍', '❤️', '😂', '🔥'];
  const COLORS = ['red', 'yellow', 'green', 'blue']; // seating order: two players sit opposite

  const clean = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const avatarOf = (a) => (AVATARS.includes(a) ? a : AVATARS[0]);
  const store = {
    get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch {} },
    drop(k) { try { sessionStorage.removeItem(k); } catch {} },
  };
  function makeId() {
    let v = store.get('ludo-id');
    if (typeof v !== 'string') {
      v = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now();
      store.set('ludo-id', v);
    }
    return v;
  }

  const me = { id: makeId(), name: '', avatar: AVATARS[0], color: null };
  const handlers = {};
  const emit = (name, ...args) => handlers[name] && handlers[name](...args);

  let peer = null, hostConn = null, isHost = false, roomId = '', room = null;
  let session = 0; // bumps on leave so late events from old connections are ignored
  let chatLog = [], nextMsg = 1;
  let conns = new Map(); // host: connection -> {id, seen}
  let ids = {}; // host: color -> secret player id, never sent to guests
  const offlineSince = {};
  let botTimer = null, beatTimer = null, retryTimer = null, joinTimer = null;
  let lastHeard = 0, retries = 0;

  const player = (color) => room && room.players.find((p) => p.color === color);
  const colorOfId = (id) => Object.keys(ids).find((c) => ids[c] === id);

  function reset() {
    session++;
    [botTimer, retryTimer, joinTimer].forEach(clearTimeout);
    clearInterval(beatTimer);
    if (peer) peer.destroy();
    peer = null; hostConn = null; room = null; roomId = ''; isHost = false;
    chatLog = []; conns = new Map(); ids = {}; me.color = null; retries = 0;
    Object.keys(offlineSince).forEach((k) => delete offlineSince[k]);
    lastBeat = 0;
  }
  function forget() { store.drop('ludo-host'); store.drop('ludo-guest'); }

  // ---------- host ----------
  const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[n % 31]).join('');

  function host(profile, snapshot) {
    reset();
    Object.assign(me, profile);
    isHost = true;
    const run = session;
    const code = snapshot ? snapshot.code : newCode();
    const open = () => {
      const p = new Peer(PREFIX + code);
      peer = p;
      p.on('open', () => {
        if (run !== session) return;
        if (roomId) return; // signalling reconnected
        roomId = code;
        if (snapshot) restore(snapshot);
        else {
          room = { players: [], game: null, note: '', rollSeq: 0, gameNo: 0 };
          me.color = seat(me.id, me.name, me.avatar).color;
        }
        beatTimer = setInterval(heartbeat, BEAT);
        emit('entered', code, me.color);
        emit('chatReset', chatLog);
        emit('status', null);
        broadcast();
      });
      p.on('connection', (conn) => {
        conn.on('data', (msg) => run === session && onGuest(conn, msg));
        conn.on('close', () => run === session && dropGuest(conn));
      });
      p.on('error', (e) => {
        if (run !== session) return;
        if (roomId) return emit('status', 'Connection problem: ' + e.type);
        // After a refresh the old room id can stay reserved for a few seconds.
        if (snapshot && e.type === 'unavailable-id' && retries++ < 10) { p.destroy(); retryTimer = setTimeout(open, 1500); return; }
        forget(); reset();
        emit('fail', 'Could not create the room (' + e.type + '). Please try again.');
      });
      p.on('disconnected', () => { if (run === session && !p.destroyed) p.reconnect(); });
    };
    open();
  }

  function restore(s) {
    room = s.room; ids = s.ids; chatLog = s.chatLog;
    nextMsg = chatLog.reduce((n, m) => Math.max(n, m.id + 1), 1);
    me.color = colorOfId(me.id);
    room.players.forEach((p) => {
      if (p.bot || p.color === me.color) return;
      p.online = false;
      offlineSince[p.color] = Date.now();
    });
  }

  function save() {
    if (isHost && room) store.set('ludo-host', { code: roomId, room, ids, chatLog });
  }

  function seat(id, name, avatar) {
    let color = colorOfId(id);
    if (color) {
      const p = player(color);
      p.online = true; p.bot = false; p.name = name; p.avatar = avatar;
      delete offlineSince[color];
      return p;
    }
    if (room.game) return null;
    color = COLORS.find((c) => !player(c));
    if (!color) return null;
    ids[color] = id;
    const p = { color, name, avatar, bot: false, online: true, ready: false };
    room.players.push(p);
    return p;
  }

  function onGuest(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    const known = conns.get(conn);
    if (known) known.seen = Date.now();
    if (msg.type === 'hello') {
      const id = clean(msg.id, 60);
      const name = clean(msg.name, 16) || 'Guest';
      if (!id || id === me.id) return;
      const back = !!colorOfId(id);
      const p = seat(id, name, avatarOf(msg.avatar));
      if (!p) {
        conn.send({ type: 'refused', reason: room.game ? 'That game has already started.' : 'That room is full.' });
        return;
      }
      // Only one connection may control a seat: the newest one wins.
      conns.forEach((info, old) => {
        if (old !== conn && info.id === id) {
          conns.delete(old);
          if (old.open) old.send({ type: 'replaced' });
          setTimeout(() => old.close(), 200);
        }
      });
      conns.set(conn, { id, seen: Date.now() });
      conn.send({ type: 'welcome', color: p.color, chat: chatLog });
      say(null, p.name + (back ? ' reconnected' : ' joined'));
      broadcast();
      return;
    }
    if (!known) return;
    if (msg.type === 'bye') return dropGuest(conn);
    const color = colorOfId(known.id);
    if (color) act(color, msg);
  }

  function dropGuest(conn) {
    const info = conns.get(conn);
    if (!info) return;
    conns.delete(conn);
    const color = colorOfId(info.id);
    if (!color) return;
    const p = player(color);
    say(null, p.name + ' left');
    if (room.game) { p.online = false; offlineSince[color] = Date.now(); }
    else { room.players.splice(room.players.indexOf(p), 1); delete ids[color]; }
    broadcast();
  }

  let lastBeat = 0;
  function heartbeat() {
    // If this tab was asleep, ping first instead of blaming the guests for the silence.
    const slept = lastBeat && Date.now() - lastBeat > BEAT * 2;
    lastBeat = Date.now();
    conns.forEach((info, conn) => {
      if (slept) info.seen = Date.now();
      if (Date.now() - info.seen > SILENCE) { dropGuest(conn); conn.close(); }
      else if (conn.open) conn.send({ type: 'ping' });
    });
    // Seats restored after a host refresh are freed if nobody comes back to the waiting room.
    if (!room || room.game) return;
    const gone = room.players.filter((p) => !p.online && !p.bot && Date.now() - offlineSince[p.color] > SILENCE * 2);
    gone.forEach((p) => { room.players.splice(room.players.indexOf(p), 1); delete ids[p.color]; });
    if (gone.length) broadcast();
  }

  function act(color, msg) {
    if (msg.type === 'chat') {
      const text = clean(msg.text, 300);
      if (text) say(color, text);
      return;
    }
    if (msg.type === 'react') return react(color, msg.id, msg.emoji);
    const g = room.game;
    if (msg.type === 'ready') {
      if (g) return;
      player(color).ready = !!msg.value;
      return broadcast();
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
    room.rollSeq++;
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
    const g = room && room.game;
    if (!g || g.over) return;
    const p = player(g.turn);
    if (!p.bot && p.online) return;
    const wait = p.bot ? BOT_DELAY : Math.max(BOT_DELAY, OFFLINE_GRACE - (Date.now() - (offlineSince[p.color] || 0)));
    botTimer = setTimeout(() => (g.dice === null ? doRoll() : doMove(L.pickMove(g))), wait);
  }

  function sendAll(msg) { conns.forEach((_, c) => c.open && c.send(msg)); }

  function say(color, text) {
    const entry = { id: nextMsg++, t: Date.now(), color, name: color ? player(color).name : '', text, reactions: {} };
    chatLog.push(entry);
    if (chatLog.length > 100) chatLog.shift();
    save();
    emit('chat', entry);
    sendAll({ type: 'chat', entry });
  }

  function react(color, id, emoji) {
    const entry = chatLog.find((m) => m.id === id);
    if (!entry || !REACTIONS.includes(emoji)) return;
    const list = entry.reactions[emoji] || [];
    entry.reactions[emoji] = list.includes(color) ? list.filter((c) => c !== color) : list.concat(color);
    save();
    emit('reaction', entry.id, entry.reactions);
    sendAll({ type: 'reaction', id: entry.id, reactions: entry.reactions });
  }

  function broadcast() {
    save();
    sendAll({ type: 'state', room });
    emit('state', room);
    scheduleBot();
  }

  // ---------- guest ----------
  function join(code, profile) {
    reset();
    Object.assign(me, profile);
    joinTimer = setTimeout(() => { forget(); reset(); emit('fail', 'Could not connect. Check the code, or try another network.'); }, 15000);
    connect(code, session);
    beatTimer = setInterval(() => {
      if (roomId && hostConn && Date.now() - lastHeard > SILENCE) lost(code, session);
    }, BEAT);
  }

  function connect(code, run) {
    if (peer) peer.destroy();
    const p = new Peer();
    peer = p;
    const current = () => run === session && peer === p;
    p.on('open', () => {
      if (!current()) return;
      const conn = p.connect(PREFIX + code, { reliable: true });
      conn.on('open', () => current() && conn.send({ type: 'hello', id: me.id, name: me.name, avatar: me.avatar }));
      conn.on('data', (msg) => current() && onHost(code, conn, msg));
      conn.on('close', () => current() && lost(code, run));
    });
    p.on('error', (e) => {
      if (!current()) return;
      if (roomId) return lost(code, run);
      forget(); reset();
      emit('fail', e.type === 'peer-unavailable' ? 'No room with that code. The host must keep their page open.' : 'Connection problem: ' + e.type);
    });
  }

  function lost(code, run) {
    if (run !== session || !roomId) return;
    hostConn = null;
    clearTimeout(retryTimer);
    if (retries++ >= 20) return emit('status', 'Lost connection to the host. Refresh the page to try again.');
    emit('status', 'Connection lost. Reconnecting…');
    retryTimer = setTimeout(() => {
      if (run !== session) return;
      connect(code, run);
      retryTimer = setTimeout(() => lost(code, run), 6000);
    }, Math.min(1000 * retries, 4000));
  }

  function onHost(code, conn, msg) {
    lastHeard = Date.now();
    if (msg.type === 'ping') conn.send({ type: 'pong' });
    else if (msg.type === 'refused') { forget(); reset(); emit('fail', msg.reason); }
    else if (msg.type === 'replaced') { forget(); reset(); emit('ended', 'This seat was opened in another tab.'); }
    else if (msg.type === 'closed') { forget(); reset(); emit('ended', 'The host closed the room.'); }
    else if (msg.type === 'welcome') {
      clearTimeout(joinTimer); clearTimeout(retryTimer);
      hostConn = conn; retries = 0; roomId = code;
      me.color = msg.color;
      store.set('ludo-guest', code);
      emit('entered', code, me.color);
      emit('chatReset', msg.chat);
      emit('status', null);
    } else if (msg.type === 'chat') emit('chat', msg.entry);
    else if (msg.type === 'reaction') emit('reaction', msg.id, msg.reactions);
    else if (msg.type === 'state') { room = msg.room; emit('state', room); }
  }

  // ---------- actions ----------
  function request(msg) {
    if (isHost) { if (room) act(me.color, msg); }
    else if (hostConn && hostConn.open) hostConn.send(msg);
  }
  function addBot() {
    if (!isHost || !room || room.game) return;
    const color = COLORS.find((c) => !player(c));
    if (!color) return;
    const name = 'Bot ' + color[0].toUpperCase() + color.slice(1);
    const p = seat('bot-' + color + '-' + Math.random(), name, '🤠');
    p.bot = true; p.ready = true;
    broadcast();
  }
  function start() {
    if (!isHost || !room || room.game || room.players.length < 2) return;
    room.gameNo++;
    room.game = L.createGame(room.players.map((p) => p.color));
    say(null, 'Game started. Roll a 6 to bring a token out.');
    broadcast();
  }
  function again() {
    if (!isHost || !room || !room.game || !room.game.over) return;
    room.players.filter((p) => !p.online).forEach((p) => { room.players.splice(room.players.indexOf(p), 1); delete ids[p.color]; });
    room.players.forEach((p) => (p.ready = p.bot));
    room.game = null;
    room.note = '';
    broadcast();
  }
  function leave() {
    if (isHost) sendAll({ type: 'closed' });
    else if (hostConn && hostConn.open) hostConn.send({ type: 'bye' });
    forget();
    const old = peer;
    peer = null; // let the goodbye flush before closing
    reset();
    if (old) setTimeout(() => old.destroy(), 300);
  }

  // Rejoin automatically after a refresh of the same tab.
  function resume(code, profile) {
    const saved = store.get('ludo-host');
    if (saved && saved.code === code) { host(profile, saved); return true; }
    if (store.get('ludo-guest') === code) { join(code, profile); return true; }
    return false;
  }

  window.Net = {
    AVATARS, REACTIONS, on: (name, fn) => (handlers[name] = fn),
    host, join, resume, leave, request, addBot, start, again,
    get isHost() { return isHost; }, get color() { return me.color; }, get code() { return roomId; },
    get hasGuests() { return conns.size > 0; },
  };
})();
