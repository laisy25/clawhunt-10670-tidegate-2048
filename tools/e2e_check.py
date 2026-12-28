"""Browser-level checks for the Tidegate 2048 preview.

Run a local static server first:
  python -m http.server 8765 --bind 127.0.0.1
Then:
  python tools/e2e_check.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765/"
ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "preview-shots"
SHOTS.mkdir(parents=True, exist_ok=True)
SEED = "0x12345678"


def board_state(page):
    return page.evaluate(
        """() => Array.from(document.querySelectorAll('.cell')).map(cell => {
          const gate = cell.querySelector('.gate');
          const tile = cell.querySelector('.tile');
          if (gate) return 'G' + gate.querySelector('.gate__num').textContent;
          if (tile) return tile.textContent;
          return '.';
        })"""
    )


def ui_state(page):
    return page.evaluate(
        """() => ({
          score: document.querySelector('#score').textContent,
          best: document.querySelector('#best').textContent,
          seed: document.querySelector('#seedLabel').textContent,
          mode: document.querySelector('#modeLabel').textContent,
          replay: document.querySelector('#replayLabel').textContent,
          undoDisabled: document.querySelector('#undoBtn').disabled,
          gates: document.querySelectorAll('.gate').length,
          tiles: document.querySelectorAll('.tile').length,
          cells: document.querySelectorAll('.cell').length,
          docWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
          board: (() => {
            const r = document.querySelector('#board').getBoundingClientRect();
            return {w: r.width, h: r.height, left: r.left, right: r.right};
          })()
        })"""
    )


def make_page(context, url):
    page = context.new_page()
    errors = []
    page.on("console", lambda msg: errors.append("console:" + msg.type + ":" + msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda exc: errors.append("pageerror:" + str(exc)))
    page.goto(url, wait_until="networkidle")
    page.wait_for_timeout(200)
    return page, errors


def play_until_changed(page, max_tries=12):
    """Send directional inputs until the replay code changes."""
    before = ui_state(page)["replay"]
    for i in range(max_tries):
        page.keyboard.press(["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"][i % 4])
        page.wait_for_timeout(90)
        after = ui_state(page)["replay"]
        if after != before:
            return {"before": before, "after": after, "tries": i + 1}
    return {"before": before, "after": ui_state(page)["replay"], "tries": max_tries}


results = {}
errors = []
requests = []

with sync_playwright() as p:
    browser = p.chromium.launch()

    # 1. Desktop deterministic seed, move, undo, replay load.
    context = browser.new_context(viewport={"width": 1440, "height": 1100})
    page, errs = make_page(context, BASE + "?seed=" + SEED)
    errors.extend(errs)
    page.on("request", lambda req: requests.append(req.url))
    initial = ui_state(page)
    initial_board = board_state(page)
    results["desktop_initial"] = initial
    assert initial["seed"] == SEED, ("seed label", initial["seed"])
    assert initial["cells"] == 25
    assert initial["gates"] == 4
    assert initial["tiles"] == 2
    assert initial["mode"] == "自由模式"
    assert initial["undoDisabled"] is True

    changed = play_until_changed(page)
    assert changed["after"] != changed["before"], "no directional move changed the replay code"
    results["move"] = changed
    after_move = ui_state(page)
    assert after_move["undoDisabled"] is False

    page.keyboard.press("z")
    page.wait_for_timeout(150)
    after_undo = ui_state(page)
    assert after_undo["replay"] == changed["before"], ("undo", after_undo["replay"], changed["before"])
    assert after_undo["score"] == initial["score"]
    results["undo"] = {"replay": after_undo["replay"]}

    # Build a non-trivial position, then load its replay code in a fresh context.
    for i in range(8):
        page.keyboard.press(["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"][i % 4])
        page.wait_for_timeout(70)
    code = ui_state(page)["replay"]
    page.wait_for_timeout(100)
    code_state = ui_state(page)

    replay_context = browser.new_context(viewport={"width": 1440, "height": 1100})
    replay_page, errs = make_page(replay_context, BASE + "?replay=" + code)
    errors.extend(errs)
    replay_state = ui_state(replay_page)
    assert replay_state["replay"] == code, ("replay code", replay_state["replay"], code)
    assert replay_state["score"] == code_state["score"]
    assert replay_state["seed"] == code_state["seed"]
    assert board_state(replay_page) == board_state(page)
    results["replay_load"] = {"code": code, "score": replay_state["score"]}

    # Best score survives a new game; new game resets score and undo.
    best_before = ui_state(page)["best"]
    page.locator("#newBtn").click()
    page.wait_for_timeout(150)
    new_state = ui_state(page)
    assert new_state["score"] == "0"
    assert new_state["undoDisabled"] is True
    assert new_state["mode"] == "自由模式"
    assert int(new_state["best"].replace(",", "")) >= int(best_before.replace(",", ""))
    results["new_game"] = new_state

    # Daily mode uses the Asia/Shanghai date seed.
    daily_seed = page.evaluate(
        """() => {
          const d = new Date();
          const shifted = new Date(d.getTime() + 8 * 60 * 60 * 1000);
          const dateStr = shifted.toISOString().slice(0, 10);
          const seed = window.TidegateRNG.dailySeed(dateStr);
          return {date: dateStr, hex: window.TidegateRNG.hexSeed(seed)};
        }"""
    )
    page.locator("#dailyBtn").click()
    page.wait_for_timeout(150)
    daily_state = ui_state(page)
    assert daily_state["mode"] == "每日潮汐"
    assert daily_state["seed"] == daily_seed["hex"], ("daily seed", daily_state["seed"], daily_seed)
    results["daily"] = {"date": daily_seed["date"], "seed": daily_state["seed"], "mode": daily_state["mode"]}

    # Share-code import through the visible UI.
    page2 = replay_context.new_page()
    errs2 = []
    page2.on("console", lambda msg: errs2.append("console:" + msg.type + ":" + msg.text) if msg.type == "error" else None)
    page2.on("pageerror", lambda exc: errs2.append("pageerror:" + str(exc)))
    page2.goto(BASE + "?seed=" + SEED, wait_until="networkidle")
    page2.wait_for_timeout(150)
    for i in range(6):
        page2.keyboard.press(["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"][i % 4])
        page2.wait_for_timeout(70)
    share_code = ui_state(page2)["replay"]
    page2.locator(".import summary").click()
    page2.locator("#replayInput").fill(share_code)
    page2.locator("#loadReplayBtn").click()
    page2.wait_for_timeout(200)
    loaded_state = ui_state(page2)
    assert loaded_state["replay"] == share_code
    assert page2.locator("#replayError").text_content() == "已载入。"
    results["share_import"] = {"code": share_code}
    errors.extend(errs2)

    # Save desktop screenshots.
    page.screenshot(path=str(SHOTS / "desktop-final-idle.png"), full_page=True)
    page2.screenshot(path=str(SHOTS / "desktop-share-loaded.png"), full_page=True)

    # 2. Storage persistence on a clean context.
    persist_context = browser.new_context(viewport={"width": 1440, "height": 1100})
    press_page, errs = make_page(persist_context, BASE)
    errors.extend(errs)
    play_until_changed(press_page)
    before_reload = ui_state(press_page)
    before_board = board_state(press_page)
    press_page.reload(wait_until="networkidle")
    press_page.wait_for_timeout(200)
    after_reload = ui_state(press_page)
    assert after_reload["replay"] == before_reload["replay"]
    assert after_reload["score"] == before_reload["score"]
    assert board_state(press_page) == before_board
    results["persistence"] = {"score": after_reload["score"], "replay": after_reload["replay"]}

    # 3. Storage blocked: game still works, note is visible, no errors.
    blocked_context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    blocked_context.add_init_script(
        """Object.defineProperty(window, 'localStorage', {
          configurable: true,
          get() { throw new DOMException('Storage blocked for this check', 'SecurityError'); }
        });"""
    )
    blocked_page, errs = make_page(blocked_context, BASE)
    errors.extend(errs)
    assert blocked_page.locator("#storageNote").is_visible()
    play_until_changed(blocked_page)
    assert blocked_page.locator("#replayLabel").text_content().startswith("TG1-")
    results["storage_blocked"] = {
        "note": blocked_page.locator("#storageNote").text_content(),
        "replay": blocked_page.locator("#replayLabel").text_content(),
    }

    # 4. Mobile viewports: no horizontal overflow, controls reachable, touch tap works.
    mobile_results = {}
    for width, height in [(390, 844), (320, 568), (768, 1024)]:
        m_context = browser.new_context(viewport={"width": width, "height": height}, is_mobile=True, has_touch=True)
        m_page, errs = make_page(m_context, BASE + "?seed=" + SEED)
        errors.extend(errs)
        m_state = ui_state(m_page)
        assert m_state["docWidth"] <= m_state["viewportWidth"], ("overflow", width, m_state["docWidth"], m_state["viewportWidth"])
        assert abs(m_state["board"]["w"] - m_state["board"]["h"]) <= 1.0
        assert m_state["gates"] == 4
        button_before = ui_state(m_page)["replay"]
        m_page.locator('[data-dir="left"]').click()
        m_page.wait_for_timeout(120)
        button_after = ui_state(m_page)["replay"]
        if button_after == button_before:
            m_page.locator('[data-dir="up"]').click()
            m_page.wait_for_timeout(120)
            button_after = ui_state(m_page)["replay"]
        assert button_after != button_before, ("direction button did not move", width)
        mobile_results[str(width)] = {
            "docWidth": ui_state(m_page)["docWidth"],
            "viewportWidth": width,
            "board": ui_state(m_page)["board"],
            "buttonMoved": True,
        }
        if width in (390, 320):
            m_page.screenshot(path=str(SHOTS / f"mobile-{width}-e2e.png"), full_page=True)
        m_context.close()
    results["mobile"] = mobile_results

    # 5. No external network requests and no console errors.
    external = [url for url in requests if "127.0.0.1" not in url and not url.startswith("data:")]
    results["external_requests"] = external
    results["console_errors"] = errors
    assert external == [], ("external requests", external)
    assert errors == [], ("console errors", errors)

    browser.close()

print(json.dumps(results, ensure_ascii=False, indent=2))
print("E2E PASS")
