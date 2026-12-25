const assert = require('assert');
const L = require('./game.js');

let g = L.createGame(['red', 'yellow']);
assert.strictEqual(L.roll(g, 3).event, 'nomove');
assert.strictEqual(g.turn, 'yellow');

g = L.createGame(['red', 'yellow']);
L.roll(g, 6); L.move(g, 0);
assert.strictEqual(g.tokens.red[0], 0);
assert.strictEqual(g.turn, 'red'); // six rolls again

// capture on an ordinary square
g = L.createGame(['red', 'yellow']);
g.tokens.red[0] = 1;
g.tokens.yellow[0] = (4 - 26 + 52) % 52;
L.roll(g, 3);
assert.deepStrictEqual(L.move(g, 0).captured, ['yellow']);
assert.strictEqual(g.tokens.yellow[0], L.YARD);
assert.strictEqual(g.turn, 'red');

// no capture on a safe square
g = L.createGame(['red', 'yellow']);
g.tokens.red[0] = 5;
g.tokens.yellow[0] = (8 - 26 + 52) % 52;
L.roll(g, 3);
assert.deepStrictEqual(L.move(g, 0).captured, []);

// exact roll needed to finish
g = L.createGame(['red', 'yellow']);
g.tokens.red = [54, 56, 56, 56];
assert.deepStrictEqual(L.movable(g, 'red', 3), []);
L.roll(g, 2); L.move(g, 0);
assert.ok(g.over);
assert.deepStrictEqual(g.ranking, ['red', 'yellow']);

// three sixes
g = L.createGame(['red', 'yellow']);
L.roll(g, 6); L.move(g, 0); L.roll(g, 6); L.move(g, 0);
assert.strictEqual(L.roll(g, 6).event, 'threesixes');
assert.strictEqual(g.turn, 'yellow');

// many full computer games must always end
for (let n = 0; n < 500; n++) {
  g = L.createGame(L.COLORS.slice(0, 2 + (n % 3)));
  let steps = 0;
  while (!g.over) {
    if (g.dice === null) L.roll(g, 1 + Math.floor(Math.random() * 6));
    else assert.ok(L.move(g, L.pickMove(g)));
    assert.ok(++steps < 20000, 'game did not end');
  }
  assert.strictEqual(new Set(g.ranking).size, g.order.length);
}
console.log('All tests passed');
