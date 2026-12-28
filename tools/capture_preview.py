"""Capture deterministic preview screenshots.

Start a local server first:
  python -m http.server 8765 --bind 127.0.0.1
Then:
  python tools/capture_preview.py
"""
from __future__ import annotations

from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8765/"
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "preview-shots"
OUT.mkdir(exist_ok=True)

SEED_URL = BASE + "?seed=0x12345678"
MIDGAME_CODE = "TG1-51u7i0-" + "LURD" * 60
MIDGAME_URL = BASE + "?replay=" + MIDGAME_CODE

with sync_playwright() as p:
    browser = p.chromium.launch()

    desktop = browser.new_page(viewport={"width": 1440, "height": 1100})
    desktop.goto(SEED_URL, wait_until="networkidle")
    desktop.wait_for_timeout(250)
    desktop.screenshot(path=str(OUT / "desktop-idle.png"), full_page=True)
    desktop.goto(MIDGAME_URL, wait_until="networkidle")
    desktop.wait_for_timeout(400)
    desktop.screenshot(path=str(OUT / "desktop-midgame.png"), full_page=True)

    mobile = browser.new_page(
        viewport={"width": 390, "height": 844},
        is_mobile=True,
        has_touch=True,
    )
    mobile.goto(SEED_URL, wait_until="networkidle")
    mobile.wait_for_timeout(250)
    mobile.screenshot(path=str(OUT / "mobile-idle.png"), full_page=True)
    mobile.goto(MIDGAME_URL, wait_until="networkidle")
    mobile.wait_for_timeout(400)
    mobile.screenshot(path=str(OUT / "mobile-midgame.png"), full_page=True)

    small = browser.new_page(
        viewport={"width": 320, "height": 568},
        is_mobile=True,
        has_touch=True,
    )
    small.goto(SEED_URL, wait_until="networkidle")
    small.wait_for_timeout(250)
    small.screenshot(path=str(OUT / "small-idle.png"), full_page=True)

    browser.close()

print("captured:", sorted(p.name for p in OUT.glob("*.png")))
