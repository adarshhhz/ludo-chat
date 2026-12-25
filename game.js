// Ludo rules. No DOM and no network, so it runs in the browser and in tests.
(function (root) {
  const COLORS = ['red', 'green', 'yellow', 'blue']; // clockwise order
  const START = { red: 0, green: 13, yellow: 26, blue: 39 };
  const SAFE = [0, 8, 13, 21, 26, 34, 39, 47];
  const YARD = -1;
  const HOME = 56; // 0..50 shared track, 51..55 home column, 56 finished

  function createGame(colors) {
    const order = COLORS.filter((c) => colors.includes(c));
    const tokens = {};
    order.forEach((c) => (tokens[c] = [YARD, YARD, YARD, YARD]));
    return { order, tokens, turn: order[0], dice: null, lastRoll: null, sixes: 0, ranking: [], over: false };
  }

  const trackIndex = (color, progress) =>
    progress >= 0 && progress <= 50 ? (START[color] + progress) % 52 : null;

  function movable(state, color, dice) {
    const out = [];
    state.tokens[color].forEach((p, i) => {
      if (p === YARD) { if (dice === 6) out.push(i); }
      else if (p < HOME && p + dice <= HOME) out.push(i);
    });
    return out;
  }

  function nextTurn(state) {
    state.dice = null;
    state.sixes = 0;
    const n = state.order.length;
    const at = state.order.indexOf(state.turn);
    for (let k = 1; k <= n; k++) {
      const c = state.order[(at + k) % n];
      if (!state.ranking.includes(c)) { state.turn = c; return; }
    }
  }

  // Returns {event, value}. event: 'choose' | 'nomove' | 'threesixes'
  function roll(state, value) {
    if (state.over || state.dice !== null) return null;
    state.lastRoll = { color: state.turn, value };
    state.sixes = value === 6 ? state.sixes + 1 : 0;
    if (state.sixes === 3) { nextTurn(state); return { event: 'threesixes', value }; }
    if (!movable(state, state.turn, value).length) {
      // A six with nothing to move still earns another roll.
      if (value !== 6) nextTurn(state);
      return { event: 'nomove', value };
    }
    state.dice = value;
    return { event: 'choose', value };
  }

  function move(state, index) {
    if (state.over || state.dice === null) return null;
    const color = state.turn;
    const dice = state.dice;
    if (!movable(state, color, dice).includes(index)) return null;

    const from = state.tokens[color][index];
    const to = from === YARD ? 0 : from + dice;
    state.tokens[color][index] = to;

    const captured = [];
    const square = trackIndex(color, to);
    if (square !== null && !SAFE.includes(square)) {
      state.order.forEach((other) => {
        if (other === color) return;
        state.tokens[other].forEach((p, i) => {
          if (trackIndex(other, p) === square) {
            state.tokens[other][i] = YARD;
            captured.push(other);
          }
        });
      });
    }

    const reached = to === HOME;
    const finished = state.tokens[color].every((p) => p === HOME);
    if (finished) {
      state.ranking.push(color);
      const left = state.order.filter((c) => !state.ranking.includes(c));
      if (left.length === 1) {
        state.ranking.push(left[0]);
        state.over = true;
        state.dice = null;
        return { captured, reached, finished };
      }
    }

    if (!finished && (dice === 6 || captured.length || reached)) state.dice = null;
    else nextTurn(state);
    return { captured, reached, finished };
  }

  // Simple computer player: finish, capture, leave yard, escape to safety, else advance.
  function pickMove(state) {
    const color = state.turn;
    const dice = state.dice;
    let best = null;
    let bestScore = -Infinity;
    movable(state, color, dice).forEach((i) => {
      const from = state.tokens[color][i];
      const to = from === YARD ? 0 : from + dice;
      const square = trackIndex(color, to);
      let score = to;
      if (to === HOME) score += 1000;
      if (from === YARD) score += 300;
      if (square !== null && !SAFE.includes(square)) {
        const hits = state.order.some((o) => o !== color && state.tokens[o].some((p) => trackIndex(o, p) === square));
        if (hits) score += 500;
      }
      if (square !== null && SAFE.includes(square)) score += 60;
      if (to > 50) score += 100;
      if (score > bestScore) { bestScore = score; best = i; }
    });
    return best;
  }

  const api = { COLORS, START, SAFE, YARD, HOME, createGame, trackIndex, movable, roll, move, pickMove };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Ludo = api;
})(this);
