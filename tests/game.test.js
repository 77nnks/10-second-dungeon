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
    const classes = new Set();
    return {
      textContent: '', hidden: false, style: {}, children: [], dataset: {},
      classList: {
        toggle: (name, active) => active ? classes.add(name) : classes.delete(name),
        contains: (name) => classes.has(name),
      },
      focus: noOp, setPointerCapture: noOp,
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
  const keyboardHints = Array.from({ length: 8 }, (_, i) => Object.assign(element(), { dataset: { keyDirection: i % 4 } }));
  const window = Object.assign(element(), {
    Dungeon: { ...dungeon, generate }, matchMedia: () => ({ matches: false }), scrollTo: noOp,
  });
  const document = Object.assign(element(), {
    getElementById: at, createElement: element,
    querySelectorAll: (selector) => selector === '[data-direction]' ? buttons : keyboardHints,
  });
  const math = Object.create(Math);
  math.random = () => 0;
  let now = 1000;
  let wallTime = Date.parse('2026-11-29T14:59:59Z');
  let titleTimer;
  let pending;
  class WallDate extends Date {
    static now() { return wallTime; }
  }
  vm.runInNewContext(source, {
    Math: math, Date: WallDate, window, document, performance: { now: () => now },
    localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    requestAnimationFrame: (next) => { pending = next; },
    setTimeout: (callback, delay) => { titleTimer = { callback, at: wallTime + delay }; return titleTimer; },
    clearTimeout: (id) => { if (id === titleTimer) titleTimer = null; },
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
    activeKeys: () => keyboardHints.filter((key) => key.classList.contains('pressed')).map((key) => key.dataset.keyDirection),
    start: () => { key('Enter'); frame(); },
    advanceWallTime: (elapsed) => {
      wallTime += elapsed;
      if (titleTimer && wallTime >= titleTimer.at) titleTimer.callback();
    },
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
  assert.equal(game.text('goal-value'), '宝箱を拾うと開く');
  assert.ok(game.at('floor-overlay').hidden);
  game.key('d');
  assert.equal(game.text('score-value'), '000100');
  assert.equal(game.text('exit-value'), '解放済み');
  assert.equal(game.text('goal-value'), '緑に光る出口を目指せ');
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

test('both keyboard diagrams show the active direction and clear on blur', () => {
  const game = harness();
  game.start();
  game.window.emit('keydown', { key: 'd' });
  assert.deepEqual(game.activeKeys(), [3, 3]);
  game.window.emit('keydown', { key: 'ArrowUp' });
  assert.deepEqual(game.activeKeys(), [0, 0]);
  game.window.emit('keyup', { key: 'ArrowUp' });
  assert.deepEqual(game.activeKeys(), [3, 3]);
  game.window.emit('blur');
  assert.deepEqual(game.activeKeys(), []);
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
  assert.deepEqual(JSON.parse(game.storage.get(recordsKey)), { score: 800, floor: 2, clears: 1 });
  const reopened = harness(fixture, game.storage);
  assert.equal(reopened.text('title-high-score'), '000800');
  assert.equal(reopened.text('title-best-floor'), '2F');
});

test('daily runs retry the same date, keep independent records, and roll over at JST midnight', () => {
  const seeds = [];
  const storage = new Map([[recordsKey, JSON.stringify({ score: 4321, floor: 8 })]]);
  const game = harness((floor, random) => {
    seeds.push([floor, random?.()]);
    return fixture(floor);
  }, storage);
  const yesterday = `${recordsKey}:daily:2026-11-29`;
  const today = `${recordsKey}:daily:2026-11-30`;
  const advanceToResult = () => { game.frame(10_000); game.frame(520); };

  game.at('daily-button').emit('click');
  game.frame();
  assert.equal(game.text('play-score-label'), '日替わりスコア');
  for (const key of ['s', 'd']) game.key(key);
  advanceToResult();
  assert.equal(game.text('result-high-score'), '000100');
  assert.match(game.text('result-mode'), /2026\/11\/29/);
  assert.deepEqual(JSON.parse(storage.get(yesterday)), { score: 100, floor: 1, clears: 0 });
  assert.deepEqual(JSON.parse(storage.get(recordsKey)), { score: 4321, floor: 8 });

  game.advanceWallTime(2000);
  game.start(); // Enter from results retries the map that was just played.
  assert.deepEqual(seeds[1], seeds[0]);
  advanceToResult();
  game.at('title-button').emit('click');
  assert.equal(game.text('title-daily-score'), '—');
  assert.equal(game.text('title-high-score'), '004321');
  game.at('daily-button').emit('click');
  game.frame();
  assert.notDeepEqual(seeds[2], seeds[0]);
  assert.deepEqual(JSON.parse(storage.get(today)), { score: 0, floor: 1, clears: 0 });
});

test('the title refreshes the daily best if it stays open across midnight', () => {
  const storage = new Map([[`${recordsKey}:daily:2026-11-29`, JSON.stringify({ score: 300, floor: 1 })]]);
  const game = harness(fixture, storage);
  assert.equal(game.text('title-daily-score'), '000300');
  game.advanceWallTime(1000);
  assert.equal(game.text('title-daily-score'), '—');
});

test('medals are earned on escape and clearing 20F pauses the run until the player continues', () => {
  const game = harness();
  const milestones = new Map([[5, '銅メダル獲得'], [8, '銀メダル獲得'], [12, '金メダル獲得'], [20, '20階脱出 · 本編クリア']]);
  game.start();

  for (let floor = 1; floor <= 20; floor++) {
    assert.equal(game.text('floor-value'), `${floor}F`);
    const goal = [5, 8, 12, 20].find((target) => floor <= target);
    assert.equal(game.text('play-goal-remaining'), `あと${goal - floor + 1}回の脱出`);
    const oldRecord = JSON.parse(game.storage.get(recordsKey));
    assert.equal(oldRecord.clears, floor - 1);
    game.key('s');
    if (floor === 2) {
      game.key('s'); // Step on the trap once to check that life carries past 20F.
      game.key('w');
    }
    game.key('d');
    game.frame(9100); // No time bonus, so the 9,000-point goal stays open after victory.
    game.key('a');
    assert.equal(game.at('floor-award').hidden, !milestones.has(floor));
    if (milestones.has(floor)) assert.equal(game.text('floor-award-label'), milestones.get(floor));
    game.frame(milestones.has(floor) ? 1250 : 600);
    game.frame();
    assert.equal(game.at('result-screen').hidden, floor < 20);
  }

  assert.equal(game.text('result-title'), 'DUNGEON CLEAR!');
  assert.equal(game.text('result-floor'), '20F');
  assert.equal(game.text('result-clears'), '20');
  assert.equal(game.text('result-medal-label'), '金メダル獲得');
  assert.equal(game.at('result-campaign-award').hidden, false);
  assert.equal(game.text('result-score'), '006000');
  assert.equal(game.text('result-next-goal'), '9,000点挑戦');
  assert.equal(game.text('result-goal-remaining'), 'あと3,000点');
  assert.deepEqual(JSON.parse(game.storage.get(recordsKey)), { score: 6000, floor: 20, clears: 20 });
  const reopened = harness(fixture, game.storage);
  assert.equal(reopened.at('title-campaign-earned').hidden, false);
  assert.equal(game.at('retry-button').hidden, true);
  assert.equal(game.at('continue-button').hidden, false);
  game.frame(30_000);
  assert.equal(game.text('result-floor'), '20F');

  game.start(); // Enter from the victory screen continues rather than starting over.
  assert.equal(game.text('floor-value'), '21F');
  assert.equal(game.text('time-value'), '10.0');
  assert.equal(game.text('score-value'), '006000');
  assert.equal(game.life(), 'ライフ 2 / 3');
  for (const key of ['s', 'd', 'a']) game.key(key);
  game.frame(600);
  game.frame();
  assert.equal(game.text('floor-value'), '22F');
  assert.equal(game.at('result-screen').hidden, true);
});

test('the 9,000-point notice pops once and the result tracks it independently of campaign progress', () => {
  const game = harness();
  game.start();
  for (let floor = 1; floor <= 11; floor++) {
    for (const key of ['s', 'd', 'a']) game.key(key);
    game.frame(floor === 5 || floor === 8 ? 1250 : 600);
    game.frame();
  }
  assert.equal(game.text('score-value'), '008800');
  for (const key of ['s', 'd', 'd']) game.key(key);
  assert.equal(game.text('score-value'), '008900');
  assert.equal(game.at('score-notice').hidden, true);
  game.key('d');
  assert.equal(game.text('score-value'), '009200');
  assert.equal(game.at('score-notice').hidden, false);
  game.frame(1900);
  assert.equal(game.at('score-notice').hidden, true);
  for (let i = 0; i < 3; i++) game.key('a');
  assert.equal(game.text('play-next-goal'), '本編クリア · 20階脱出');
  game.frame(1250);
  game.frame();
  game.frame(10_000);
  game.frame(520);
  assert.equal(game.text('result-title'), 'GAME OVER');
  assert.equal(game.at('result-score-award').hidden, false);
  assert.equal(game.at('result-campaign-award').hidden, true);
});

test('the title can infer previously escaped floors from legacy records', () => {
  const storage = new Map([[recordsKey, JSON.stringify({ score: 7750, floor: 11 })]]);
  const game = harness(fixture, storage);
  assert.equal(game.at('title-bronze-earned').hidden, false);
  assert.equal(game.at('title-silver-earned').hidden, false);
  assert.equal(game.at('title-gold-earned').hidden, true);
  assert.equal(game.text('title-next-goal'), '金メダル · 12階脱出');
  assert.equal(game.text('title-goal-remaining'), 'あと2回の脱出');
  assert.equal(game.text('title-score-remaining'), 'あと1,250点');
});
