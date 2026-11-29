(() => {
  'use strict';

  const DIRECTIONS = [[0, -1], [-1, 0], [0, 1], [1, 0]];
  const MOVE_INTERVAL = 115;
  const FLOOR_TIME = 10_000;
  const MAX_ATTEMPTS = 64;

  const difficulty = (floor) => {
    if (floor < 3) return { size: 7, walls: 4, chests: [1, 2], monsters: 0, traps: [0, 0], minRoute: 6, maxRoute: 16 };
    if (floor < 6) return { size: 9, walls: 10, chests: [2, 2], monsters: 1, traps: [1, 1], minRoute: 10, maxRoute: 24 };
    if (floor < 10) return { size: 11, walls: 19, chests: [2, 3], monsters: 2, traps: [2, 2], minRoute: 12, maxRoute: 30 };
    return { size: 11, walls: 23, chests: [3, 3], monsters: 3, traps: [3, 5], minRoute: 14, maxRoute: 36 };
  };

  function randomInt(min, max, random) {
    return min + Math.floor(random() * (max - min + 1));
  }

  function shuffle(items, random) {
    for (let i = items.length - 1; i > 0; i--) {
      const j = randomInt(0, i, random);
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  function createWalls(size) {
    return Array.from({ length: size * size }, (_, cell) => {
      const x = cell % size;
      const y = Math.floor(cell / size);
      return x === 0 || y === 0 || x === size - 1 || y === size - 1;
    });
  }

  function adjacent(cell, size) {
    const x = cell % size;
    const y = Math.floor(cell / size);
    return DIRECTIONS.map(([dx, dy]) => [x + dx, y + dy])
      .filter(([nx, ny]) => nx >= 0 && ny >= 0 && nx < size && ny < size)
      .map(([nx, ny]) => ny * size + nx);
  }

  function search(map, source, blocked = new Set()) {
    const distance = new Int16Array(map.walls.length).fill(-1);
    const parent = new Int16Array(map.walls.length).fill(-1);
    if (map.walls[source] !== false || blocked.has(source)) return { distance, parent };

    const queue = [source];
    distance[source] = 0;
    for (let i = 0; i < queue.length; i++) {
      const from = queue[i];
      for (const next of adjacent(from, map.size)) {
        if (map.walls[next] || blocked.has(next) || distance[next] >= 0) continue;
        distance[next] = distance[from] + 1;
        parent[next] = from;
        queue.push(next);
      }
    }
    return { distance, parent };
  }

  function chestRoutes(map) {
    const traps = new Set(map.traps);
    const fromStart = search(map, map.start, traps).distance;
    const fromExit = search(map, map.exit, traps).distance;
    return map.chests.map(({ cell }) => (
      fromStart[cell] < 0 || fromExit[cell] < 0 ? Infinity : fromStart[cell] + fromExit[cell]
    ));
  }

  function safeSpawnDistance(a, b, size) {
    return Math.abs(a % size - b % size) + Math.abs(Math.floor(a / size) - Math.floor(b / size)) > 2;
  }

  function attempt(floor, config, random) {
    const { size, walls: wallCount, minRoute, maxRoute } = config;
    const walls = createWalls(size);
    const interior = shuffle(walls.flatMap((wall, cell) => wall ? [] : [cell]), random);
    for (const cell of interior.slice(0, wallCount)) walls[cell] = true;

    const open = interior.slice(wallCount);
    const start = open[0];
    const map = { size, walls, start, exit: -1, chests: [], traps: [], monsters: [] };
    const fromStart = search(map, start);
    if (open.some((cell) => fromStart.distance[cell] < 0)) return null;

    map.exit = open.find((cell) => fromStart.distance[cell] >= minRoute && fromStart.distance[cell] <= maxRoute - 2);
    if (map.exit === undefined) return null;

    const fromExit = search(map, map.exit);
    const available = open.filter((cell) => cell !== start && cell !== map.exit);
    const routeLength = (cell) => fromStart.distance[cell] + fromExit.distance[cell];
    const eligible = available.filter((cell) => (
      fromStart.distance[cell] >= 2 && fromExit.distance[cell] >= 2 && routeLength(cell) <= maxRoute
    ));
    const firstChest = eligible[0];
    if (firstChest === undefined) return null;

    const chestCount = randomInt(...config.chests, random);
    const chests = [firstChest, ...available.filter((cell) => cell !== firstChest).slice(0, chestCount - 1)];
    map.chests = chests.map((cell) => ({ cell, rare: floor >= 3 && random() < 0.12 }));

    const safeCells = new Set(chests);
    for (const { parent } of [fromStart, fromExit]) {
      for (let cell = firstChest; cell >= 0; cell = parent[cell]) safeCells.add(cell);
    }
    const hazards = available.filter((cell) => !safeCells.has(cell) && safeSpawnDistance(start, cell, size));
    const trapCount = randomInt(...config.traps, random);
    if (hazards.length < trapCount + config.monsters) return null;
    map.traps = hazards.slice(0, trapCount);
    map.monsters = hazards.slice(trapCount, trapCount + config.monsters);

    const routes = chestRoutes(map);
    const shortest = Math.min(...routes);
    if (!routes.every(Number.isFinite) || shortest > maxRoute) return null;
    return map;
  }

  function fallback(config) {
    const { size } = config;
    const at = (x, y) => y * size + x;
    const walls = createWalls(size);
    for (let y = 2; y < size - 2; y += 2) {
      for (let x = 2; x < size - 2; x += 2) walls[at(x, y)] = true;
    }
    const chests = [at(1, size - 2), at(size - 2, 1), at(size - 2, 3)].slice(0, config.chests[0]);
    const hazards = walls.flatMap((wall, cell) => (
      !wall && cell % size >= 3 && cell % size < size - 2 && Math.floor(cell / size) >= 3 && Math.floor(cell / size) < size - 2
        ? [cell] : []
    ));
    const trapCount = config.traps[0];
    return {
      size, walls, start: at(1, 1), exit: at(size - 2, size - 2),
      chests: chests.map((cell) => ({ cell, rare: false })),
      traps: hazards.slice(0, trapCount),
      monsters: hazards.slice(trapCount, trapCount + config.monsters),
    };
  }

  function generate(floor, random = Math.random, maxAttempts = MAX_ATTEMPTS) {
    const config = difficulty(floor);
    for (let i = 0; i < maxAttempts; i++) {
      const map = attempt(floor, config, random);
      if (map) return map;
    }
    return fallback(config);
  }

  function dailyDate(timestamp) {
    return new Date(timestamp + 9 * 3_600_000).toISOString().slice(0, 10);
  }

  function dailyRandom(day, floor) {
    let seed = (Number(day.replaceAll('-', '')) ^ Math.imul(floor, 0x9e3779b1)) >>> 0;
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x1_0000_0000;
    };
  }

  const api = { DIRECTIONS, MOVE_INTERVAL, FLOOR_TIME, difficulty, adjacent, search, chestRoutes, generate, dailyDate, dailyRandom };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.Dungeon = api;
})();
