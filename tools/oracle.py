#!/usr/bin/env python3
"""Independent Python oracle for the Tidegate 2048 preview.

It reimplements the PRNG, movement, gates, spawn rule and game loop without
importing the JavaScript reference. It runs tools/vector_dump.js to obtain the
JS output, recomputes every vector from the inputs, and reports mismatches.

Requires: Python 3.10+ and Node.js 20+ on PATH.
Usage: python tools/oracle.py
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

BOARD_SIZE = 5
WIN_TILE = 2048
SPAWN_TWO_RATE = 0.9
UNDO_LIMIT = 3
TIDE_INNER_START = 3
GATES = [
    {"id": "G1", "row": 1, "col": 1, "threshold": 64},
    {"id": "G2", "row": 1, "col": 3, "threshold": 128},
    {"id": "G3", "row": 3, "col": 1, "threshold": 256},
    {"id": "G4", "row": 3, "col": 3, "threshold": 512},
]
DIRECTIONS = ("left", "right", "up", "down")


class Mulberry32:
    def __init__(self, seed: int):
        self.state = int(seed) & 0xFFFFFFFF

    def next(self) -> float:
        self.state = (self.state + 0x6D2B79F5) & 0xFFFFFFFF
        t = self.state
        t = ((t ^ (t >> 15)) * (t | 1)) & 0xFFFFFFFF
        t = (t ^ ((t + (((t ^ (t >> 7)) * (t | 61)) & 0xFFFFFFFF)) & 0xFFFFFFFF)) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0


def _utf16_units(text: str) -> list[int]:
    raw = text.encode("utf-16-le")
    return [raw[i] | (raw[i + 1] << 8) for i in range(0, len(raw), 2)]


def fnv1a32(text: str) -> int:
    h = 0x811C9DC5
    for unit in _utf16_units(text):
        h ^= unit
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def daily_seed(date_str: str) -> int:
    return fnv1a32("TIDEGATE-2048:1:" + date_str)


def empty_board() -> list[list[int]]:
    return [[0] * BOARD_SIZE for _ in range(BOARD_SIZE)]


def clone_board(board: list[list[int]]) -> list[list[int]]:
    return [row[:] for row in board]


def gate_index_at(row: int, col: int) -> int:
    for index, gate in enumerate(GATES):
        if gate["row"] == row and gate["col"] == col:
            return index
    return -1


def blocked_matrix(gate_open: list[bool]) -> list[list[bool]]:
    blocked = [[False] * BOARD_SIZE for _ in range(BOARD_SIZE)]
    for index, gate in enumerate(GATES):
        blocked[gate["row"]][gate["col"]] = not gate_open[index]
    return blocked


def slide_line(line: list[int], blocks: list[bool]) -> dict:
    out: list[int] = []
    merges: list[dict] = []
    gained = 0
    moved = False
    max_created = 0
    i = 0
    while i < len(line):
        if blocks[i]:
            out.append(0)
            i += 1
            continue
        j = i
        segment: list[int] = []
        while j < len(line) and not blocks[j]:
            segment.append(line[j])
            j += 1
        values = [value for value in segment if value > 0]
        merged: list[int] = []
        k = 0
        while k < len(values):
            if k + 1 < len(values) and values[k] == values[k + 1]:
                value = values[k] * 2
                merged.append(value)
                merges.append({"offset": i + len(merged) - 1, "value": value})
                gained += value
                max_created = max(max_created, value)
                k += 2
            else:
                merged.append(values[k])
                k += 1
        while len(merged) < len(segment):
            merged.append(0)
        for index, value in enumerate(segment):
            if value != merged[index]:
                moved = True
            out.append(merged[index])
        i = j
    return {
        "line": out,
        "merges": merges,
        "gained": gained,
        "moved": moved,
        "max_created": max_created,
    }


def apply_move(board: list[list[int]], gate_open: list[bool], direction: str) -> dict:
    if direction not in DIRECTIONS:
        raise ValueError("Unknown direction: " + direction)
    blocked = blocked_matrix(gate_open)
    next_board = empty_board()
    merges: list[dict] = []
    moved = False
    gained = 0
    max_created = 0
    horizontal = direction in ("left", "right")
    reverse = direction in ("right", "down")

    for line_index in range(BOARD_SIZE):
        if horizontal:
            line = board[line_index][:]
            blocks = blocked[line_index][:]
        else:
            line = [board[row][line_index] for row in range(BOARD_SIZE)]
            blocks = [blocked[row][line_index] for row in range(BOARD_SIZE)]
        if reverse:
            line.reverse()
            blocks.reverse()
        result = slide_line(line, blocks)
        out_line = result["line"]
        out_merges = result["merges"]
        if reverse:
            out_line = list(reversed(out_line))
            out_merges = [
                {"offset": BOARD_SIZE - 1 - merge["offset"], "value": merge["value"]}
                for merge in out_merges
            ]
        if horizontal:
            next_board[line_index] = out_line
        else:
            for row in range(BOARD_SIZE):
                next_board[row][line_index] = out_line[row]
        for merge in out_merges:
            merges.append(
                {
                    "row": line_index if horizontal else merge["offset"],
                    "col": merge["offset"] if horizontal else line_index,
                    "value": merge["value"],
                }
            )
        moved = moved or result["moved"]
        gained += result["gained"]
        max_created = max(max_created, result["max_created"])

    return {
        "board": next_board,
        "moved": moved,
        "gained": gained,
        "merges": merges,
        "maxCreated": max_created,
    }


def open_gates(gate_open: list[bool], max_created: int) -> tuple[list[bool], list[int]]:
    next_open = gate_open[:]
    opened: list[int] = []
    for index, gate in enumerate(GATES):
        if not next_open[index] and max_created >= gate["threshold"]:
            next_open[index] = True
            opened.append(index)
    return next_open, opened


def tide_level(gate_open: list[bool]) -> int:
    return sum(1 for value in gate_open if value)


def has_any_move(board: list[list[int]], gate_open: list[bool]) -> bool:
    return any(apply_move(board, gate_open, direction)["moved"] for direction in DIRECTIONS)


def eligible_cells(board: list[list[int]], gate_open: list[bool]) -> list[dict]:
    tide = tide_level(gate_open)
    all_cells: list[dict] = []
    inner: list[dict] = []
    for row in range(BOARD_SIZE):
        for col in range(BOARD_SIZE):
            if board[row][col] != 0:
                continue
            gate_index = gate_index_at(row, col)
            if gate_index >= 0 and not gate_open[gate_index]:
                continue
            cell = {"row": row, "col": col}
            all_cells.append(cell)
            if 1 <= row <= 3 and 1 <= col <= 3:
                inner.append(cell)
    if tide >= TIDE_INNER_START and inner:
        return inner
    return all_cells


def choose_spawn(board: list[list[int]], gate_open: list[bool], rng: Mulberry32) -> dict | None:
    cells = eligible_cells(board, gate_open)
    if not cells:
        return None
    index = min(int(rng.next() * len(cells)), len(cells) - 1)
    cell = cells[index]
    value = 2 if rng.next() < SPAWN_TWO_RATE else 4
    return {"row": cell["row"], "col": cell["col"], "value": value}


class GameSim:
    def __init__(self, seed: int):
        self.seed = int(seed) & 0xFFFFFFFF
        self.board = empty_board()
        self.gate_open = [False] * len(GATES)
        self.score = 0
        self.max_created = 0
        self.rng = Mulberry32(self.seed)
        self.won = False
        self.game_over = False
        self.move_count = 0
        self.spawn_count = 0
        self.moves: list[str] = []
        self.spawn()
        self.spawn()
        self.check_game_over()

    def spawn(self) -> dict | None:
        spawn = choose_spawn(self.board, self.gate_open, self.rng)
        if spawn is None:
            return None
        self.board[spawn["row"]][spawn["col"]] = spawn["value"]
        self.spawn_count += 1
        return spawn

    def check_game_over(self) -> None:
        if not self.won and not has_any_move(self.board, self.gate_open):
            self.game_over = True

    def move(self, direction: str) -> dict:
        if self.won:
            return {"moved": False, "reason": "won"}
        if self.game_over:
            return {"moved": False, "reason": "gameover"}
        result = apply_move(self.board, self.gate_open, direction)
        if not result["moved"]:
            return {"moved": False, "reason": "noop"}
        self.board = result["board"]
        self.score += result["gained"]
        self.max_created = max(self.max_created, result["maxCreated"])
        self.move_count += 1
        self.moves.append(direction)
        self.gate_open, _ = open_gates(self.gate_open, self.max_created)
        if self.max_created >= WIN_TILE:
            self.won = True
        else:
            self.spawn()
        if not self.won:
            self.check_game_over()
        return {"moved": True}


def check(label: str, actual, expected, mismatches: list[str], path: str = "") -> None:
    if actual != expected:
        mismatches.append(f"{label}{('/' + path) if path else ''}: python={actual!r} js={expected!r}")


def main() -> int:
    completed = subprocess.run(
        ["node", str(ROOT / "tools" / "vector_dump.js")],
        cwd=str(ROOT),
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    vectors = json.loads(completed.stdout)
    mismatches: list[str] = []
    counts = {"rng": 0, "game": 0, "move": 0, "spawn": 0, "daily": 0}

    for case in vectors["rngCases"]:
        rng = Mulberry32(case["seed"])
        values = [rng.next() for _ in range(8)]
        counts["rng"] += 1
        check("rng", values, case["values"], mismatches, f"seed={case['seed']}")
        check("rng", rng.state, case["state"], mismatches, f"seed={case['seed']}/state")

    for case in vectors["gameCases"]:
        game = GameSim(case["seed"])
        counts["game"] += 1
        check("game", game.board, case["initialBoard"], mismatches, f"seed={case['seed']}/initialBoard")
        check("game", game.rng.state, case["initialRngState"], mismatches, f"seed={case['seed']}/initialRngState")
        accepted = []
        for letter in case["sequence"]:
            if game.won or game.game_over:
                break
            direction = {"L": "left", "R": "right", "U": "up", "D": "down"}[letter]
            if game.move(direction)["moved"]:
                accepted.append(letter)
        check("game", "".join(accepted), case["acceptedMoves"], mismatches, f"seed={case['seed']}/accepted")
        final = case["final"]
        check("game", game.board, final["board"], mismatches, f"seed={case['seed']}/finalBoard")
        check("game", game.gate_open, final["gateOpen"], mismatches, f"seed={case['seed']}/gateOpen")
        check("game", game.score, final["score"], mismatches, f"seed={case['seed']}/score")
        check("game", game.max_created, final["maxCreated"], mismatches, f"seed={case['seed']}/maxCreated")
        check("game", game.rng.state, final["rngState"], mismatches, f"seed={case['seed']}/rngState")
        check("game", game.won, final["won"], mismatches, f"seed={case['seed']}/won")
        check("game", game.game_over, final["gameOver"], mismatches, f"seed={case['seed']}/gameOver")
        check("game", game.move_count, final["moveCount"], mismatches, f"seed={case['seed']}/moveCount")
        check("game", game.spawn_count, final["spawnCount"], mismatches, f"seed={case['seed']}/spawnCount")
        check("game", "|".join(game.moves), final["moves"], mismatches, f"seed={case['seed']}/moves")

    for case in vectors["moveCases"]:
        result = apply_move(case["board"], case["gateOpen"], case["dir"])
        counts["move"] += 1
        expected = case["out"]
        label = f"move/{case['dir']}"
        check("move", result["board"], expected["board"], mismatches, label + "/board")
        check("move", result["moved"], expected["moved"], mismatches, label + "/moved")
        check("move", result["gained"], expected["gained"], mismatches, label + "/gained")
        check("move", result["merges"], expected["merges"], mismatches, label + "/merges")
        check("move", result["maxCreated"], expected["maxCreated"], mismatches, label + "/maxCreated")

    for case in vectors["spawnCases"]:
        rng = Mulberry32(case["seed"])
        spawn = choose_spawn(case["board"], case["gateOpen"], rng)
        counts["spawn"] += 1
        check("spawn", spawn, case["spawn"], mismatches, f"seed={case['seed']}")
        check("spawn", rng.state, case["rngState"], mismatches, f"seed={case['seed']}/state")

    for case in vectors["dailyCases"]:
        counts["daily"] += 1
        check("daily", daily_seed(case["date"]), case["seed"], mismatches, case["date"])

    for name, count in counts.items():
        print(f"{name}: {count} cases")
    print(f"constants: boardSize={BOARD_SIZE}, winTile={WIN_TILE}, gates={len(GATES)}, undoLimit={UNDO_LIMIT}")
    if mismatches:
        print(f"MISMATCHES: {len(mismatches)}")
        for mismatch in mismatches[:20]:
            print(" -", mismatch)
        return 1
    print("ALL MATCH")
    return 0


if __name__ == "__main__":
    sys.exit(main())
