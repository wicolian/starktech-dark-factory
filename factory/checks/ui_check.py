#!/usr/bin/env python3
"""Screenshot a page at desktop and phone widths and fail on layout or console problems.

Usage: ui_check.py URL [URL ...] --out DIR [--wait-ms 1500]
Checks per page and width: loads with HTTP < 400, no horizontal overflow, no console errors,
no uncaught page errors, every <img> has alt, every input/select/button has an accessible name.
Writes DIR/<n>-desktop.png, DIR/<n>-phone.png and DIR/report.json. Needs Playwright with Chromium.

Operate the screen, not only look at it:  ui_check.py URL --out DIR --steps steps.json
steps.json is a list of {"name": ..., "do": [actions], "expect": [checks]}, run in order on one page
per width (state carries over). Actions: {"goto": url}, {"click": selector}, {"fill": [selector, text]},
{"press": key}, {"reload": true}, {"wait_ms": n}. Checks: {"text": s} (visible somewhere),
{"no_text": s}, {"count": [selector, n]}, {"url_has": s}, {"value": [selector, text]}.
Each step is screenshotted and reported pass or fail; any failure exits 1.
"""
import argparse, json, os, sys
from playwright.sync_api import sync_playwright

WIDTHS = {"desktop": (1280, 800), "phone": (375, 667)}
AUDIT = """() => {
  const doc = document.documentElement;
  const overflow = doc.scrollWidth > window.innerWidth + 1;
  const unnamed = [...document.querySelectorAll('input,select,textarea,button')].filter(e => {
    const id = e.id && document.querySelector(`label[for="${e.id}"]`);
    return !(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || id ||
             e.closest('label') || (e.tagName === 'BUTTON' && e.textContent.trim()) || e.type === 'hidden');
  }).length;
  const noAlt = [...document.querySelectorAll('img')].filter(i => !i.hasAttribute('alt')).length;
  const tiny = [...document.querySelectorAll('body *')].filter(e => {
    const s = getComputedStyle(e); return e.childElementCount === 0 && e.textContent.trim() && parseFloat(s.fontSize) < 11;
  }).length;
  return {overflow, scrollWidth: doc.scrollWidth, innerWidth: window.innerWidth, unnamed, noAlt, tinyText: tiny};
}"""


def main():
    p = argparse.ArgumentParser()
    p.add_argument("urls", nargs="+"); p.add_argument("--out", required=True); p.add_argument("--wait-ms", type=int, default=1500)
    p.add_argument("--steps")
    a = p.parse_args()
    if a.steps:
        return run_steps(a)
    os.makedirs(a.out, exist_ok=True)
    report, ok = [], True
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for n, url in enumerate(a.urls, 1):
            for name, (w, h) in WIDTHS.items():
                page = browser.new_page(viewport={"width": w, "height": h})
                errors = []
                page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
                page.on("pageerror", lambda e: errors.append(str(e)))
                resp = page.goto(url, wait_until="networkidle")
                page.wait_for_timeout(a.wait_ms)
                audit = page.evaluate(AUDIT)
                shot = os.path.join(a.out, f"{n}-{name}.png")
                page.screenshot(path=shot, full_page=True)
                row = {"url": url, "width": name, "status": resp.status if resp else None, "console_errors": errors[:10], **audit, "screenshot": shot}
                row["ok"] = bool(resp and resp.status < 400) and not audit["overflow"] and not errors and audit["unnamed"] == 0 and audit["noAlt"] == 0
                ok = ok and row["ok"]
                report.append(row)
                page.close()
        browser.close()
    json.dump(report, open(os.path.join(a.out, "report.json"), "w"), indent=1)
    for r in report:
        print(json.dumps({k: r[k] for k in ("url", "width", "ok", "overflow", "console_errors", "unnamed", "noAlt", "tinyText", "screenshot")}))
    sys.exit(0 if ok else 1)


def check(page, c):
    if "text" in c:
        return page.get_by_text(c["text"], exact=False).first.is_visible()
    if "no_text" in c:
        return page.get_by_text(c["no_text"], exact=False).count() == 0
    if "count" in c:
        return page.locator(c["count"][0]).count() == c["count"][1]
    if "url_has" in c:
        return c["url_has"] in page.url
    if "value" in c:
        return page.locator(c["value"][0]).first.input_value() == c["value"][1]
    raise ValueError(f"unknown check {c}")


def run_steps(a):
    steps = json.load(open(a.steps))
    os.makedirs(a.out, exist_ok=True)
    report, ok = [], True
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for name, (w, h) in WIDTHS.items():
            page = browser.new_page(viewport={"width": w, "height": h})
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(a.urls[0], wait_until="networkidle")
            for i, st in enumerate(steps, 1):
                row = {"width": name, "step": st.get("name", str(i))}
                try:
                    for act in st.get("do", []):
                        if "goto" in act: page.goto(act["goto"], wait_until="networkidle")
                        elif "click" in act: page.locator(act["click"]).first.click()
                        elif "fill" in act: page.locator(act["fill"][0]).first.fill(act["fill"][1])
                        elif "press" in act: page.keyboard.press(act["press"])
                        elif "reload" in act: page.reload(wait_until="networkidle")
                        elif "wait_ms" in act: page.wait_for_timeout(act["wait_ms"])
                    page.wait_for_timeout(a.wait_ms)
                    fails = [c for c in st.get("expect", []) if not check(page, c)]
                    overflow = page.evaluate(AUDIT)["overflow"]
                    row.update(ok=not fails and not overflow and not errors, failed=fails, overflow=overflow, page_errors=errors[:5])
                except Exception as e:  # a missing element is a failed step, not a crash
                    row.update(ok=False, error=str(e)[:300])
                row["screenshot"] = os.path.join(a.out, f"step{i:02d}-{name}.png")
                page.screenshot(path=row["screenshot"], full_page=True)
                ok = ok and row["ok"]; report.append(row); print(json.dumps(row))
            page.close()
        browser.close()
    json.dump(report, open(os.path.join(a.out, "report.json"), "w"), indent=1)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
