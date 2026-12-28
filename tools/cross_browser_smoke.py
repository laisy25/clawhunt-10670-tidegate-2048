"""Cross-browser smoke for the Tidegate 2048 preview.

Requires a local server at http://127.0.0.1:8765/ and Python Playwright
browsers. Chromium, Firefox and WebKit are checked with the same small
scenario; the full E2E matrix remains in tools/e2e_check.py.

Output: preview-shots/cross-browser.txt
"""
from __future__ import annotations

import json
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:8765/?seed=0x12345678"
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "preview-shots" / "cross-browser.txt"
SEED = "0x12345678"


def main() -> int:
    results = {}
    with sync_playwright() as p:
        for name in ("chromium", "firefox", "webkit"):
            browser = getattr(p, name).launch()
            page = browser.new_page(viewport={"width": 1440, "height": 1100})
            errors: list[str] = []
            page.on("pageerror", lambda exc: errors.append("pageerror:" + str(exc)))
            page.on(
                "console",
                lambda msg: errors.append("console:" + msg.type + ":" + msg.text)
                if msg.type == "error"
                else None,
            )
            page.goto(BASE, wait_until="networkidle")
            page.wait_for_timeout(300)
            before = page.locator("#replayLabel").text_content()
            page.keyboard.press("ArrowLeft")
            page.wait_for_timeout(180)
            after = page.locator("#replayLabel").text_content()
            result = page.evaluate(
                """() => ({
                  docWidth: document.documentElement.scrollWidth,
                  viewportWidth: innerWidth,
                  gates: document.querySelectorAll('.gate').length,
                  cells: document.querySelectorAll('.cell').length,
                  tiles: document.querySelectorAll('.tile').length,
                  seed: document.querySelector('#seedLabel').textContent
                })"""
            )
            results[name] = {
                **result,
                "replayBefore": before,
                "replayAfter": after,
                "moved": before != after,
                "errors": errors,
            }
            browser.close()

    lines = [json.dumps(results, ensure_ascii=False, indent=2)]
    ok = True
    for name, result in results.items():
        good = (
            result["moved"]
            and result["gates"] == 4
            and result["cells"] == 25
            and result["docWidth"] <= result["viewportWidth"]
            and result["seed"] == SEED
            and not result["errors"]
        )
        lines.append(f"{name}: {'PASS' if good else 'FAIL'}")
        ok = ok and good
    lines.append("RESULT: " + ("PASS" if ok else "FAIL"))
    OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
