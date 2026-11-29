(() => {
  'use strict';

  const { DIRECTIONS, MOVE_INTERVAL, FLOOR_TIME, adjacent, generate } = window.Dungeon;
  const TILE = 32;
  const INVINCIBILITY = 800;
  const CLEAR_DELAY = 600;
  const COLLAPSE_DELAY = 520;
  const RECORDS_KEY = '10-second-dungeon:records';
  const SOUND_KEY = '10-second-dungeon:sound';
  const KEY_DIRECTIONS = new Map([
    ['ArrowUp', 0], ['w', 0], ['ArrowLeft', 1], ['a', 1],
    ['ArrowDown', 2], ['s', 2], ['ArrowRight', 3], ['d', 3],
  ]);
  const byId = (id) => document.getElementById(id);
  const ui = {
    title: byId('title-screen'), play: byId('play-screen'), result: byId('result-screen'),
    start: byId('start-button'), retry: byId('retry-button'), back: byId('title-button'),
    highScore: byId('title-high-score'), bestFloor: byId('title-best-floor'),
    board: byId('dungeon-canvas'), floor: byId('floor-value'), score: byId('score-value'),
    life: byId('life-value'), time: byId('time-value'), timer: byId('timer'), fill: byId('timer-fill'),
    chests: byId('chest-value'), exitStatus: byId('exit-status'), exit: byId('exit-value'),
    overlay: byId('floor-overlay'), clearPoints: byId('clear-points'), clearTimeBonus: byId('clear-time-bonus'),
    resultHeading: byId('result-title'), reason: byId('result-reason'), record: byId('new-record'),
    finalScore: byId('result-score'), finalFloor: byId('result-floor'),
    finalChests: byId('result-chests'), finalClears: byId('result-clears'),
    sound: byId('sound-button'), soundLabel: byId('sound-label'),
  };

  const context = ui.board.getContext('2d');
  const terrain = document.createElement('canvas');
  const terrainContext = terrain.getContext('2d');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const directionButtons = Array.from(document.querySelectorAll('[data-direction]'));
  const held = new Map();
  const AudioEngine = window.AudioContext || window.webkitAudioContext;

  let state = 'title';
  let run;
  let map;
  let player;
  let monsters;
  let traps;
  let chests;
  let particles = [];
  let deadline;
  let clearUntil;
  let collapseStarted;
  let resultAt;
  let nextMonsterAt;
  let nextMoveAt;
  let lastTimeText;
  let audioContext;
  let soundOn = Boolean(AudioEngine && readStorage(SOUND_KEY) === 'on');
  let records = readRecords();

  function readStorage(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  function writeStorage(key, value) {
    try { localStorage.setItem(key, value); } catch { /* Records stay available in this tab. */ }
  }

  function readRecords() {
    try {
      const saved = JSON.parse(readStorage(RECORDS_KEY));
      const normalize = (value) => Number.isSafeInteger(value) && value > 0 ? value : 0;
      return { score: normalize(saved?.score), floor: normalize(saved?.floor) };
    } catch {
      return { score: 0, floor: 0 };
    }
  }

  function mergeRecords(saved) {
    records = { score: Math.max(records.score, saved.score), floor: Math.max(records.floor, saved.floor) };
  }

  function saveRecords() {
    mergeRecords(readRecords());
    if (run.score <= records.score && run.floor <= records.floor) return;
    mergeRecords(run);
    writeStorage(RECORDS_KEY, JSON.stringify(records));
  }

  const formatScore = (score) => String(score).padStart(6, '0');
  const points = (score) => score.toLocaleString('ja-JP');

  function setScreen(screen) {
    ui.title.hidden = screen !== 'title';
    ui.play.hidden = screen !== 'play';
    ui.result.hidden = screen !== 'result';
    window.scrollTo(0, 0);
  }

  function showTitle(focus = false) {
    state = 'title';
    mergeRecords(readRecords());
    ui.highScore.textContent = formatScore(records.score);
    ui.bestFloor.textContent = records.floor ? `${records.floor}F` : '—';
    setScreen('title');
    if (focus) ui.start.focus({ preventScroll: true });
  }

  function startRun() {
    if (state !== 'title' && (state !== 'over' || ui.result.hidden)) return;
    mergeRecords(readRecords());
    run = { floor: 1, score: 0, life: 3, totalChests: 0, clears: 0, openingRecords: { ...records } };
    collapseStarted = null;
    resultAt = null;
    setScreen('play');
    prepareFloor();
    playSound('start');
    requestAnimationFrame(frame);
  }

  function prepareFloor() {
    map = generate(run.floor);
    player = { cell: map.start, facing: 1, invincibleUntil: 0, damagedAt: -Infinity };
    monsters = [...map.monsters];
    traps = new Set(map.traps);
    chests = new Map(map.chests.map((chest) => [chest.cell, chest]));
    particles = [];
    deadline = null;
    nextMoveAt = 0;
    state = 'play';
    ui.overlay.hidden = true;
    ui.board.width = terrain.width = map.size * TILE;
    ui.board.height = terrain.height = map.size * TILE;
    ui.board.setAttribute('aria-label', `${run.floor}階のダンジョン。${map.size}×${map.size}マス。`);
    for (let cell = 0; cell < map.walls.length; cell++) {
      const [x, y] = cellOrigin(cell, map.size);
      paintTile(terrainContext, x, y, x / TILE, y / TILE, map.walls[cell], map.walls[cell + map.size]);
    }
    saveRecords();
    renderHud();
    renderTimer(FLOOR_TIME);
    paintBoard(performance.now());
  }

  function renderHud() {
    ui.floor.textContent = `${run.floor}F`;
    ui.score.textContent = formatScore(run.score);
    ui.life.setAttribute('aria-label', `ライフ ${run.life} / 3`);
    Array.from(ui.life.children).forEach((heart, i) => heart.classList.toggle('empty', i >= run.life));
    const collected = map.chests.length - chests.size;
    ui.chests.textContent = `${collected} / ${map.chests.length}`;
    const exitLabel = collected ? '解放済み' : '施錠中';
    if (ui.exit.textContent !== exitLabel) ui.exit.textContent = exitLabel;
    ui.exitStatus.classList.toggle('open', collected > 0);
  }

  function renderTimer(ms) {
    const seconds = (Math.ceil(ms / 100) / 10).toFixed(1);
    if (seconds !== lastTimeText) {
      ui.time.textContent = seconds;
      lastTimeText = seconds;
    }
    ui.fill.style.transform = `scaleX(${ms / FLOOR_TIME})`;
    ui.timer.classList.toggle('danger', ms <= 3000);
  }

  function clearFloor(now) {
    state = 'clear';
    clearHeld();
    const remaining = deadline - now;
    const timeBonus = Math.floor(remaining / 1000) * 50;
    const allBonus = chests.size === 0 ? 150 : 0;
    const reward = 200 + timeBonus + allBonus;
    const loot = map.chests.reduce((score, chest) => score + (chests.has(chest.cell) ? 0 : chest.rare ? 300 : 100), 0);
    run.score += reward;
    run.clears++;
    clearUntil = now + CLEAR_DELAY;
    saveRecords();
    renderHud();
    renderTimer(remaining);
    ui.clearPoints.textContent = `このフロアで +${points(loot + reward)} 点`;
    ui.clearTimeBonus.textContent = `残り時間 +${points(timeBonus)} 点${allBonus ? ' ／ 全回収 +150 点' : ''}`;
    ui.overlay.hidden = false;
    playSound('clear');
  }

  function endRun(reason, now) {
    state = 'over';
    clearHeld();
    run.reason = reason;
    saveRecords();
    if (reason === 'timeout') {
      renderTimer(0);
      collapseStarted = now;
      resultAt = now + (reducedMotion.matches ? 0 : COLLAPSE_DELAY);
      playSound('collapse');
    } else {
      showResult();
    }
  }

  function showResult() {
    resultAt = null;
    ui.reason.textContent = run.reason === 'timeout' ? '時間切れ。ダンジョンが崩壊した。' : 'ライフが尽きた。';
    ui.finalScore.textContent = formatScore(run.score);
    ui.finalFloor.textContent = `${run.floor}F`;
    ui.finalChests.textContent = points(run.totalChests);
    ui.finalClears.textContent = points(run.clears);
    const updated = [];
    if (run.score > run.openingRecords.score && run.score === records.score) updated.push('ハイスコア更新');
    if (run.floor > run.openingRecords.floor && run.floor === records.floor) updated.push('最高到達フロア更新');
    ui.record.textContent = updated.join(' ／ ');
    ui.record.hidden = updated.length === 0;
    setScreen('result');
    ui.resultHeading.focus({ preventScroll: true });
  }

  function damageIfInContact(now) {
    if (now < player.invincibleUntil || (!traps.has(player.cell) && !monsters.includes(player.cell))) return;
    run.life--;
    player.damagedAt = now;
    player.invincibleUntil = now + INVINCIBILITY;
    renderHud();
    playSound('hit');
    if (run.life === 0) endRun('life', now);
  }

  function move(direction, now) {
    if (state !== 'play' || deadline === null) return;
    if (now >= deadline) {
      endRun('timeout', now);
      return;
    }

    const [dx, dy] = DIRECTIONS[direction];
    if (dx) player.facing = dx;
    const next = player.cell + dy * map.size + dx;
    if (map.walls[next] !== false) return;
    player.cell = next;
    damageIfInContact(now);
    if (state !== 'play') return;

    const chest = chests.get(next);
    if (chest) {
      chests.delete(next);
      run.totalChests++;
      run.score += chest.rare ? 300 : 100;
      makeSparks(next, now, chest.rare);
      saveRecords();
      renderHud();
      playSound(chest.rare ? 'rare' : 'chest');
    }
    if (next === map.exit && chests.size < map.chests.length) clearFloor(now);
  }

  function moveMonsters(now) {
    for (let i = 0; i < monsters.length; i++) {
      const destinations = adjacent(monsters[i], map.size).filter((cell) => (
        !map.walls[cell] && !traps.has(cell) && !chests.has(cell) && cell !== map.exit && !monsters.includes(cell)
      ));
      if (destinations.length) monsters[i] = destinations[Math.floor(Math.random() * destinations.length)];
    }
    nextMonsterAt = now + (run.floor < 6 ? 700 : run.floor < 10 ? 595 : 520);
  }

  function frame(timestamp) {
    // Input events and the animation loop use the same monotonic clock.
    const now = Math.max(timestamp, performance.now());
    if (state === 'play') {
      if (deadline === null) {
        deadline = now + FLOOR_TIME;
        nextMonsterAt = now + 820;
      }
      if (now >= deadline) {
        endRun('timeout', now);
      } else {
        renderTimer(deadline - now);
        if (monsters.length && now >= nextMonsterAt) moveMonsters(now);
        damageIfInContact(now);
        if (state === 'play' && held.size && now >= nextMoveAt) {
          nextMoveAt = now + MOVE_INTERVAL;
          move(latestDirection(), now);
        }
      }
    } else if (state === 'clear' && now >= clearUntil) {
      run.floor++;
      prepareFloor();
    }

    if (state === 'over' && resultAt !== null && now >= resultAt) showResult();
    if (!ui.play.hidden) {
      paintBoard(now);
      requestAnimationFrame(frame);
    }
  }

  function latestDirection() {
    let direction;
    for (const value of held.values()) direction = value;
    return direction;
  }

  function syncDirectionButtons() {
    const direction = latestDirection();
    directionButtons.forEach((button) => button.classList.toggle('pressed', Number(button.dataset.direction) === direction));
  }

  function press(source, direction) {
    if (state !== 'play' || held.has(source)) return;
    held.set(source, direction);
    syncDirectionButtons();
    if (deadline !== null) {
      const now = performance.now();
      nextMoveAt = now + MOVE_INTERVAL;
      move(direction, now);
    }
  }

  function release(source) {
    if (held.delete(source)) syncDirectionButtons();
  }

  function clearHeld() {
    held.clear();
    syncDirectionButtons();
  }

  window.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    if (event.key === 'Enter' && (state === 'title' || !ui.result.hidden)) {
      if (event.target === ui.sound || event.target === ui.back) return;
      event.preventDefault();
      if (!event.repeat) startRun();
      return;
    }
    const direction = KEY_DIRECTIONS.get(event.key.length === 1 ? event.key.toLowerCase() : event.key);
    if (ui.play.hidden || direction === undefined) return;
    event.preventDefault();
    if (!event.repeat) press(`key:${event.code || event.key}`, direction);
  });
  window.addEventListener('keyup', (event) => release(`key:${event.code || event.key}`));
  window.addEventListener('blur', clearHeld);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearHeld(); });

  for (const button of directionButtons) {
    const direction = Number(button.dataset.direction);
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      press(`pointer:${event.pointerId}`, direction);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, (event) => release(`pointer:${event.pointerId}`));
    }
    button.addEventListener('contextmenu', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      if (event.detail === 0) move(direction, performance.now());
    });
  }

  const sounds = {
    start: [[330, 0, .09], [495, .09, .13]],
    chest: [[523, 0, .06], [784, .06, .12]],
    rare: [[660, 0, .06], [880, .06, .07], [1320, .13, .15]],
    hit: [[146, 0, .14, 'sawtooth']],
    clear: [[440, 0, .09], [554, .08, .09], [660, .16, .1], [880, .25, .16]],
    collapse: [[85, 0, .19, 'sawtooth'], [61, .12, .24, 'triangle']],
  };

  function updateSoundButton() {
    ui.sound.disabled = !AudioEngine;
    ui.sound.setAttribute('aria-pressed', String(soundOn));
    ui.soundLabel.textContent = soundOn ? '効果音 ON' : '効果音 OFF';
  }

  function playSound(name) {
    if (!soundOn) return;
    try {
      audioContext ??= new AudioEngine();
      if (audioContext.state === 'suspended') void audioContext.resume().catch(() => {});
      const start = audioContext.currentTime;
      for (const [frequency, offset, length, wave = 'triangle'] of sounds[name]) {
        const tone = audioContext.createOscillator();
        const volume = audioContext.createGain();
        const begins = start + offset;
        tone.type = wave;
        tone.frequency.value = frequency;
        volume.gain.setValueAtTime(.001, begins);
        volume.gain.exponentialRampToValueAtTime(.085, begins + .012);
        volume.gain.exponentialRampToValueAtTime(.001, begins + length);
        tone.connect(volume).connect(audioContext.destination);
        tone.start(begins);
        tone.stop(begins + length);
      }
    } catch {
      soundOn = false;
      updateSoundButton();
    }
  }

  ui.start.addEventListener('click', startRun);
  ui.retry.addEventListener('click', startRun);
  ui.back.addEventListener('click', () => showTitle(true));
  ui.sound.addEventListener('click', () => {
    soundOn = !soundOn;
    if (soundOn) playSound('chest');
    else if (audioContext) void audioContext.suspend().catch(() => {});
    writeStorage(SOUND_KEY, soundOn ? 'on' : 'off');
    updateSoundButton();
  });

  function cellOrigin(cell, size) {
    return [(cell % size) * TILE, Math.floor(cell / size) * TILE];
  }

  function rect(ctx, color, x, y, width, height) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, width, height);
  }

  function noise(x, y) {
    return ((Math.imul(x + 17, 73856093) ^ Math.imul(y + 23, 19349663)) >>> 0) % 97;
  }

  function paintTile(ctx, x, y, column, row, wall, belowWall) {
    const seed = noise(column, row);
    if (wall) {
      rect(ctx, '#151223', x, y, 32, 32);
      rect(ctx, ['#3b3454', '#403653', '#3b3558', '#4b3c5f'][seed % 4], x + 1, y + 1, 30, 24);
      rect(ctx, '#615271', x + 1, y + 1, 30, 2);
      rect(ctx, '#514061', x + 1, y + 3, 2, 20);
      rect(ctx, '#2a233e', x + 3, y + 12, 28, 2);
      rect(ctx, '#302641', x + 11 + seed % 6, y + 3, 2, 9);
      rect(ctx, '#302641', x + 20 - seed % 5, y + 14, 2, 9);
      rect(ctx, '#655276', x + 5 + seed % 7, y + 5, 5, 1);
      rect(ctx, '#584665', x + 23, y + 16, 4, 1);
      rect(ctx, belowWall ? '#201a30' : '#241a34', x + 1, y + 25, 30, 6);
      if (!belowWall) rect(ctx, '#382943', x + 1, y + 24, 30, 2);
      return;
    }

    rect(ctx, '#181424', x, y, 32, 32);
    rect(ctx, ['#282239', '#262137', '#2d253d', '#2b233a'][seed % 4], x + 1, y + 1, 30, 30);
    rect(ctx, '#342a43', x + 2, y + 2, 28, 1);
    rect(ctx, '#352b42', x + 2, y + 3, 1, 26);
    rect(ctx, '#211a30', x + 4, y + 29, 26, 1);
    rect(ctx, '#3a2d48', x + 5 + seed % 13, y + 8 + seed % 10, 3, 1);
    rect(ctx, '#211a2f', x + 7 + seed % 12, y + 20 + seed % 6, 5, 2);
    if (seed < 34) {
      rect(ctx, '#1c162a', x + 18, y + 1, 1, 7);
      rect(ctx, '#211a2d', x + 16, y + 8, 3, 1);
      rect(ctx, '#211a2d', x + 15, y + 9, 1, 5);
    }
  }

  function glow(ctx, x, y, radius, color, middle = 'transparent') {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(.45, middle);
    gradient.addColorStop(1, 'transparent');
    rect(ctx, gradient, x - radius, y - radius, radius * 2, radius * 2);
  }

  function pixelSprite(ctx, x, y, size, sprite, colors, face = 1) {
    ctx.save();
    ctx.translate(x, y);
    if (face < 0) {
      ctx.translate(sprite[0].length * size, 0);
      ctx.scale(-1, 1);
    }
    sprite.forEach((line, row) => {
      for (let col = 0; col < line.length; col++) {
        const color = colors[line[col]];
        if (color) rect(ctx, color, col * size, row * size, size, size);
      }
    });
    ctx.restore();
  }

  const adventurer = [
    '.....oooo......', '....oaaabo.....', '...oaLaaabo....', '..oaaLaabboo...', '..oaaaabbbbo...',
    '..oobbofoooo...', '...obfnfno.....', '...occffffo....', '..oCcccfFo.o...', '.oCCctttoooso..',
    '.oCCtcctoossso.', '.ocCctCto..o...', '..occooto......', '...otooto......', '...ooo.ooo.....',
  ];
  const adventurerColors = {
    o: '#1c1424', a: '#f2cc7a', b: '#ad7543', L: '#fff0ab', f: '#f3ba91', F: '#ffe0a5',
    n: '#302335', c: '#613c88', C: '#9866bf', t: '#453447', s: '#dcdaf0',
  };
  const ghost = [
    '.....oooo......', '....obbbbo.....', '...obgggbbo....', '..obgggggbbo...', '..ogggggggbo...',
    '..ognggnhgbo...', '..ogghggggbo...', '..obggggggbo...', '.obgbbgggbbbo..', '.obbbbggbbdbo..',
    '..obdbbbdbbo...', '...oo.ooo.oo...',
  ];
  const ghostColors = { o: '#241b32', b: '#64509c', g: '#967dcc', h: '#efd6ff', n: '#362347', d: '#493959' };

  function paintAdventurer(ctx, x, y, scale, facing) {
    rect(ctx, '#130f1cd0', x + scale * 3, y + scale * 14, scale * 10, scale * 2);
    pixelSprite(ctx, x, y, scale, adventurer, adventurerColors, facing);
  }

  function paintGhost(ctx, x, y, scale) {
    rect(ctx, '#110e1ac0', x + scale * 3, y + scale * 12, scale * 10, scale * 2);
    pixelSprite(ctx, x, y, scale, ghost, ghostColors);
  }

  function paintChest(ctx, x, y, rare, scale = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    glow(ctx, 16, 19, 22, rare ? '#d497ed69' : '#f5a64872', rare ? '#a767cf2c' : '#db8a272e');
    rect(ctx, '#170e1e', 3, 10, 26, 16);
    rect(ctx, '#170e1e', 6, 7, 20, 21);
    rect(ctx, rare ? '#91519c' : '#9a481e', 5, 11, 22, 14);
    rect(ctx, rare ? '#cd81df' : '#e59534', 5, 10, 22, 7);
    rect(ctx, rare ? '#f5bcfa' : '#ffcf63', 7, 8, 18, 3);
    rect(ctx, rare ? '#a661b6' : '#b96722', 7, 21, 18, 2);
    rect(ctx, rare ? '#dd9fe8' : '#efab3c', 6, 11, 2, 13);
    rect(ctx, rare ? '#dd9fe8' : '#efab3c', 24, 11, 2, 13);
    rect(ctx, '#331d32', 5, 16, 22, 2);
    rect(ctx, rare ? '#f9ddff' : '#ffe393', 14, 15, 5, 6);
    rect(ctx, '#622e41', 16, 17, 1, 2);
    if (rare) rect(ctx, '#fff3ff', 21, 5, 2, 2);
    ctx.restore();
  }

  function paintExit(ctx, x, y, open, scale = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    if (open) glow(ctx, 16, 18, 29, '#50efb85e', '#30c49729');
    rect(ctx, '#110d1b', 4, 9, 24, 21);
    rect(ctx, '#110d1b', 8, 5, 16, 8);
    rect(ctx, open ? '#3f8f79' : '#6d537f', 5, 9, 22, 19);
    rect(ctx, open ? '#78dcb1' : '#92799c', 8, 6, 16, 4);
    rect(ctx, open ? '#afdaba' : '#ae8bb3', 7, 10, 3, 16);
    rect(ctx, open ? '#273f50' : '#34253c', 11, 10, 10, 16);
    rect(ctx, open ? '#49bc9c' : '#372741', 22, 10, 3, 16);
    rect(ctx, open ? '#75eab8' : '#94809b', 7, 27, 18, 2);
    if (open) {
      rect(ctx, '#376e62', 12, 12, 8, 12);
      rect(ctx, '#9bffd4', 15, 13, 3, 9);
      rect(ctx, '#b8ffde', 13, 16, 7, 3);
    } else {
      rect(ctx, '#765b82', 12, 13, 2, 12);
      rect(ctx, '#765b82', 19, 13, 2, 12);
      rect(ctx, '#e1ba69', 14, 15, 5, 5);
      rect(ctx, '#4f344a', 16, 17, 1, 2);
    }
    ctx.restore();
  }

  function paintTrap(ctx, x, y) {
    rect(ctx, '#171021', x + 3, y + 10, 26, 15);
    rect(ctx, '#74374f', x + 4, y + 12, 24, 11);
    rect(ctx, '#a65061', x + 4, y + 23, 24, 2);
    for (const offset of [7, 14, 21]) {
      rect(ctx, '#f58b8a', x + offset + 1, y + 11, 2, 3);
      rect(ctx, '#f27780', x + offset, y + 14, 4, 4);
      rect(ctx, '#c95067', x + offset, y + 18, 5, 3);
    }
  }

  function makeSparks(cell, now, rare) {
    if (reducedMotion.matches) return;
    const [x, y] = cellOrigin(cell, map.size);
    for (let i = 0; i < 15; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 14 + Math.random() * 38;
      particles.push({
        x: x + 16, y: y + 16, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 18,
        at: now, life: 320 + Math.random() * 230, size: i % 3 + 1,
        color: rare && i % 3 === 0 ? '#f3b6ff' : (i % 2 === 0 ? '#ffdf81' : '#f5a743'),
      });
    }
  }

  function paintParticles(now) {
    particles = particles.filter((particle) => now - particle.at < particle.life);
    for (const particle of particles) {
      const elapsed = (now - particle.at) / 1000;
      context.globalAlpha = 1 - (now - particle.at) / particle.life;
      rect(context, particle.color, Math.round(particle.x + particle.dx * elapsed),
        Math.round(particle.y + particle.dy * elapsed + 70 * elapsed * elapsed), particle.size, particle.size);
    }
    context.globalAlpha = 1;
  }

  function paintCollapse(now) {
    const progress = Math.min(1, (now - collapseStarted) / COLLAPSE_DELAY);
    context.globalAlpha = progress * .78;
    rect(context, '#150b20', 0, 0, ui.board.width, ui.board.height);
    for (let i = 0; i < 43; i++) {
      const x = (noise(i, 16) / 96) * ui.board.width;
      const y = (noise(i, 29) / 96) * ui.board.height - 25 + progress * progress * 95;
      const size = 2 + noise(i, 31) % 7;
      rect(context, i % 5 === 0 ? '#ee9177' : '#7e506f', Math.round(x), Math.round(y), size, size);
    }
    context.globalAlpha = 1;
  }

  function paintBoard(now) {
    const damagedAgo = now - player.damagedAt;
    const collapsing = collapseStarted !== null && state === 'over' && !reducedMotion.matches;
    const shake = !reducedMotion.matches && (damagedAgo < 155 || collapsing);
    rect(context, '#140e1e', 0, 0, ui.board.width, ui.board.height);
    context.save();
    if (shake) context.translate(Math.round(Math.sin(now / 24) * 2), Math.round(Math.cos(now / 30) * 2));
    context.drawImage(terrain, 0, 0);
    for (const cell of traps) paintTrap(context, ...cellOrigin(cell, map.size));
    paintExit(context, ...cellOrigin(map.exit, map.size), chests.size < map.chests.length);
    for (const { cell, rare } of chests.values()) paintChest(context, ...cellOrigin(cell, map.size), rare);
    for (const cell of monsters) {
      const [x, y] = cellOrigin(cell, map.size);
      paintGhost(context, x + 1, y + 5, 2);
    }
    const [x, y] = cellOrigin(player.cell, map.size);
    if (now < player.invincibleUntil) rect(context, '#ff70834a', x + 2, y + 2, 28, 28);
    paintAdventurer(context, x + 1, y, 2, player.facing);
    paintParticles(now);
    context.restore();
    if (collapsing) paintCollapse(now);
  }

  function paintTitle() {
    const canvas = byId('title-art');
    const ctx = canvas.getContext('2d');
    const scene = [
      '##################', '######.......#####', '####...........###', '####.##...##...###',
      '###..............#', '##............##.#', '#...#............#', '#...#............#',
      '#........#.......#', '#.##...........#.#', '#......#.........#', '###.......##.....#',
      '#####............#', '##################',
    ];
    for (let y = 0; y < scene.length; y++) {
      for (let x = 0; x < scene[y].length; x++) {
        paintTile(ctx, x * TILE, y * TILE, x, y, scene[y][x] === '#', scene[y + 1]?.[x] === '#');
      }
    }

    const shade = ctx.createRadialGradient(336, 225, 82, 325, 225, 355);
    shade.addColorStop(0, '#110b1800');
    shade.addColorStop(.5, '#170f255c');
    shade.addColorStop(1, '#100b15f2');
    rect(ctx, shade, 0, 0, canvas.width, canvas.height);

    ctx.globalCompositeOperation = 'screen';
    glow(ctx, 375, 216, 192, '#d27b3e39', '#d8844218');
    glow(ctx, 437, 119, 104, '#4eb99b45', '#379e7c23');
    glow(ctx, 185, 180, 85, '#aa62cb42', '#9d58b421');
    ctx.globalCompositeOperation = 'source-over';

    paintExit(ctx, 405, 82, true, 1.65);
    paintChest(ctx, 349, 197, false, 1.55);
    paintChest(ctx, 458, 316, true, 1.1);
    paintTrap(ctx, 448, 224);
    paintTrap(ctx, 512, 258);
    paintAdventurer(ctx, 272, 216, 4, 1);
    paintGhost(ctx, 479, 173, 3);

    for (const [x, y] of [[218, 126], [518, 119], [211, 332]]) {
      glow(ctx, x, y, 45, '#ffa44c65', '#bd64232a');
      rect(ctx, '#311e35', x - 3, y - 1, 6, 15);
      rect(ctx, '#9b5845', x - 1, y + 3, 2, 9);
      rect(ctx, '#f18e46', x - 4, y - 5, 8, 7);
      rect(ctx, '#ffe48a', x - 2, y - 7, 4, 7);
    }

    for (let i = 0; i < 62; i++) {
      const x = 143 + noise(i, 121) * 4;
      const y = 43 + noise(i, 97) * 4;
      const size = i % 7 === 0 ? 3 : 1;
      rect(ctx, i % 4 === 0 ? '#ffd47dae' : '#a9819e70', x, y, size, size);
    }
    for (const [x, y] of [[380, 200], [403, 224], [355, 191], [439, 76], [472, 102], [367, 188]]) {
      const color = y < 130 ? '#99f6ce' : '#ffe6a4';
      rect(ctx, color, x - 3, y, 7, 1);
      rect(ctx, color, x, y - 3, 1, 7);
    }
  }

  updateSoundButton();
  paintTitle();
  showTitle();
})();
