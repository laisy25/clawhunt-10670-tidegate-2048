/* TIDEGATE 2048 — pure rules.
 * 5x5 board, four inner sluice gates, deterministic spawn selection.
 * Original code for ClawHunt #10670. MIT licensed (see LICENSE).
 */
(function (global) {
  'use strict';

  const BOARD_SIZE = 5;
  const WIN_TILE = 2048;
  const SPAWN_TWO_RATE = 0.9;
  const UNDO_LIMIT = 3;
  const TIDE_INNER_START = 3;

  // Gate order is threshold order. G4 opens last, at 512.
  const GATES = [
    { id: 'G1', row: 1, col: 1, threshold: 64 },
    { id: 'G2', row: 1, col: 3, threshold: 128 },
    { id: 'G3', row: 3, col: 1, threshold: 256 },
    { id: 'G4', row: 3, col: 3, threshold: 512 },
  ];

  const DIRECTIONS = ['left', 'right', 'up', 'down'];

  function emptyBoard() {
    return Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(0));
  }

  function cloneBoard(board) {
    return board.map((row) => row.slice());
  }

  function gateIndexAt(row, col) {
    for (let i = 0; i < GATES.length; i += 1) {
      if (GATES[i].row === row && GATES[i].col === col) return i;
    }
    return -1;
  }

  function blockedMatrix(gateOpen) {
    const blocked = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(false));
    for (let i = 0; i < GATES.length; i += 1) {
      blocked[GATES[i].row][GATES[i].col] = !gateOpen[i];
    }
    return blocked;
  }

  /**
   * Slide and merge one line in move order.
   * `line` values are 0 for empty; `blocks` are true for closed gates.
   * Merges happen at most once per tile per move.
   */
  function slideLine(line, blocks) {
    const out = [];
    const merges = [];
    let gained = 0;
    let moved = false;
    let maxCreated = 0;
    let i = 0;

    while (i < line.length) {
      if (blocks[i]) {
        out.push(0);
        i += 1;
        continue;
      }

      let j = i;
      const segment = [];
      while (j < line.length && !blocks[j]) {
        segment.push(line[j]);
        j += 1;
      }

      const values = segment.filter((v) => v > 0);
      const merged = [];
      for (let k = 0; k < values.length; k += 1) {
        if (k + 1 < values.length && values[k] === values[k + 1]) {
          const v = values[k] * 2;
          merged.push(v);
          merges.push({ offset: i + merged.length - 1, value: v });
          gained += v;
          maxCreated = Math.max(maxCreated, v);
          k += 1;
        } else {
          merged.push(values[k]);
        }
      }
      while (merged.length < segment.length) merged.push(0);

      for (let k = 0; k < segment.length; k += 1) {
        if (segment[k] !== merged[k]) moved = true;
        out.push(merged[k]);
      }
      i = j;
    }

    return { line: out, merges, gained, moved, maxCreated };
  }

  /**
   * Resolve one move without spawning or opening gates.
   * Returns a fresh board plus merge events (row/col in board coordinates).
   */
  function applyMove(board, gateOpen, dir) {
    if (DIRECTIONS.indexOf(dir) < 0) throw new Error('Unknown direction: ' + dir);

    const blocked = blockedMatrix(gateOpen);
    const nextBoard = emptyBoard();
    const merges = [];
    let moved = false;
    let gained = 0;
    let maxCreated = 0;

    const horizontal = dir === 'left' || dir === 'right';
    const reverse = dir === 'right' || dir === 'down';

    for (let lineIndex = 0; lineIndex < BOARD_SIZE; lineIndex += 1) {
      let line;
      let blocks;
      if (horizontal) {
        line = board[lineIndex].slice();
        blocks = blocked[lineIndex].slice();
      } else {
        line = [];
        blocks = [];
        for (let r = 0; r < BOARD_SIZE; r += 1) {
          line.push(board[r][lineIndex]);
          blocks.push(blocked[r][lineIndex]);
        }
      }

      if (reverse) {
        line.reverse();
        blocks.reverse();
      }

      const result = slideLine(line, blocks);
      let outLine = result.line;
      let outMerges = result.merges;
      if (reverse) {
        outLine = outLine.slice().reverse();
        outMerges = outMerges.map((m) => ({
          offset: BOARD_SIZE - 1 - m.offset,
          value: m.value,
        }));
      }

      if (horizontal) {
        nextBoard[lineIndex] = outLine;
      } else {
        for (let r = 0; r < BOARD_SIZE; r += 1) {
          nextBoard[r][lineIndex] = outLine[r];
        }
      }

      for (let m = 0; m < outMerges.length; m += 1) {
        const event = outMerges[m];
        merges.push({
          row: horizontal ? lineIndex : event.offset,
          col: horizontal ? event.offset : lineIndex,
          value: event.value,
        });
      }

      moved = moved || result.moved;
      gained += result.gained;
      maxCreated = Math.max(maxCreated, result.maxCreated);
    }

    return { board: nextBoard, moved, gained, merges, maxCreated };
  }

  function openGates(gateOpen, maxCreated) {
    const next = gateOpen.slice();
    const opened = [];
    for (let i = 0; i < GATES.length; i += 1) {
      if (!next[i] && maxCreated >= GATES[i].threshold) {
        next[i] = true;
        opened.push(i);
      }
    }
    return { gateOpen: next, opened };
  }

  function tideLevel(gateOpen) {
    let count = 0;
    for (let i = 0; i < gateOpen.length; i += 1) if (gateOpen[i]) count += 1;
    return count;
  }

  function hasAnyMove(board, gateOpen) {
    for (let i = 0; i < DIRECTIONS.length; i += 1) {
      if (applyMove(board, gateOpen, DIRECTIONS[i]).moved) return true;
    }
    return false;
  }

  /**
   * Eligible spawn cells in row-major order. At tide 3+ the inner 3x3 is
   * preferred; if it has no empty cell, the whole playable board is used.
   */
  function eligibleCells(board, gateOpen) {
    const all = [];
    const inner = [];
    const tide = tideLevel(gateOpen);
    for (let r = 0; r < BOARD_SIZE; r += 1) {
      for (let c = 0; c < BOARD_SIZE; c += 1) {
        if (board[r][c] !== 0) continue;
        const gi = gateIndexAt(r, c);
        if (gi >= 0 && !gateOpen[gi]) continue;
        const cell = { row: r, col: c };
        all.push(cell);
        if (r >= 1 && r <= 3 && c >= 1 && c <= 3) inner.push(cell);
      }
    }
    if (tide >= TIDE_INNER_START && inner.length > 0) return inner;
    return all;
  }

  /** Consume exactly two RNG values: cell index, then 2/4 value. */
  function chooseSpawn(board, gateOpen, rng) {
    const cells = eligibleCells(board, gateOpen);
    if (cells.length === 0) return null;
    const index = Math.min(Math.floor(rng.next() * cells.length), cells.length - 1);
    const cell = cells[index];
    const value = rng.next() < SPAWN_TWO_RATE ? 2 : 4;
    return { row: cell.row, col: cell.col, value };
  }

  const api = {
    BOARD_SIZE,
    WIN_TILE,
    SPAWN_TWO_RATE,
    UNDO_LIMIT,
    TIDE_INNER_START,
    GATES,
    DIRECTIONS,
    emptyBoard,
    cloneBoard,
    gateIndexAt,
    blockedMatrix,
    slideLine,
    applyMove,
    openGates,
    tideLevel,
    hasAnyMove,
    eligibleCells,
    chooseSpawn,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.TidegateRules = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
