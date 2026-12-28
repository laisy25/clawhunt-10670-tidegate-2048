/* TIDEGATE 2048 — deterministic game state machine.
 * Original code for ClawHunt #10670. MIT licensed (see LICENSE).
 */
(function (global) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const RNG = isNode ? require('./rng.js') : global.TidegateRNG;
  const RULES = isNode ? require('./rules.js') : global.TidegateRules;

  const VERSION = 1;
  const MOVE_LETTERS = { left: 'L', right: 'R', up: 'U', down: 'D' };
  const LETTER_MOVES = { L: 'left', R: 'right', U: 'up', D: 'down' };

  function isBoard(value) {
    if (!Array.isArray(value) || value.length !== RULES.BOARD_SIZE) return false;
    for (let r = 0; r < RULES.BOARD_SIZE; r += 1) {
      if (!Array.isArray(value[r]) || value[r].length !== RULES.BOARD_SIZE) return false;
      for (let c = 0; c < RULES.BOARD_SIZE; c += 1) {
        if (typeof value[r][c] !== 'number' || value[r][c] < 0) return false;
      }
    }
    return true;
  }

  class Game {
    constructor(options = {}) {
      this.storage = options.storage || null;
      this.storageKey = options.storageKey || 'tidegate2048:v1:run';
      this.bestKey = options.bestKey || 'tidegate2048:v1:best';
      this.storageOk = true;
      this.persistingEnabled = options.autoPersist !== false;
      this.best = this.readBest();
      if (options.snapshot) {
        this.loadSerialized(options.snapshot);
      } else {
        this.newGame(options);
      }
    }

    readBest() {
      if (!this.storage) return 0;
      try {
        const raw = this.storage.getItem(this.bestKey);
        const value = raw == null ? 0 : parseInt(raw, 10);
        return Number.isFinite(value) && value > 0 ? value : 0;
      } catch (error) {
        this.storageOk = false;
        return 0;
      }
    }

    writeStorage(key, value) {
      if (!this.storage || !this.persistingEnabled) return false;
      try {
        this.storage.setItem(key, value);
        this.storageOk = true;
        return true;
      } catch (error) {
        this.storageOk = false;
        return false;
      }
    }

    persist() {
      if (!this.storage || !this.persistingEnabled) return false;
      this.writeStorage(this.bestKey, String(this.best));
      return this.writeStorage(this.storageKey, JSON.stringify(this.serialize()));
    }

    newGame(options = {}) {
      const mode = options.mode === 'daily' ? 'daily' : 'free';
      let seed = options.seed;
      if (seed == null) {
        seed = mode === 'daily'
          ? RNG.dailySeed(RNG.shanghaiDateString(options.date || new Date()))
          : RNG.randomSeed();
      }
      this.seed = RNG.parseSeed(seed);
      this.mode = mode;
      this.board = RULES.emptyBoard();
      this.gateOpen = RULES.GATES.map(() => false);
      this.score = 0;
      this.maxCreated = 0;
      this.won = false;
      this.gameOver = false;
      this.moveCount = 0;
      this.spawnCount = 0;
      this.moves = [];
      this.undoStack = [];
      this.rng = new RNG.Mulberry32(this.seed);
      this.spawn();
      this.spawn();
      this.checkGameOver();
      this.persist();
      return this;
    }

    captureCore() {
      return {
        board: RULES.cloneBoard(this.board),
        gateOpen: this.gateOpen.slice(),
        score: this.score,
        maxCreated: this.maxCreated,
        won: this.won,
        gameOver: this.gameOver,
        moveCount: this.moveCount,
        spawnCount: this.spawnCount,
        moves: this.moves.slice(),
        rngState: this.rng.state,
      };
    }

    restoreCore(core) {
      this.board = RULES.cloneBoard(core.board);
      this.gateOpen = core.gateOpen.slice();
      this.score = core.score;
      this.maxCreated = core.maxCreated;
      this.won = Boolean(core.won);
      this.gameOver = Boolean(core.gameOver);
      this.moveCount = core.moveCount;
      this.spawnCount = core.spawnCount || 0;
      this.moves = Array.isArray(core.moves) ? core.moves.slice() : [];
      this.rng = new RNG.Mulberry32(0);
      this.rng.state = core.rngState >>> 0;
    }

    serialize() {
      return {
        version: VERSION,
        seed: this.seed,
        mode: this.mode,
        best: this.best,
        ...this.captureCore(),
        undoStack: this.undoStack.map((entry) => ({
          ...entry,
          board: RULES.cloneBoard(entry.board),
          gateOpen: entry.gateOpen.slice(),
          moves: entry.moves.slice(),
        })),
      };
    }

    loadSerialized(data) {
      if (!data || data.version !== VERSION || !isBoard(data.board)) {
        throw new Error('Unsupported Tidegate snapshot');
      }
      if (!Array.isArray(data.gateOpen) || data.gateOpen.length !== RULES.GATES.length) {
        throw new Error('Snapshot gate state is invalid');
      }
      this.seed = (data.seed >>> 0);
      this.mode = data.mode === 'daily' ? 'daily' : 'free';
      this.best = Math.max(this.best || 0, Number(data.best) || 0);
      this.restoreCore(data);
      this.undoStack = Array.isArray(data.undoStack)
        ? data.undoStack.filter((entry) => entry && isBoard(entry.board)).map((entry) => ({
            board: RULES.cloneBoard(entry.board),
            gateOpen: entry.gateOpen.slice(),
            score: entry.score,
            maxCreated: entry.maxCreated,
            won: Boolean(entry.won),
            gameOver: Boolean(entry.gameOver),
            moveCount: entry.moveCount,
            spawnCount: entry.spawnCount || 0,
            moves: Array.isArray(entry.moves) ? entry.moves.slice() : [],
            rngState: entry.rngState >>> 0,
          }))
        : [];
      while (this.undoStack.length > RULES.UNDO_LIMIT) this.undoStack.shift();
      return this;
    }

    spawn() {
      const spawn = RULES.chooseSpawn(this.board, this.gateOpen, this.rng);
      if (!spawn) return null;
      this.board[spawn.row][spawn.col] = spawn.value;
      this.spawnCount += 1;
      return spawn;
    }

    checkGameOver() {
      if (!this.won && !RULES.hasAnyMove(this.board, this.gateOpen)) {
        this.gameOver = true;
      }
    }

    move(dir) {
      if (this.won) return { moved: false, reason: 'won' };
      if (this.gameOver) return { moved: false, reason: 'gameover' };

      const result = RULES.applyMove(this.board, this.gateOpen, dir);
      if (!result.moved) return { moved: false, reason: 'noop' };

      const undoEntry = this.captureCore();
      this.board = result.board;
      this.score += result.gained;
      this.maxCreated = Math.max(this.maxCreated, result.maxCreated);
      this.moveCount += 1;
      this.moves.push(dir);

      const gates = RULES.openGates(this.gateOpen, this.maxCreated);
      this.gateOpen = gates.gateOpen;

      let spawned = null;
      if (this.maxCreated >= RULES.WIN_TILE) {
        this.won = true;
      } else {
        spawned = this.spawn();
        if (!spawned) this.gameOver = true;
      }

      if (!this.won) this.checkGameOver();
      this.undoStack.push(undoEntry);
      while (this.undoStack.length > RULES.UNDO_LIMIT) this.undoStack.shift();

      if (this.score > this.best) this.best = this.score;
      this.persist();

      return {
        moved: true,
        dir,
        merges: result.merges,
        gained: result.gained,
        opened: gates.opened,
        spawned,
        won: this.won,
        gameOver: this.gameOver,
      };
    }

    canUndo() {
      return !this.won && this.undoStack.length > 0;
    }

    undo() {
      if (this.won) return false;
      if (this.undoStack.length === 0) return false;
      const entry = this.undoStack.pop();
      this.restoreCore(entry);
      this.persist();
      return true;
    }

    tideLevel() {
      return RULES.tideLevel(this.gateOpen);
    }

    maxTile() {
      let max = 0;
      for (let r = 0; r < RULES.BOARD_SIZE; r += 1) {
        for (let c = 0; c < RULES.BOARD_SIZE; c += 1) {
          if (this.board[r][c] > max) max = this.board[r][c];
        }
      }
      return max;
    }

    getReplayCode() {
      return 'TG1-' + this.seed.toString(36) + '-' + this.moves.map((d) => MOVE_LETTERS[d]).join('');
    }

    static fromReplay(code, options = {}) {
      const match = /^TG1-([0-9a-z]+)-([UDLR]*)$/i.exec(String(code).trim());
      if (!match) throw new Error('Invalid replay code');
      const seed = parseInt(match[1], 36) >>> 0;
      const game = new Game({
        ...options,
        seed,
        mode: options.mode || 'free',
        autoPersist: false,
      });
      const letters = match[2].toUpperCase();
      for (let i = 0; i < letters.length; i += 1) {
        const dir = LETTER_MOVES[letters[i]];
        if (!dir) throw new Error('Invalid replay move');
        const result = game.move(dir);
        if (!result.moved) {
          throw new Error('Replay diverged at move ' + (i + 1));
        }
      }
      game.persistingEnabled = true;
      game.persist();
      return game;
    }

    static fromSerialized(data, options = {}) {
      return new Game({ ...options, snapshot: data });
    }
  }

  const api = { Game, VERSION };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.TidegateEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
