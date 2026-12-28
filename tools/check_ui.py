"""Quick local UI smoke check for the Tidegate 2048 preview.

Usage:
  python tools/check_ui.py [base_url] [out_dir]

Uses the locally installed Playwright + Chromium. No network access beyond
the local static server.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765/"
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parent.parent / "preview-shots"
OUT.mkdir(parents=True, exist_ok=True)


def metrics(page):
    return page.evaluate(
        """() => {
          const board = document.querySelector('#board');
          const cells = [...document.querySelectorAll('.cell')];
          const tiles = [...document.querySelectorAll('.tile')].map(t => ({v: t.dataset.value, w: t.getBoundingClientRect().width, h: t.getBoundingClientRect().height}));
          const gates = [...document.querySelectorAll('.gate')].length;
          return {
            viewport: [innerWidth, innerHeight],
            document: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
            body: [document.body.scrollWidth, document.body.scrollHeight],
            board: board ? [board.getBoundingClientRect().width, board.getBoundingClientRect().height] : null,
            cells: cells.length,
            tiles,
            gates,
            title: document.title,
            score: document.querySelector('#score')?.textContent,
            seed: document.querySelector('#seedLabel')?.textContent,
            bodyOverflow: getComputedStyle(document.body).overflowX
          };
        }"""
    )


with sync_playwright() as p:
    browser = p.chromium.launch()
    errors = []
    page = browser.new_page(viewport={"width": 1440, "height": 1100}, device_scale_factor=1)
    page.on("console", lambda msg: errors.append("console:" + msg.type + ":" + msg.text) if msg.type in ("error", "warning") else None)
    page.on("pageerror", lambda exc: errors.append("pageerror:" + str(exc)))
    page.goto(BASE, wait_until="networkidle")
    page.wait_for_timeout(300)
    page.screenshot(path=str(OUT / "desktop-idle.png"), full_page=True)
    desktop = metrics(page)

    mobile = browser.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=1, is_mobile=True, has_touch=True)
    mobile.on("console", lambda msg: errors.append("mobile-console:" + msg.type + ":" + msg.text) if msg.type in ("error", "warning") else None)
    mobile.on("pageerror", lambda exc: errors.append("mobile-pageerror:" + str(exc)))
    mobile.goto(BASE, wait_until="networkidle")
    mobile.wait_for_timeout(300)
    mobile.screenshot(path=str(OUT / "mobile-idle.png"), full_page=True)
    mobile_metrics = metrics(mobile)

    small = browser.new_page(viewport={"width": 320, "height": 568}, device_scale_factor=1, is_mobile=True, has_touch=True)
    small.goto(BASE, wait_until="networkidle")
    small.wait_for_timeout(300)
    small.screenshot(path=str(OUT / "small-idle.png"), full_page=True)
    small_metrics = metrics(small)

    # A few keyboard moves to check the game loop and rendering.
    page.keyboard.press("ArrowLeft")
    page.wait_for_timeout(80)
    page.keyboard.press("ArrowUp")
    page.wait_for_timeout(80)
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(80)
    page.keyboard.press("ArrowDown")
    page.wait_for_timeout(250)
    page.screenshot(path=str(OUT / "desktop-moved.png"), full_page=True)
    moved = metrics(page)
    page.keyboard.press("z")
    page.wait_for_timeout(200)
    undone = metrics(page)

    print(json.dumps({"desktop": desktop, "mobile": mobile_metrics, "small": small_metrics, "moved": moved, "undone": undone, "errors": errors}, ensure_ascii=False, indent=2))
    browser.close()
