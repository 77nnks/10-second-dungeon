const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const dungeon = require('../dungeon.js');

const source = fs.readFileSync(require.resolve('../game.js'), 'utf8');
const recordsKey = '10-second-dungeon:records';
const cell = (x, y) => y * 7 + x;

function fixture(floor) {
  const walls = Array.from({ length: 49 }, (_, i) => i < 7 || i >= 42 || i % 7 === 0 || i % 7 === 6);
  walls[cell(2, 1)] = true;
  return {
    size: 7, walls, start: cell(1, 1), exit: cell(1, 2),
    chests: [{ cell: cell(2, 2), rare: false }, { cell: cell(4, 2), rare: true }],
    traps: floor > 1 ? [cell(1, 3)] : [], monsters: [],
  };
}

function harness(generate = fixture, storage = new Map()) {
  const noOp = () => {};
  const warningCells = new Set();
  const context = new Proxy({
    createRadialGradient: () => ({ addColorStop: noOp }),
    drawImage: () => warningCells.clear(),
    fillRect(x, y) {
      if (this.fillStyle === '#e5a4f5') warningCells.add(cell(Math.floor(x / 32), Math.floor(y / 32)));
    },
  }, {
    get: (target, key) => target[key] ?? noOp,
  });

  function element() {
    const handlers = new Map();
    const attributes = new Map();
    return {
      textContent: '', hidden: false, style: {}, children: [], dataset: {},
      classList: { toggle: noOp }, focus: noOp, setPointerCapture: noOp,
      getContext: () => context,
      setAttribute: (name, value) => attributes.set(name, value),
      getAttribute: (name) => attributes.get(name),
      addEventListener: (type, handler) => handlers.set(type, handler),
      emit: (type, event = {}) => handlers.get(type)?.({ preventDefault: noOp, ...event }),
    };
  }

  const dom = new Map();
  const at = (id) => {
    if (!dom.has(id)) dom.set(id, element());
    return dom.get(id);
  };
  at('life-value').children = [element(), element(), element()];
  const buttons = Array.from({ length: 4 }, (_, direction) => Object.assign(element(), { dataset: { direction } }));
  const window = Object.assign(element(), {
    Dungeon: { ...dungeon, generate }, matchMedia: () => ({ matches: false }), scrollTo: noOp,
  });
  const document = Object.assign(element(), {
    getElementById: at, createElement: element, querySelectorAll: () => buttons,
  });
  const math = Object.create(Math);
  math.random = () => 0;
  let now = 1000;
  let pending;
  vm.runInNewContext(source, {
    Math: math, window, document, performance: { now: () => now },
    localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    requestAnimationFrame: (next) => { pending = next; },
  });

  function frame(elapsed = 0) {
    now += elapsed;
    const next = pending;
    pending = null;
    next?.(now);
  }
  function key(key) {
    window.emit('keydown', { key });
    window.emit('keyup', { key });
  }
  return {
    at, frame, key, window, buttons, storage, warningCells: () => [...warningCells],
    start: () => { key('Enter'); frame(); },
    advanceWithoutFrame: (elapsed) => { now += elapsed; },
    text: (id) => at(id).textContent,
    life: () => at('life-value').getAttribute('aria-label'),
  };
}

test('walls, exit lock, unique collection, exact clear bonus and 10-second reset', () => {
  const game = harness();
  game.start();
  game.key('d'); // Wall above the first chest.
  game.key('ArrowDown'); // Locked exit.
  assert.equal(game.text('score-value'), '000000');
  assert.equal(game.text('exit-value'), '施錠中');
  assert.ok(game.at('floor-overlay').hidden);
  game.key('d');
  assert.equal(game.text('score-value'), '000100');
  assert.equal(game.text('exit-value'), '解放済み');
  game.key('d');
  game.key('a'); // The first chest has already been collected.
  assert.equal(game.text('score-value'), '000100');
  game.key('d');
  game.key('d');
  assert.equal(game.text('score-value'), '000400');
  game.frame(6800);
  for (let i = 0; i < 3; i++) game.key('a');
  assert.equal(game.text('score-value'), '000900');
  assert.equal(game.text('time-value'), '3.2');
  assert.equal(game.at('floor-overlay').hidden, false);

  game.key('a');
  game.frame(599);
  assert.equal(game.text('score-value'), '000900');
  assert.equal(game.text('time-value'), '3.2');
  game.frame(1);
  game.frame();
  assert.equal(game.text('floor-value'), '2F');
  assert.equal(game.text('time-value'), '10.0');
  assert.equal(game.text('exit-value'), '施錠中');
});

test('pointer repeat, capture loss, and blur clear held input', () => {
  const game = harness();
  game.start();
  game.key('s');
  const right = game.buttons[3];
  right.emit('pointerdown', { button: 0, pointerId: 1 });
  assert.equal(game.text('score-value'), '000100');
  game.frame(114);
  assert.equal(game.text('score-value'), '000100');
  game.frame(1);
  game.frame(115);
  assert.equal(game.text('score-value'), '000400');
  const left = game.buttons[1];
  right.emit('lostpointercapture', { pointerId: 1 });
  left.emit('pointerdown', { button: 0, pointerId: 2 });
  left.emit('lostpointercapture', { pointerId: 2 });
  game.frame(115);
  game.window.emit('keydown', { key: 'a' });
  game.window.emit('blur');
  game.frame(115);
  assert.ok(game.at('floor-overlay').hidden);
  game.key('a');
  assert.equal(game.at('floor-overlay').hidden, false);
});

test('trap invulnerability, carried life, and fatal contact', () => {
  const game = harness();
  game.start();
  for (const key of ['s', 'd', 'a']) game.key(key);
  game.frame(600);
  game.frame();
  game.key('s');
  game.key('s');
  assert.equal(game.life(), 'ライフ 2 / 3');
  game.frame(799);
  assert.equal(game.life(), 'ライフ 2 / 3');
  for (const key of ['w', 'd', 'a']) game.key(key);
  game.frame(600);
  game.frame();
  assert.equal(game.text('floor-value'), '3F');
  assert.equal(game.life(), 'ライフ 2 / 3');
  game.key('s');
  game.key('s');
  assert.equal(game.life(), 'ライフ 1 / 3');
  game.frame(800);
  assert.equal(game.life(), 'ライフ 0 / 3');
  assert.equal(game.at('result-screen').hidden, false);
  assert.match(game.text('result-reason'), /ライフ/);
});

test('monster warnings appear a full step before contact and follow the announced cells', () => {
  const game = harness((floor) => ({ ...fixture(floor), exit: cell(5, 5), monsters: [cell(1, 4)] }));
  game.key('Enter');
  assert.deepEqual(game.warningCells(), [cell(1, 3)]);
  assert.equal(game.at('enemy-guide').hidden, false);
  game.frame();
  game.frame(819);
  assert.deepEqual(game.warningCells(), [cell(1, 3)]);
  game.frame(1);
  assert.deepEqual(game.warningCells(), [cell(1, 2)]);
  game.frame(700);
  assert.deepEqual(game.warningCells(), [cell(1, 1)]);
  game.frame(699);
  assert.equal(game.life(), 'ライフ 3 / 3');
  assert.deepEqual(game.warningCells(), [cell(1, 1)]);
  game.frame(1);
  assert.equal(game.life(), 'ライフ 2 / 3');
});

test('monsters reserve distinct targets and keep their plans when a chest is removed', () => {
  const game = harness((floor) => ({ ...fixture(floor), exit: cell(5, 5), monsters: [cell(2, 3), cell(1, 4)] }));
  game.start();
  assert.deepEqual(game.warningCells(), [cell(1, 3), cell(1, 5)]);
  for (const key of ['s', 'd', 'a', 's']) game.key(key);
  assert.equal(game.text('score-value'), '000100');
  game.frame(819);
  assert.deepEqual(game.warningCells(), [cell(1, 3), cell(1, 5)]);
  assert.equal(game.life(), 'ライフ 3 / 3');
  game.frame(1);
  assert.equal(game.life(), 'ライフ 2 / 3');
});

test('an input at the deadline cannot score, restart resets the run, and records reload', () => {
  const game = harness();
  game.start();
  game.key('s');
  game.advanceWithoutFrame(10_000);
  game.key('d');
  assert.equal(game.text('time-value'), '0.0');
  game.frame(520);
  assert.match(game.text('result-reason'), /時間切れ/);
  assert.equal(game.text('result-score'), '000000');
  assert.equal(game.text('result-chests'), '0');

  game.start();
  assert.equal(game.text('time-value'), '10.0');
  assert.equal(game.life(), 'ライフ 3 / 3');
  for (const key of ['s', 'd', 'a']) game.key(key);
  game.frame(600);
  game.frame();
  assert.deepEqual(JSON.parse(game.storage.get(recordsKey)), { score: 800, floor: 2 });
  const reopened = harness(fixture, game.storage);
  assert.equal(reopened.text('title-high-score'), '000800');
  assert.equal(reopened.text('title-best-floor'), '2F');
});
