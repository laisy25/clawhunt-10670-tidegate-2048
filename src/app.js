/* TIDEGATE 2048 — browser UI.
 * Original code for ClawHunt #10670. MIT licensed (see LICENSE).
 */
(function () {
  'use strict';

  const RNG = window.TidegateRNG;
  const RULES = window.TidegateRules;
  const { Game } = window.TidegateEngine;

  const STORAGE_KEY = 'tidegate2048:v1:run';
  const BEST_KEY = 'tidegate2048:v1:best';
  const numberFormat = new Intl.NumberFormat('en-US');

  const board = document.getElementById('board');
  const boardWrap = document.getElementById('boardWrap');
  const scoreEl = document.getElementById('score');
  const bestEl = document.getElementById('best');
  const tideEl = document.getElementById('tide');
  const maxTileEl = document.getElementById('maxTile');
  const seedLabel = document.getElementById('seedLabel');
  const modeLabel = document.getElementById('modeLabel');
  const undoBtn = document.getElementById('undoBtn');
  const newBtn = document.getElementById('newBtn');
  const dailyBtn = document.getElementById('dailyBtn');
  const seedCopy = document.getElementById('seedCopy');
  const tideHint = document.getElementById('tideHint');
  const tideMeter = document.getElementById('tideMeter');
  const gateList = document.getElementById('gateList');
  const overlay = document.getElementById('overlay');
  const overlayEyebrow = document.getElementById('overlayEyebrow');
  const overlayTitle = document.getElementById('overlayTitle');
  const overlayText = document.getElementById('overlayText');
  const overlayPrimary = document.getElementById('overlayPrimary');
  const overlaySecondary = document.getElementById('overlaySecondary');
  const liveRegion = document.getElementById('liveRegion');
  const storageNote = document.getElementById('storageNote');
  const replayLabel = document.getElementById('replayLabel');
  const copyReplayBtn = document.getElementById('copyReplayBtn');
  const replayInput = document.getElementById('replayInput');
  const loadReplayBtn = document.getElementById('loadReplayBtn');
  const replayError = document.getElementById('replayError');

  const cells = [];
  let game = null;
  let storage = null;
  let announceSequence = 0;
  let pointerStart = null;

  function safeStorage() {
    try {
      const candidate = window.localStorage;
      const probe = 'tidegate2048:probe';
      candidate.setItem(probe, '1');
      candidate.removeItem(probe);
      return candidate;
    } catch (error) {
      return null;
    }
  }

  function readSavedGame(storageObject) {
    if (!storageObject) return null;
    try {
      const raw = storageObject.getItem(STORAGE_KEY);
      if (!raw) return null;
      return Game.fromSerialized(JSON.parse(raw), { storage: storageObject });
    } catch (error) {
      return null;
    }
  }

  function announce(message) {
    announceSequence += 1;
    const sequence = announceSequence;
    liveRegion.textContent = '';
    window.setTimeout(() => {
      if (sequence === announceSequence) liveRegion.textContent = message;
    }, 30);
  }

  function createBoard() {
    board.setAttribute('aria-rowcount', String(RULES.BOARD_SIZE));
    board.setAttribute('aria-colcount', String(RULES.BOARD_SIZE));
    for (let r = 0; r < RULES.BOARD_SIZE; r += 1) {
      const row = [];
      for (let c = 0; c < RULES.BOARD_SIZE; c += 1) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.setAttribute('role', 'gridcell');
        cell.setAttribute('aria-rowindex', String(r + 1));
        cell.setAttribute('aria-colindex', String(c + 1));
        board.appendChild(cell);
        row.push(cell);
      }
      cells.push(row);
    }
  }

  function cellLabel(r, c, gateIndex, value) {
    const position = '第 ' + (r + 1) + ' 行第 ' + (c + 1) + ' 列';
    if (gateIndex >= 0 && !game.gateOpen[gateIndex]) {
      return position + '，闸门 ' + RULES.GATES[gateIndex].threshold + '，未开启';
    }
    if (value > 0) return position + '，数字 ' + value;
    return position + '，空';
  }

  function makeGate(gate) {
    const element = document.createElement('div');
    element.className = 'gate';
    element.setAttribute('aria-hidden', 'true');
    const number = document.createElement('span');
    number.className = 'gate__num';
    number.textContent = String(gate.threshold);
    const caption = document.createElement('span');
    caption.className = 'gate__caption';
    caption.textContent = '闸';
    element.appendChild(number);
    element.appendChild(caption);
    return element;
  }

  function makeTile(value, isNew, isMerged) {
    const element = document.createElement('div');
    element.className = 'tile';
    if (isNew) element.classList.add('tile--new');
    if (isMerged) element.classList.add('tile--merged');
    element.dataset.value = String(value);
    if (value >= 1024) element.dataset.wide = 'true';
    element.textContent = String(value);
    element.setAttribute('aria-hidden', 'true');
    return element;
  }

  function updateBoard(events) {
    const mergeSet = new Set();
    if (events && Array.isArray(events.merges)) {
      for (let i = 0; i < events.merges.length; i += 1) {
        const merge = events.merges[i];
        mergeSet.add(merge.row + ',' + merge.col);
      }
    }
    const spawned = events && events.spawned ? events.spawned : null;
    const opened = events && Array.isArray(events.opened) ? events.opened : [];

    for (let r = 0; r < RULES.BOARD_SIZE; r += 1) {
      for (let c = 0; c < RULES.BOARD_SIZE; c += 1) {
        const cell = cells[r][c];
        const value = game.board[r][c];
        const gateIndex = RULES.gateIndexAt(r, c);
        const isClosedGate = gateIndex >= 0 && !game.gateOpen[gateIndex];

        if (cell._flashTimer) {
          window.clearTimeout(cell._flashTimer);
          cell._flashTimer = null;
        }
        cell.classList.remove('cell--flash');
        cell.replaceChildren();
        cell.setAttribute('aria-label', cellLabel(r, c, gateIndex, value));

        if (isClosedGate) {
          cell.appendChild(makeGate(RULES.GATES[gateIndex]));
        } else if (value > 0) {
          const isNew = Boolean(spawned && spawned.row === r && spawned.col === c);
          const isMerged = mergeSet.has(r + ',' + c);
          cell.appendChild(makeTile(value, isNew, isMerged));
        }

        if (gateIndex >= 0 && opened.indexOf(gateIndex) >= 0) {
          cell.classList.add('cell--flash');
          cell._flashTimer = window.setTimeout(() => {
            cell.classList.remove('cell--flash');
            cell._flashTimer = null;
          }, 520);
        }
      }
    }
  }

  function updateStats() {
    scoreEl.textContent = numberFormat.format(game.score);
    bestEl.textContent = numberFormat.format(game.best);
    tideEl.textContent = String(game.tideLevel());
    tideHint.textContent = game.tideLevel() + ' / ' + RULES.GATES.length;
    const maxTile = game.maxTile();
    maxTileEl.textContent = maxTile > 0 ? numberFormat.format(maxTile) : '—';
    seedLabel.textContent = RNG.hexSeed(game.seed);
    modeLabel.textContent = game.mode === 'daily' ? '每日潮汐' : '自由模式';
    undoBtn.disabled = !game.canUndo();

    const meterBars = tideMeter.children;
    for (let i = 0; i < meterBars.length; i += 1) {
      meterBars[i].classList.toggle('is-on', i < game.tideLevel());
    }

    const fragment = document.createDocumentFragment();
    for (let i = 0; i < RULES.GATES.length; i += 1) {
      const gate = RULES.GATES[i];
      const isOpen = game.gateOpen[i];
      const item = document.createElement('li');
      item.className = 'gate-row' + (isOpen ? ' is-open' : '');
      const id = document.createElement('span');
      id.className = 'gate-row__id';
      id.textContent = gate.id;
      const text = document.createElement('span');
      text.className = 'gate-row__text';
      text.textContent = '闸 ' + gate.threshold + ' · 内角 ' + (gate.row + 1) + ',' + (gate.col + 1);
      const state = document.createElement('span');
      state.className = 'gate-row__state';
      state.textContent = isOpen ? '已开启' : '未开启';
      item.appendChild(id);
      item.appendChild(text);
      item.appendChild(state);
      fragment.appendChild(item);
    }
    gateList.replaceChildren(fragment);
    replayLabel.textContent = game.getReplayCode();
  }

  function updateOverlay() {
    if (game.won) {
      overlay.hidden = false;
      overlayEyebrow.textContent = '2048 · 回廊贯通';
      overlayTitle.textContent = '潮水让路';
      overlayText.textContent = '你在第 ' + game.moveCount + ' 步合成了 2048。本局得分 ' + numberFormat.format(game.score) + '。';
      overlayPrimary.textContent = '新开一局';
      overlaySecondary.hidden = true;
      return;
    }

    if (game.gameOver) {
      overlay.hidden = false;
      overlayEyebrow.textContent = 'TIDEGATE 2048';
      overlayTitle.textContent = '潮水合围';
      if (game.canUndo()) {
        overlayText.textContent = '没有可移动的方向了。撤销最近一步，或重新开始。本局得分 ' + numberFormat.format(game.score) + '。';
        overlayPrimary.textContent = '撤销一步';
        overlaySecondary.hidden = false;
        overlaySecondary.textContent = '新开一局';
      } else {
        overlayText.textContent = '没有可移动的方向了。本局得分 ' + numberFormat.format(game.score) + '。';
        overlayPrimary.textContent = '新开一局';
        overlaySecondary.hidden = true;
      }
      return;
    }

    overlay.hidden = true;
  }

  function render(events) {
    const overlayWasVisible = !overlay.hidden;
    updateStats();
    updateBoard(events || null);
    updateOverlay();
    const overlayIsVisible = !overlay.hidden;

    if (overlayIsVisible && !overlayWasVisible) {
      overlayPrimary.focus();
    } else if (!overlayIsVisible && overlayWasVisible) {
      const active = document.activeElement;
      if (overlay.contains(active) || active === document.body) {
        boardWrap.focus();
      }
    }
    storageNote.hidden = Boolean(storage) && game.storageOk !== false;
  }

  function nudgeBoard() {
    board.classList.remove('board--nudge');
    void board.offsetWidth;
    board.classList.add('board--nudge');
    window.setTimeout(() => board.classList.remove('board--nudge'), 200);
  }

  function directionText(dir) {
    return { left: '向左', right: '向右', up: '向上', down: '向下' }[dir];
  }

  function announceMove(result) {
    const parts = [directionText(result.dir)];
    if (result.merges.length > 0) {
      parts.push('合并 ' + result.merges.length + ' 次，得分增加 ' + result.gained);
    } else {
      parts.push('移动');
    }
    if (result.spawned) {
      parts.push('新方块 ' + result.spawned.value + ' 在第 ' + (result.spawned.row + 1) + ' 行第 ' + (result.spawned.col + 1) + ' 列');
    }
    if (result.opened.length > 0) {
      const labels = result.opened.map((i) => RULES.GATES[i].threshold);
      parts.push('闸门 ' + labels.join('、') + ' 开启');
    }
    if (result.won) {
      parts.push('合成 2048，通关');
    } else if (result.gameOver) {
      parts.push('没有可移动的方向，本局结束');
    }
    announce(parts.join('，'));
  }

  function handleMove(dir) {
    const result = game.move(dir);
    if (!result.moved) {
      if (result.reason === 'noop') nudgeBoard();
      return;
    }
    render(result);
    announceMove(result);
  }

  function handleUndo() {
    if (!game.undo()) return;
    render();
    announce('已撤销一步');
  }

  function startNewGame(mode) {
    game.newGame({ mode: mode });
    render();
    replayError.textContent = '';
    announce((mode === 'daily' ? '每日潮汐' : '新局') + '已开始，种子 ' + RNG.hexSeed(game.seed));
  }

  function copyText(text, onSuccess, onFailure) {
    const fallback = () => {
      try {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(area);
        if (ok) onSuccess(); else onFailure();
      } catch (error) {
        onFailure();
      }
    };

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(onSuccess).catch(fallback);
    } else {
      fallback();
    }
  }

  function flashButtonLabel(button, temporaryText) {
    if (!button || button.dataset.copying === 'true') return;
    const previous = button.textContent;
    button.dataset.copying = 'true';
    button.textContent = temporaryText;
    window.setTimeout(() => {
      button.textContent = previous;
      button.dataset.copying = 'false';
    }, 1300);
  }

  function handleCopyReplay() {
    copyText(
      game.getReplayCode(),
      () => {
        flashButtonLabel(copyReplayBtn, '已复制');
        announce('分享码已复制');
      },
      () => announce('复制失败，请手动选择分享码')
    );
  }

  function handleSeedCopy() {
    const label = seedCopy.querySelector('.seed-chip__copy');
    copyText(
      game.getReplayCode(),
      () => {
        if (label) {
          const previous = label.textContent;
          label.textContent = '已复制';
          window.setTimeout(() => { label.textContent = previous; }, 1300);
        }
        announce('本局分享码已复制');
      },
      () => announce('复制失败，请手动选择分享码')
    );
  }

  function handleLoadReplay() {
    const code = replayInput.value.trim();
    if (!code) {
      replayError.textContent = '请输入分享码。';
      return;
    }
    try {
      const loaded = Game.fromReplay(code, { storage: storage });
      game = loaded;
      render();
      replayError.textContent = '已载入。';
      replayInput.value = '';
      announce('分享码已载入');
    } catch (error) {
      replayError.textContent = '分享码无效或走法无法复现。';
      announce('分享码无效');
    }
  }

  function initialize() {
    storage = safeStorage();
    if (!storage) {
      storageNote.hidden = false;
    }

    const params = new URLSearchParams(window.location.search);
    let restored = false;

    try {
      if (params.get('replay')) {
        game = Game.fromReplay(params.get('replay'), { storage: storage });
        restored = true;
      } else if (params.get('seed')) {
        game = new Game({ seed: params.get('seed'), mode: 'free', storage: storage });
        restored = true;
      }
    } catch (error) {
      game = null;
    }

    if (!game) {
      game = readSavedGame(storage);
      if (game) restored = true;
    }
    if (!game) {
      game = new Game({ mode: 'free', storage: storage });
    }

    createBoard();
    render();

    if (restored) {
      announce('已恢复上一局，种子 ' + RNG.hexSeed(game.seed));
    }

    document.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const tag = event.target && event.target.tagName ? event.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const keyMap = {
        ArrowLeft: 'left',
        ArrowRight: 'right',
        ArrowUp: 'up',
        ArrowDown: 'down',
        a: 'left',
        d: 'right',
        w: 'up',
        s: 'down',
      };
      if (keyMap[key]) {
        event.preventDefault();
        handleMove(keyMap[key]);
      } else if (key === 'z' || key === 'u') {
        event.preventDefault();
        handleUndo();
      }
    });

    newBtn.addEventListener('click', () => startNewGame('free'));
    dailyBtn.addEventListener('click', () => startNewGame('daily'));
    undoBtn.addEventListener('click', handleUndo);
    seedCopy.addEventListener('click', handleSeedCopy);
    copyReplayBtn.addEventListener('click', handleCopyReplay);
    loadReplayBtn.addEventListener('click', handleLoadReplay);
    replayInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        handleLoadReplay();
      }
    });

    const directionButtons = document.querySelectorAll('[data-dir]');
    for (let i = 0; i < directionButtons.length; i += 1) {
      directionButtons[i].addEventListener('click', () => handleMove(directionButtons[i].dataset.dir));
    }

    overlayPrimary.addEventListener('click', () => {
      if (game.won) {
        startNewGame('free');
        return;
      }
      if (game.gameOver && game.canUndo()) {
        handleUndo();
        return;
      }
      startNewGame('free');
    });
    overlaySecondary.addEventListener('click', () => startNewGame('free'));

    boardWrap.addEventListener('pointerdown', (event) => {
      if (game.won || game.gameOver) return;
      if (event.target && event.target.closest && event.target.closest('button, a, input')) return;
      if (event.button !== undefined && event.button !== 0) return;
      pointerStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
      try {
        boardWrap.setPointerCapture(event.pointerId);
      } catch (error) {
        /* pointer capture is an enhancement */
      }
    });

    boardWrap.addEventListener('pointerup', (event) => {
      if (!pointerStart || event.pointerId !== pointerStart.id) return;
      const dx = event.clientX - pointerStart.x;
      const dy = event.clientY - pointerStart.y;
      pointerStart = null;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        handleMove(dx > 0 ? 'right' : 'left');
      } else {
        handleMove(dy > 0 ? 'down' : 'up');
      }
    });
    boardWrap.addEventListener('pointercancel', () => { pointerStart = null; });
  }

  initialize();
})();
