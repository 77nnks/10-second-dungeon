const assert = require('node:assert/strict');
const test = require('node:test');
const { FLOOR_TIME, MOVE_INTERVAL, generate, dailyDate, dailyRandom } = require('../dungeon.js');

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function distances(map, start, blockers = map.traps) {
  const queue = [start];
  const open = new Array(map.walls.length).fill(Infinity);
  open[start] = 0;
  for (let i = 0; i < queue.length; i++) {
    const cell = queue[i];
    // The test checks the outer walls before using these offsets.
    for (const next of [cell - map.size, cell - 1, cell + 1, cell + map.size]) {
      if (map.walls[next] || blockers.includes(next) || open[next] !== Infinity) continue;
      open[next] = open[cell] + 1;
      queue.push(next);
    }
  }
  return open;
}

const tiers = [
  { floor: 1, size: 7, chests: [1, 2], monsters: 0, traps: [0, 0], route: [6, 16] },
  { floor: 3, size: 9, chests: [2, 2], monsters: 1, traps: [1, 1], route: [10, 24] },
  { floor: 6, size: 11, chests: [2, 3], monsters: 2, traps: [2, 2], route: [12, 30] },
  { floor: 10, size: 11, chests: [3, 3], monsters: 3, traps: [3, 5], route: [14, 36] },
];

function inRange(actual, [min, max]) {
  assert.ok(actual >= min && actual <= max, `expected ${min}–${max}, got ${actual}`);
}

function verify(map, config) {
  const { size, walls, start, exit, chests, traps, monsters } = map;
  assert.equal(size, config.size);
  assert.equal(walls.length, size ** 2);
  for (let i = 0; i < size; i++) {
    for (const cell of [i, size * (size - 1) + i, size * i, size * i + size - 1]) {
      assert.equal(walls[cell], true, `missing outer wall at ${cell}`);
    }
  }
  inRange(chests.length, config.chests);
  inRange(traps.length, config.traps);
  assert.equal(monsters.length, config.monsters);
  const pieces = [start, exit, ...chests.map(({ cell }) => cell), ...traps, ...monsters];
  assert.equal(new Set(pieces).size, pieces.length);
  for (const cell of pieces) assert.equal(walls[cell], false);
  for (const cell of [...traps, ...monsters]) {
    const dx = Math.abs(cell % size - start % size);
    const dy = Math.abs(Math.floor(cell / size) - Math.floor(start / size));
    assert.ok(dx + dy > 2);
  }

  const fromStart = distances(map, start);
  const fromExit = distances(map, exit);
  const routes = chests.map(({ cell }) => fromStart[cell] + fromExit[cell]);
  assert.ok(routes.every(Number.isFinite), 'all chests and the exit are reachable without traps');
  const shortest = Math.min(...routes);
  inRange(shortest, config.route);
  assert.ok(shortest * MOVE_INTERVAL < FLOOR_TIME);

  const initialHazards = [...traps, ...monsters];
  const safeStart = distances(map, start, initialHazards);
  const safeExit = distances(map, exit, initialHazards);
  assert.ok(chests.some(({ cell }) => safeStart[cell] + safeExit[cell] <= config.route[1]));
}

for (const config of tiers) {
  test(`${config.floor}F tier: 250 playable maps with varied wall patterns`, () => {
    const random = seededRandom(config.floor * 109);
    const maps = new Set();
    let rare = 0;
    let total = 0;
    for (let i = 0; i < 250; i++) {
      const map = generate(config.floor, random);
      verify(map, config);
      maps.add(JSON.stringify(map.walls));
      rare += map.chests.filter((chest) => chest.rare).length;
      total += map.chests.length;
    }
    assert.ok(maps.size >= 220, `only ${maps.size} different wall patterns`);
    if (config.floor < 3) assert.equal(rare, 0);
    else assert.ok(rare > 0 && rare < total / 4);
  });

  test(`${config.floor}F tier: fixed fallback meets the same constraints`, () => {
    const map = generate(config.floor, () => { throw new Error('fallback must not use RNG'); }, 0);
    verify(map, config);
  });
}

test('difficulty changes only at the specified boundaries and stays capped', () => {
  for (const [floor, tier] of [[2, 0], [5, 1], [9, 2], [11, 3], [1000, 3]]) {
    verify(generate(floor, seededRandom(floor)), tiers[tier]);
  }
});

test('a day and floor identify a repeatable map and adjacent dates use different maps', () => {
  const before = dailyDate(Date.parse('2026-11-29T14:59:59.999Z'));
  const after = dailyDate(Date.parse('2026-11-29T15:00:00Z'));
  assert.equal(before, '2026-11-29');
  assert.equal(after, '2026-11-30');
  for (const config of tiers) {
    const { floor } = config;
    const map = generate(floor, dailyRandom(before, floor));
    assert.deepEqual(map, generate(floor, dailyRandom(before, floor)));
    assert.notDeepEqual(map, generate(floor, dailyRandom(after, floor)));
    verify(map, config);
  }
});
