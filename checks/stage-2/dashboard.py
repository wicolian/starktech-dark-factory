#!/usr/bin/env python3
"""Black-box probes for the stage 2 dashboard in a real browser. Needs Playwright with Chromium.

  dashboard.py http://127.0.0.1:20200 [--only refresh,filter] [--shots DIR]

Every probe resets the service first. Exit 1 when any probe fails.
"""
import argparse, os, re, sys, time, traceback
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import probes as P
from probes import ECOS, FEED, SCAN, OPS, T1, Fail, call, eq, ok, exps, summary, release, adv, scan, flag, reset, world

PROBES, ARGS, BROWSER = [], None, None
FIELDS = {"day": "summary-day", "open_exposures": "summary-open-exposures", "overdue": "summary-overdue", "exploited_open": "summary-exploited-open", "risk": "summary-risk"}
FLEET = '[data-testid^="summary-"], [data-testid^="exposure-"]'
LONG = "Az09_.:-" * 8


def probe(req):
    def wrap(f): PROBES.append((f.__name__, req, f)); return f
    return wrap


class Screen:
    """One browser page. Records every request, page error and console error."""
    def __init__(self, width=1280, height=800):
        self.page = BROWSER.new_page(viewport={"width": width, "height": height}); self.requests, self.errors = [], []
        self.page.on("request", lambda r: self.requests.append(r.url)); self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.on("console", lambda m: self.errors.append(m.text) if m.type == "error" and "Failed to load resource" not in m.text else None)
        r = self.page.goto(ARGS.base + "/dashboard"); eq([r.status, r.headers.get("content-type", "").split(";")[0]], [200, "text/html"], "Dashboard: GET /dashboard needs no token")

    def at(self, i): return self.page.get_by_test_id(i)
    def text(self, i): return self.at(i).inner_text(timeout=3000).strip()
    def open(self, token=OPS): self.at("dashboard-token").fill(token); self.at("dashboard-open").click()
    def refresh(self): self.at("dashboard-refresh").click()
    def choose(self, eco): self.at("exposures-ecosystem").select_option(eco)
    def visible(self): return [x.get_attribute("data-testid") for x in self.page.locator(FLEET).all() if x.is_visible()]

    def read(self):
        """What the page shows now: the summary, the rows in order, and each row's cells."""
        rows = [x.get_attribute("data-testid") for x in self.page.locator('[data-testid="exposures"] > *').all()]
        return {"summary": {k: self.text(v) for k, v in FIELDS.items()},
                "rows": [{"id": x, **{c: self.text(f"{x}-{c}") for c in ("package", "version", "due", "state")}} for x in rows if x], "others": sum(x is None for x in rows), "error": self.at("dashboard-error").count() > 0 and self.at("dashboard-error").is_visible()}

    def shows(self, what, eco="", day=None):
        """Wait until the page shows exactly what the API answers now, every row visible."""
        q = {"ecosystem": eco} if eco else {}
        want = {"summary": {k: str(v) for k, v in summary().items()}, "others": 0, "error": False,
                "rows": [{"id": f"exposure-{e['deployment_id']}/{e['advisory_id']}", "package": f"{e['ecosystem']} {e['package']}", "version": e["version"], "due": str(e["fix_by"]),
                          "state": "exploited" if e["exploited"] else "overdue" if e["overdue"] else "open"} for e in exps(limit=50, **q)["exposures"]]}
        got = self.until(lambda: self.read(), want)
        if got != want:
            if isinstance(got, dict) and len(got["rows"]) == len(want["rows"]): got = [x for x in zip(want["rows"], got["rows"]) if x[0] != x[1]][:3] or {k: got[k] for k in ("summary", "others", "error")}; want = "(pairs of expected and observed rows, or:) " + str(want["summary"])
            raise Fail(f"Dashboard: {what}\n      expected {str(want)[:700]}\n      observed {str(got)[:700]}")
        seen = set(self.visible()); missing = [x["id"] for x in want["rows"] if x["id"] not in seen] + [v for v in FIELDS.values() if v not in seen]
        if missing: raise Fail(f"Dashboard: {what}: not visible: {missing[:5]}")
        eq(self.at("exposures-ecosystem").input_value(), eco, f"Dashboard: {what}: the chosen ecosystem")

    def until(self, f, want, limit=5.0):
        end, got = time.monotonic() + limit, None
        while time.monotonic() < end:
            try: got = f()
            except Exception as e: got = f"{type(e).__name__}: {str(e)[:200]}"
            if got == want: break
            time.sleep(.05)
        return got

    def refused(self, what, hidden=("d1", "d2", "d10")):
        got = self.until(lambda: (self.at("dashboard-error").is_visible() and self.text("dashboard-error") != "", self.visible()), (True, []))
        if got != (True, []): raise Fail(f"Dashboard: {what}: (error visible with a message, visible parts of the fleet) should be (True, []), observed {got}")
        body = self.page.locator("body").inner_text()
        for x in hidden:
            if re.search(rf"(?<![\w.:-]){re.escape(x)}(?![\w.:-])", body): raise Fail(f"Dashboard: {what}: the page still shows {x!r}")

    def done(self, what):
        eq(self.errors, [], f"Dashboard: {what}: script errors"); host = ARGS.base + "/"
        eq([u for u in self.requests if not u.startswith((host, "data:", "blob:"))], [], f"Dashboard: {what}: requests to another host")
        self.page.close()


def fleet():
    """Three deployments, all ecosystems, each state: d1 has an overdue, an exploited and overdue, and an open exposure."""
    reset(); vs = {"plain": "1.0.0", "wren": "1.0.0-rc.2+exp.7", "heron": "1!0.3rc1", "crane": "2:0.9~rc1-1"}
    for e in ECOS: ok(release(e, "libz", vs[e]), 201, "setup")
    for i, e, sev in (("A1", "heron", 95), ("A.2:x_-", "wren", 90), ("a3", "crane", 60), ("B-1", "plain", 100), ("A10", "heron", 10)): ok(adv(i, e, "libz", (None, None), sev=sev), 201, "setup")
    for d in ("d1", "d2", "d10"): ok(scan(d, [(e, "libz", vs[e]) for e in ECOS if d != "d10" or e != "wren"]), 200, "setup")
    flag("A.2:x_-", 8); flag("a3", 8)
    eq({(e["exploited"], e["overdue"]) for e in exps()["exposures"]} == {(True, True), (True, False), (False, True), (False, False)}, True, "setup: every state"); return vs


@probe("nothing of the fleet before dashboard-open succeeds; every named control is there")
def before_open():
    fleet(); s = Screen(); s.page.wait_for_load_state("networkidle"); eq(s.visible(), [], "Dashboard: before open")
    for i in ("dashboard-token", "dashboard-open"): eq(s.at(i).is_visible(), True, f"Dashboard: {i}")
    eq(s.at("dashboard-error").count() > 0 and s.at("dashboard-error").is_visible(), False, "Dashboard: no error before an attempt")
    html = call("GET", "/dashboard")[1]; eq([u for u in re.findall(r"""(?:src|href|url|import|fetch)\s*[=(]?\s*["'(]*((?:https?:)?//[^"') ]+)""", str(html))], [], "Dashboard: nothing named from another host"); s.done("before open")


@probe("dashboard-open with the ops token: summary, rows, cells and states as the API has them")
def opens():
    fleet(); s = Screen(); s.open(); s.shows("open"); eq(int(s.text("summary-risk")) > 9999, True, "setup: a risk of five digits")
    eq(s.page.locator('[data-testid="exposures-ecosystem"] option').evaluate_all("o => o.map(x => x.value)"), ["", *ECOS], "Dashboard: five options"); s.done("open")


@probe("a token that is not the ops token: dashboard-error with a message and no part of the fleet, also after a successful open")
def refusals():
    fleet(); bad = ["", "wrong", T1, FEED, SCAN, "ops-tok2", "Ops-Tok", "t\u00f6k\u00e9n", "\u2713 token", "a b", "x" * 5000, "x" * 15500, "x" * 20000]
    for t in bad: s = Screen(); s.open(t); s.refused(f"token {t[:20]!r}"); s.open(); s.shows(f"the ops token after {t[:20]!r}"); s.open(t); s.refused(f"token {t[:20]!r} after a successful open"); s.done(f"token {t[:20]!r}")
    s = Screen(); s.open(); s.shows("open"); ok(call("POST", "/tokens", OPS, {"role": "feed", "token": "f2", "day": 9}), 200, "setup"); s.refresh(); s.shows("refresh after another caller's token changed"); s.done("tokens")


@probe("exposures-ecosystem: each option shows the matching exposures; a refresh keeps token and filter and shows changes")
def filter_and_refresh():
    vs = fleet(); s = Screen(); s.open(); s.shows("open")
    for e in ("heron", "crane", "", "wren", "plain", "heron"): s.choose(e); s.shows(f"ecosystem {e!r}", e)
    flag("A1", 9); adv("N1", "heron", "libz", (None, None), sev=40, day=9); scan("d2", [("wren", "libz", vs["wren"])], 9); s.refresh(); s.shows("refresh after changes, filter kept", "heron")
    s.choose(""); s.shows("all again"); scan("d1", [("heron", "libz", "1!0.3.0rc1")], 50); s.refresh(); s.shows("refresh: a rewritten version, a later day")
    for d in ("d1", "d2", "d10"): scan(d, [], 60)
    s.refresh(); s.shows("refresh: nothing open"); s.choose("crane"); s.shows("nothing open, filtered", "crane"); scan("d10", [("crane", "libz", vs["crane"])], 61); s.refresh(); s.shows("refresh: one again", "crane")
    s.open(); s.shows("open again", s.at("exposures-ecosystem").input_value()); reset(); s.refresh(); s.shows("refresh after a reset", s.at("exposures-ecosystem").input_value()); s.done("filter and refresh")


@probe("the first 50 exposures in the order of GET /exposures, in the whole fleet and in one ecosystem")
def fifty():
    for n, e in ((50, "wren"), (51, "wren"), (130, "crane")):
        reset(); release(e, "p", "1.0.0" if e == "wren" else "1.0"); release("plain", "p", "1.0.0"); v = "1.0.0" if e == "wren" else "1.0"
        for i in range(n): adv(f"{'A' if i % 3 else 'a'}{i}", e, "p", (None, None), sev=i % 101)
        for i in range(30): adv(f"0{i}", "plain", "p", (None, None))
        scan("d2", [(e, "p", v), ("plain", "p", "1.0.0")]); s = Screen(); s.open(); s.shows(f"{n + 30} exposures"); s.choose(e); s.shows(f"{n} exposures in {e}", e); s.choose("plain"); s.shows("30 in plain", "plain"); s.done("fifty")


@probe("only the newest read may show: slow answers to an older filter, refresh or open never replace it")
def late_answers():
    vs = fleet()
    for first, then in (("wren", "heron"), ("", "crane"), ("plain", "")):
        s = Screen(); s.open(); s.shows("open"); s.choose("heron" if first != "heron" else "crane"); s.shows("a filter", "heron")
        held = []
        def hold(route): route.continue_() if held else held.append(route)
        s.page.route("**/exposures*", hold); s.choose(first); s.until(lambda: len(held), 1, 3)
        s.choose(then); s.page.wait_for_timeout(400)
        for r in held: r.continue_()
        s.page.wait_for_timeout(400); s.shows(f"filter {then!r} chosen while {first!r} was still being read", then); s.page.unroute("**/exposures*"); s.done("late answers")
    # a wrong token tried while a good read is still under way
    s = Screen(); held = []; s.page.route("**/summary*", lambda r: held.append(r) if not held else r.continue_()); s.open(); s.until(lambda: len(held), 1, 3)
    if held:
        s.open("wrong"); s.page.wait_for_timeout(300)
        for r in held: r.continue_()
        s.page.wait_for_timeout(400); s.refused("a wrong token while the ops token's answer is late")
    s.page.close()


@probe("ids of 64 characters and every allowed character; long versions; 375 px wide without sideways scrolling")
def narrow():
    reset(world(deployments=[{"deployment_id": x, "team_id": "t1", "criticality": 5, "windows": [0]} for x in (LONG, "a.b:c-d_e", "-")])); big = "1" + "a" * 63
    release("crane", "x" * 64, big); adv(LONG, "crane", "x" * 64, (None, None), sev=100); adv(":.-_", "crane", "x" * 64, (None, None), sev=100); flag(LONG, 999_999_999)
    for d in (LONG, "a.b:c-d_e", "-"): scan(d, [("crane", "x" * 64, big)], 999_999_999)
    for w, h in ((375, 667), (1280, 800)):
        s = Screen(w, h); wide = lambda: s.page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        eq(wide() <= 0, True, f"Dashboard: {w} px before open scrolls sideways by {wide()}"); s.open("wrong"); s.refused("wrong token", ()); eq(wide() <= 0, True, f"Dashboard: {w} px with an error")
        s.open(); s.shows(f"long ids at {w} px"); eq(wide() <= 0, True, f"Dashboard: {w} px with the fleet scrolls sideways by {wide()}")
        if ARGS.shots: os.makedirs(ARGS.shots, exist_ok=True); s.page.screenshot(path=f"{ARGS.shots}/long-{w}.png", full_page=True)
        s.done(f"{w} px")


def main():
    global ARGS, BROWSER
    p = argparse.ArgumentParser(); p.add_argument("base"); p.add_argument("--only"); p.add_argument("--shots"); ARGS = p.parse_args(); ARGS.base = ARGS.base.rstrip("/")
    P.ARGS = P.p1.ARGS = ARGS; passed, failed = [], []
    with sync_playwright() as pw:
        BROWSER = pw.chromium.launch()
        for name, req, f in PROBES:
            if ARGS.only and name not in ARGS.only.split(","): continue
            t = time.monotonic()
            try: f(); passed.append(name); print(f"PASS  {name} ({time.monotonic() - t:.1f}s)", flush=True)
            except Fail as e: failed.append(name); print(f"FAIL  {name}: requirement Dashboard, {req}\n      {e}", flush=True)
            except Exception as e: failed.append(name); print(f"FAIL  {name}: {type(e).__name__}: {e}\n{traceback.format_exc(limit=-3)}", flush=True)
        BROWSER.close()
    print(f"PROBES passed {len(passed)} failed {len(failed)} {failed or ''}"); return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
