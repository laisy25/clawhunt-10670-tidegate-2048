'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const RNG = require('../src/rng.js');
const RULES = require('../src/rules.js');
const { Game } = require('../src/engine.js');

const DIRECTIONS = ['left', 'right', 'up', 'down'];

function snapshot(overrides = {}) {
  return {
    version: 1,
    seed: 7,
    mode: 'free',
    best: 0,
    board: RULES.emptyBoard(),
    gateOpen: [false, false, false, false],
    score: 0,
    maxCreated: 0,
    won: false,
    gameOver: false,
    moveCount: 0,
    spawnCount: 0,
    moves: [],
    rngState: 7,
    undoStack: [],
    ...overrides,
  };
}

function gameFrom(overrides = {}) {
  return Game.fromSerialized(snapshot(overrides), { storage: null });
}

function fakeRng(values) {
  let index = 0;
  return {
    next() {
      const value = values[index];
      index += 1;
      return value;
    },
  };
}

function checkerboard() {
  const board = RULES.emptyBoard();
  for (let r = 0; r < RULES.BOARD_SIZE; r += 1) {
    for (let c = 0; c < RULES.BOARD_SIZE; c += 1) {
      board[r][c] = (r + c) % 2 === 0 ? 2 : 4;
    }
  }
  return board;
}

test('RNG: Mulberry32 known first values', () => {
  assert.equal(new RNG.Mulberry32(0).next(), 0.26642920868471265);
  assert.equal(new RNG.Mulberry32(1).next(), 0.6270739405881613);
});

test('RNG: Mulberry32 is reproducible and state-restorable', () => {
  const a = new RNG.Mulberry32(20261229);
  const expected = [a.next(), a.next(), a.next()];
  const b = new RNG.Mulberry32(20261229);
  assert.deepEqual([b.next(), b.next(), b.next()], expected);

  const d = new RNG.Mulberry32(20261229);
  d.next();
  d.next();
  const stateBeforeThird = d.state;
  const third = d.next();
  const restored = new RNG.Mulberry32(0);
  restored.state = stateBeforeThird;
  assert.equal(restored.next(), third);
});

test('RNG: daily seeds are stable and use Asia/Shanghai date', () => {
  assert.equal(RNG.dailySeed('2026-12-29'), RNG.dailySeed('2026-12-29'));
  assert.notEqual(RNG.dailySeed('2026-12-29'), RNG.dailySeed('2026-12-30'));
  assert.equal(RNG.shanghaiDateString(new Date('2026-12-28T15:59:59Z')), '2026-12-28');
  assert.equal(RNG.shanghaiDateString(new Date('2026-12-28T16:00:00Z')), '2026-12-29');
  assert.equal(RNG.parseSeed('0x12345678'), 0x12345678);
  assert.equal(RNG.parseSeed('305419896'), 0x12345678);
  assert.equal(RNG.hexSeed(0x12345678), '0x12345678');
});

test('slideLine: single merge per tile and standard edge cases', () => {
  assert.deepEqual(RULES.slideLine([2, 2, 2, 2], [false, false, false, false]).line, [4, 4, 0, 0]);
  assert.deepEqual(RULES.slideLine([4, 2, 2, 0], [false, false, false, false]).line, [4, 4, 0, 0]);
  assert.deepEqual(RULES.slideLine([2, 2, 4, 0], [false, false, false, false]).line, [4, 4, 0, 0]);
  assert.deepEqual(RULES.slideLine([4, 4, 8, 0], [false, false, false, false]).line, [8, 8, 0, 0]);
  assert.deepEqual(RULES.slideLine([2, 4, 2, 4], [false, false, false, false]).line, [2, 4, 2, 4]);
  assert.deepEqual(RULES.slideLine([0, 2, 0, 2], [false, false, false, false]).line, [4, 0, 0, 0]);
});

test('slideLine: blocked cells split a line into independent segments', () => {
  const result = RULES.slideLine([2, 2, 0, 2, 2], [false, false, true, false, false]);
  assert.deepEqual(result.line, [4, 0, 0, 4, 0]);
  assert.equal(result.gained, 8);
  assert.equal(result.moved, true);
});

test('slideLine: merge events report output offsets and gained score', () => {
  const result = RULES.slideLine([2, 2, 2, 2, 0], [false, false, false, false, false]);
  assert.deepEqual(result.merges, [
    { offset: 0, value: 4 },
    { offset: 1, value: 4 },
  ]);
  assert.equal(result.gained, 8);
  assert.equal(result.maxCreated, 4);
});

test('applyMove: rows and columns in all four directions', () => {
  const board = RULES.emptyBoard();
  board[0] = [2, 2, 4, 0, 0];
  const left = RULES.applyMove(board, [false, false, false, false], 'left');
  assert.deepEqual(left.board[0], [4, 4, 0, 0, 0]);
  assert.deepEqual(left.merges, [{ row: 0, col: 0, value: 4 }]);
  assert.equal(left.gained, 4);

  const right = RULES.applyMove(board, [false, false, false, false], 'right');
  assert.deepEqual(right.board[0], [0, 0, 0, 4, 4]);
  assert.deepEqual(right.merges, [{ row: 0, col: 3, value: 4 }]);

  const vertical = RULES.emptyBoard();
  vertical[0][2] = 2;
  vertical[1][2] = 2;
  vertical[2][2] = 4;
  const up = RULES.applyMove(vertical, [false, false, false, false], 'up');
  assert.deepEqual(up.board.map((row) => row[2]), [4, 4, 0, 0, 0]);
  const down = RULES.applyMove(vertical, [false, false, false, false], 'down');
  assert.deepEqual(down.board.map((row) => row[2]), [0, 0, 0, 4, 4]);
});

test('applyMove: closed gates block movement and merging across the gate', () => {
  const board = RULES.emptyBoard();
  board[1] = [0, 0, 2, 0, 0];
  board[1][1] = 0; // closed gate cell must stay empty
  const closed = RULES.applyMove(board, [false, false, false, false], 'left');
  assert.equal(closed.moved, false);
  assert.deepEqual(closed.board, board);

  const openFirst = RULES.applyMove(board, [true, false, false, false], 'left');
  assert.equal(openFirst.moved, true);
  assert.deepEqual(openFirst.board[1], [2, 0, 0, 0, 0]);
});

test('applyMove: a tile cannot cross a gate but can merge inside its segment', () => {
  const board = RULES.emptyBoard();
  board[1] = [2, 0, 2, 0, 0];
  const blocked = RULES.applyMove(board, [false, false, false, false], 'left');
  assert.equal(blocked.moved, false);
  const opened = RULES.applyMove(board, [true, false, false, false], 'left');
  assert.deepEqual(opened.board[1], [4, 0, 0, 0, 0]);
  assert.deepEqual(opened.merges, [{ row: 1, col: 0, value: 4 }]);
});

test('eligible cells: row-major order, closed gates excluded, tide 3 prefers the inner 3x3', () => {
  const board = RULES.emptyBoard();
  const closed = [false, false, false, false];
  const all = RULES.eligibleCells(board, closed);
  assert.equal(all.length, 21);
  assert.deepEqual(all[0], { row: 0, col: 0 });
  assert.deepEqual(all[1], { row: 0, col: 1 });
  assert.equal(all.some((cell) => RULES.gateIndexAt(cell.row, cell.col) >= 0), false);

  const tideThree = [true, true, true, false];
  const inner = RULES.eligibleCells(board, tideThree);
  assert.equal(inner.length, 8);
  assert.deepEqual(inner[0], { row: 1, col: 1 });
  assert.equal(inner.some((cell) => cell.row === 0 || cell.row === 4 || cell.col === 0 || cell.col === 4), false);
  assert.equal(inner.some((cell) => cell.row === 3 && cell.col === 3), false);
});

test('eligible cells: tide restriction falls back when the inner 3x3 is full', () => {
  const board = RULES.emptyBoard();
  for (let r = 1; r <= 3; r += 1) {
    for (let c = 1; c <= 3; c += 1) {
      if (r === 3 && c === 3) continue;
      board[r][c] = 2;
    }
  }
  const cells = RULES.eligibleCells(board, [true, true, true, false]);
  assert.equal(cells.length, 16);
  assert.equal(cells.some((cell) => cell.row >= 1 && cell.row <= 3 && cell.col >= 1 && cell.col <= 3), false);
});

test('chooseSpawn: consumes cell index then value, and respects 90/10 values', () => {
  const board = RULES.emptyBoard();
  const closed = [false, false, false, false];

  const first = RULES.chooseSpawn(board, closed, fakeRng([0, 0.95]));
  assert.deepEqual(first, { row: 0, col: 0, value: 4 });

  const second = RULES.chooseSpawn(board, closed, fakeRng([0.5, 0.1]));
  assert.deepEqual(second, { row: 2, col: 2, value: 2 });

  const low = RULES.chooseSpawn(board, closed, fakeRng([0, 0.899999]));
  assert.equal(low.value, 2);
  const high = RULES.chooseSpawn(board, closed, fakeRng([0, 0.9]));
  assert.equal(high.value, 4);
});

test('chooseSpawn: at tide 3 the inner 3x3 is used when available', () => {
  const board = RULES.emptyBoard();
  const spawn = RULES.chooseSpawn(board, [true, true, true, false], fakeRng([0, 0.2]));
  assert.deepEqual(spawn, { row: 1, col: 1, value: 2 });
});

test('Game: initial state is deterministic for a seed and never places tiles on gates', () => {
  const a = new Game({ seed: 123456, storage: null });
  const b = new Game({ seed: 123456, storage: null });
  assert.deepEqual(a.board, b.board);
  assert.equal(a.rng.state, b.rng.state);
  assert.equal(a.score, 0);
  assert.equal(a.spawnCount, 2);
  assert.deepEqual(a.gateOpen, [false, false, false, false]);
  for (let r = 0; r < 5; r += 1) {
    for (let c = 0; c < 5; c += 1) {
      const gi = RULES.gateIndexAt(r, c);
      if (a.board[r][c] > 0) {
        assert.equal(gi >= 0, false);
        assert.equal(a.board[r][c] === 2 || a.board[r][c] === 4, true);
      }
    }
  }
});

test('Game: invalid move consumes no RNG, no score and no undo entry', () => {
  const board = RULES.emptyBoard();
  board[0][0] = 2;
  const game = gameFrom({ board, rngState: 42 });
  const beforeRng = game.rng.state;
  const beforeBoard = RULES.cloneBoard(game.board);
  const result = game.move('left');
  assert.equal(result.moved, false);
  assert.equal(result.reason, 'noop');
  assert.equal(game.rng.state, beforeRng);
  assert.deepEqual(game.board, beforeBoard);
  assert.equal(game.score, 0);
  assert.equal(game.moves.length, 0);
  assert.equal(game.undoStack.length, 0);
});

test('Game: gate opens after its threshold is created and tide level follows', () => {
  const board = RULES.emptyBoard();
  board[0] = [32, 32, 0, 0, 0];
  const game = gameFrom({ board });
  const result = game.move('left');
  assert.equal(result.moved, true);
  assert.equal(game.maxCreated, 64);
  assert.deepEqual(game.gateOpen, [true, false, false, false]);
  assert.equal(result.opened.includes(0), true);
  assert.equal(game.tideLevel(), 1);
  assert.equal(game.score, 64);
});

test('Game: a 128 creation opens any still-closed lower gates too', () => {
  const board = RULES.emptyBoard();
  board[0] = [64, 64, 0, 0, 0];
  const game = gameFrom({ board });
  const result = game.move('left');
  assert.equal(result.moved, true);
  assert.equal(game.maxCreated, 128);
  assert.deepEqual(game.gateOpen, [true, true, false, false]);
  assert.deepEqual(result.opened, [0, 1]);
});

test('Game: 512 opens all four gates and moves to tide 4', () => {
  const board = RULES.emptyBoard();
  board[0] = [256, 256, 0, 0, 0];
  const game = gameFrom({ board });
  const result = game.move('left');
  assert.equal(result.moved, true);
  assert.equal(game.maxCreated, 512);
  assert.deepEqual(game.gateOpen, [true, true, true, true]);
  assert.deepEqual(result.opened, [0, 1, 2, 3]);
  assert.equal(game.tideLevel(), 4);
  assert.equal(result.spawned.row >= 1 && result.spawned.row <= 3 && result.spawned.col >= 1 && result.spawned.col <= 3, true);
});

test('Game: winning creates 2048, stops spawning and seals undo', () => {
  const board = RULES.emptyBoard();
  board[0] = [1024, 1024, 0, 0, 0];
  const game = gameFrom({ board, gateOpen: [true, true, true, true], maxCreated: 1024, score: 0, spawnCount: 3 });
  const spawnedBefore = game.spawnCount;
  const result = game.move('left');
  assert.equal(result.moved, true);
  assert.equal(result.won, true);
  assert.equal(game.won, true);
  assert.equal(game.gameOver, false);
  assert.equal(game.board[0][0], 2048);
  assert.equal(game.score, 2048);
  assert.equal(game.spawnCount, spawnedBefore);
  assert.equal(game.canUndo(), false);
  assert.equal(game.undo(), false);
});

test('Game: presence of 2048 without a merge does not trigger a win', () => {
  const board = RULES.emptyBoard();
  board[0][0] = 2048;
  const game = gameFrom({ board, gateOpen: [true, true, true, true] });
  const result = game.move('right');
  assert.equal(result.moved, true);
  assert.equal(game.won, false);
  assert.equal(game.maxCreated, 0);
});

test('Game: undo restores score, gates, RNG and redo reproduces the same spawn', () => {
  const game = new Game({ seed: 2026, storage: null });
  let moved = null;
  for (let i = 0; i < DIRECTIONS.length && !moved; i += 1) {
    const result = game.move(DIRECTIONS[i]);
    if (result.moved) moved = result;
  }
  assert.ok(moved);
  const after = {
    board: RULES.cloneBoard(game.board),
    score: game.score,
    gateOpen: game.gateOpen.slice(),
    maxCreated: game.maxCreated,
    rngState: game.rng.state,
    moves: game.moves.slice(),
  };
  assert.equal(game.undo(), true);
  assert.equal(game.moves.length, after.moves.length - 1);
  const redo = game.move(after.moves[after.moves.length - 1]);
  assert.equal(redo.moved, true);
  assert.deepEqual(game.board, after.board);
  assert.equal(game.score, after.score);
  assert.deepEqual(game.gateOpen, after.gateOpen);
  assert.equal(game.maxCreated, after.maxCreated);
  assert.equal(game.rng.state, after.rngState);
});

test('Game: undo stack is capped at three and undo after game over is allowed', () => {
  const game = new Game({ seed: 11, storage: null });
  let accepted = 0;
  let guard = 0;
  while (accepted < 4 && guard < 50) {
    guard += 1;
    const dir = DIRECTIONS[guard % DIRECTIONS.length];
    const result = game.move(dir);
    if (result.moved) accepted += 1;
    if (game.won || game.gameOver) break;
  }
  assert.equal(accepted, 4);
  assert.equal(game.undoStack.length, 3);
  assert.equal(game.undo(), true);
  assert.equal(game.undo(), true);
  assert.equal(game.undo(), true);
  assert.equal(game.undo(), false);

  const previous = {
    board: RULES.emptyBoard(),
    gateOpen: [false, false, false, false],
    score: 0,
    maxCreated: 0,
    won: false,
    gameOver: false,
    moveCount: 0,
    spawnCount: 0,
    moves: [],
    rngState: 5,
  };
  previous.board[0][0] = 2;
  previous.board[0][1] = 2;
  const ended = gameFrom({
    board: checkerboard(),
    gateOpen: [true, true, true, true],
    gameOver: true,
    undoStack: [previous],
  });
  assert.equal(ended.canUndo(), true);
  assert.equal(ended.undo(), true);
  assert.deepEqual(ended.board, previous.board);
  assert.equal(ended.gameOver, false);
});

test('Game: full checkerboard with open gates has no moves', () => {
  assert.equal(RULES.hasAnyMove(checkerboard(), [true, true, true, true]), false);
  const game = gameFrom({ board: checkerboard(), gateOpen: [true, true, true, true] });
  game.checkGameOver();
  assert.equal(game.gameOver, true);
});

test('Game: serialization round-trip preserves every live state field', () => {
  const game = new Game({ seed: 98765, storage: null });
  for (let i = 0; i < 20; i += 1) {
    const dir = DIRECTIONS[i % DIRECTIONS.length];
    const result = game.move(dir);
    if (game.won || game.gameOver) break;
    if (!result.moved && i > 12) break;
  }
  const restored = Game.fromSerialized(JSON.parse(JSON.stringify(game.serialize())), { storage: null });
  assert.deepEqual(restored.board, game.board);
  assert.equal(restored.score, game.score);
  assert.deepEqual(restored.gateOpen, game.gateOpen);
  assert.equal(restored.maxCreated, game.maxCreated);
  assert.equal(restored.rng.state, game.rng.state);
  assert.deepEqual(restored.moves, game.moves);
  assert.equal(restored.undoStack.length, game.undoStack.length);

  const a = game.move(DIRECTIONS[0]);
  const b = restored.move(DIRECTIONS[0]);
  assert.equal(a.moved, b.moved);
  if (a.moved) {
    assert.deepEqual(restored.board, game.board);
    assert.equal(restored.rng.state, game.rng.state);
  }
});

test('Game: replay code reproduces a state, including after undo', () => {
  const game = new Game({ seed: 314159, storage: null });
  for (let i = 0; i < 12; i += 1) {
    const dir = DIRECTIONS[i % DIRECTIONS.length];
    game.move(dir);
    if (game.won || game.gameOver) break;
  }
  const code = game.getReplayCode();
  const replay = Game.fromReplay(code, { storage: null });
  assert.deepEqual(replay.board, game.board);
  assert.equal(replay.score, game.score);
  assert.deepEqual(replay.gateOpen, game.gateOpen);
  assert.equal(replay.rng.state, game.rng.state);
  assert.equal(replay.maxCreated, game.maxCreated);

  if (game.undo()) {
    const codeAfterUndo = game.getReplayCode();
    const replayAfterUndo = Game.fromReplay(codeAfterUndo, { storage: null });
    assert.deepEqual(replayAfterUndo.board, game.board);
    assert.equal(replayAfterUndo.score, game.score);
    assert.equal(replayAfterUndo.rng.state, game.rng.state);
    assert.notEqual(codeAfterUndo, code);
  }

  assert.throws(() => Game.fromReplay('TG1-not-a-code', { storage: null }));
  assert.throws(() => Game.fromReplay('TG1-1-XXXX', { storage: null }));
});

test('Game: best score survives undo and new games', () => {
  const board = RULES.emptyBoard();
  board[0] = [2, 2, 2, 2, 0];
  const game = gameFrom({ board });
  game.move('left');
  assert.equal(game.score, 8);
  assert.equal(game.best, 8);
  game.undo();
  assert.equal(game.score, 0);
  assert.equal(game.best, 8);
  game.newGame({ seed: 1 });
  assert.equal(game.best, 8);
});
