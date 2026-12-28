'use strict';

/*
 * Emit deterministic vectors from the JavaScript reference engine.
 * The independent Python oracle (tools/oracle.py) recomputes these values
 * from the inputs and compares them. Run: node tools/vector_dump.js
 */
const RNG = require('../src/rng.js');
const RULES = require('../src/rules.js');
const { Game } = require('../src/engine.js');

const letters = { L: 'left', R: 'right', U: 'up', D: 'down' };

function boardFrom(rows) {
  return rows.map((row) => row.slice());
}

function moveCase(board, gateOpen, dir) {
  const result = RULES.applyMove(board, gateOpen, dir);
  return {
    board,
    gateOpen,
    dir,
    out: {
      board: result.board,
      moved: result.moved,
      gained: result.gained,
      merges: result.merges,
      maxCreated: result.maxCreated,
    },
  };
}

function spawnCase(board, gateOpen, seed) {
  const rng = new RNG.Mulberry32(seed);
  const spawn = RULES.chooseSpawn(board, gateOpen, rng);
  return { board, gateOpen, seed, spawn, rngState: rng.state };
}

const rngCases = [0, 1, 2, 123456, 0xdeadbeef, 20261229].map((seed) => {
  const rng = new RNG.Mulberry32(seed);
  const values = [];
  for (let i = 0; i < 8; i += 1) values.push(rng.next());
  return { seed, values, state: rng.state };
});

const gameCases = [0, 1, 2, 3, 12345, 0xdeadbeef, 0x12345678].map((seed) => {
  const sequence = 'LURD'.repeat(30);
  const game = new Game({ seed, storage: null });
  const initialBoard = RULES.cloneBoard(game.board);
  const initialRngState = game.rng.state;
  const accepted = [];
  for (const letter of sequence) {
    if (game.won || game.gameOver) break;
    const result = game.move(letters[letter]);
    if (result.moved) accepted.push(letter);
  }
  return {
    seed,
    sequence,
    initialBoard,
    initialRngState,
    acceptedMoves: accepted.join(''),
    final: {
      board: game.board,
      gateOpen: game.gateOpen,
      score: game.score,
      maxCreated: game.maxCreated,
      rngState: game.rng.state,
      won: game.won,
      gameOver: game.gameOver,
      moveCount: game.moveCount,
      spawnCount: game.spawnCount,
      moves: game.moves.join('|'),
    },
  };
});

const empty = RULES.emptyBoard();
const row0 = boardFrom([
  [2, 2, 4, 0, 0],
  [0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0],
]);

const moveCases = [];
for (const dir of RULES.DIRECTIONS) {
  moveCases.push(moveCase(row0, [false, false, false, false], dir));
  moveCases.push(moveCase(row0, [true, true, true, true], dir));
}

const gateRow = boardFrom([
  [0, 0, 0, 0, 0],
  [2, 0, 2, 0, 0],
  [0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0],
]);
for (const dir of ['left', 'right']) {
  moveCases.push(moveCase(gateRow, [false, false, false, false], dir));
  moveCases.push(moveCase(gateRow, [true, false, false, false], dir));
  moveCases.push(moveCase(gateRow, [true, false, true, false], dir));
}

const noGateRow = boardFrom([
  [2, 2, 2, 2, 0],
  [0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0],
]);
for (const dir of ['left', 'right']) moveCases.push(moveCase(noGateRow, [false, false, false, false], dir));

const column = RULES.emptyBoard();
column[0][1] = 2;
column[2][1] = 4;
column[4][1] = 4;
for (const dir of ['up', 'down']) {
  moveCases.push(moveCase(column, [false, false, false, false], dir));
  moveCases.push(moveCase(column, [true, false, true, false], dir));
}

const innerFull = RULES.emptyBoard();
for (let r = 1; r <= 3; r += 1) {
  for (let c = 1; c <= 3; c += 1) {
    if (r === 3 && c === 3) continue;
    innerFull[r][c] = 2;
  }
}

const spawnCases = [];
for (const seed of [0, 1, 2, 3, 20261229]) {
  spawnCases.push(spawnCase(empty, [false, false, false, false], seed));
  spawnCases.push(spawnCase(empty, [true, true, true, false], seed));
  spawnCases.push(spawnCase(innerFull, [true, true, true, false], seed));
}

const dailyCases = ['2026-12-29', '2026-12-30', '2027-01-01', '1999-12-31'].map((date) => ({
  date,
  seed: RNG.dailySeed(date),
}));

const output = {
  rngCases,
  gameCases,
  moveCases,
  spawnCases,
  dailyCases,
  constants: {
    boardSize: RULES.BOARD_SIZE,
    winTile: RULES.WIN_TILE,
    gates: RULES.GATES,
    undoLimit: RULES.UNDO_LIMIT,
  },
};

process.stdout.write(JSON.stringify(output));
