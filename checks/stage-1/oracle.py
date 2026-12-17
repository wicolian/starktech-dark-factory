#!/usr/bin/env python3
"""Reference model of Exposure stage 1, written from the requirements text alone. Slow and plain.

Model.handle(method, path, query, token, key, body, observed) -> (status, body)
  body: parsed JSON value or BAD. Error bodies come back as {"error": {"code": ...}} (no message).
  observed: (status, body) the service gave; only read for POST /plans, whose choice is the
  service's own. A legal observed plan is adopted, an illegal one comes back as PlanFault.

  oracle.py serve PORT   the model as a service (section 14 policy), to test the probes themselves
"""
import copy, json, re, sys, threading

BAD = object()
NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")
ID = re.compile(r"[A-Za-z0-9_.:-]{1,64}")
VER = re.compile(r"(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})")


class Err(Exception):
    def __init__(self, status, code):
        self.status, self.code = status, code


class PlanFault(Exception):
    pass


def bad():
    raise Err(422, "validation_failed")


def ver(s):
    return tuple(int(x) for x in s.split("."))


def inside(v, ranges):
    v = ver(v)
    return any((r["introduced"] is None or v >= ver(r["introduced"])) and
               (r["fixed"] is None or v < ver(r["fixed"])) for r in ranges)


def is_int(x, lo=0, hi=None):
    return type(x) is int and x >= lo and (hi is None or x <= hi)


def is_str(x, rx):
    return type(x) is str and rx.fullmatch(x) is not None


def obj(x, required, optional=()):
    if type(x) is not dict or not set(required) <= set(x) or not set(x) <= set(required) | set(optional):
        bad()
    return x


def need(ok):
    if not ok:
        bad()


def check_windows(w):
    need(type(w) is list and len(w) > 0 and all(is_int(x, 0, 6) for x in w) and len(set(w)) == len(w))


def check_ranges(rs):
    need(type(rs) is list and 1 <= len(rs) <= 10)
    for r in rs:
        obj(r, ("introduced", "fixed"))
        for k in ("introduced", "fixed"):
            need(r[k] is None or is_str(r[k], VER))
        if r["introduced"] is not None and r["fixed"] is not None:
            need(ver(r["introduced"]) < ver(r["fixed"]))


ROUTES = [
    ("POST", re.compile(r"/tokens"), "tokens", ("ops",)),
    ("POST", re.compile(r"/releases"), "release", ("feed",)),
    ("POST", re.compile(r"/advisories"), "advisory", ("feed",)),
    ("POST", re.compile(r"/advisories/([^/]+)/exploited"), "exploited", ("feed",)),
    ("GET", re.compile(r"/advisories/([^/]+)"), "get_advisory", ("ops",)),
    ("POST", re.compile(r"/deployments/([^/]+)/scans"), "scan", ("scanner",)),
    ("POST", re.compile(r"/deployments/([^/]+)/changes"), "change", ("ops",)),
    ("GET", re.compile(r"/deployments/([^/]+)"), "get_deployment", ("ops", "team")),
    ("GET", re.compile(r"/exposures"), "exposures", ("ops", "team")),
    ("GET", re.compile(r"/summary"), "summary", ("ops",)),
    ("POST", re.compile(r"/plans"), "plan", ("ops",)),
]


class Model:
    ROUTES = ROUTES

    def __init__(self):
        self.clear()

    def clear(self):
        self.teams, self.deps, self.tokens, self.held = set(), {}, {}, set()
        self.releases, self.advs, self.open, self.plans, self.answers, self.day = {}, {}, {}, {}, {}, 0

    # -- reset ---------------------------------------------------------------------------------
    def reset(self, b):
        try:
            obj(b, ("teams", "deployments", "feed_token", "scanner_token", "ops_token"))
            need(type(b["teams"]) is list and type(b["deployments"]) is list)
            toks = [b["feed_token"], b["scanner_token"], b["ops_token"]]
            teams = []
            for t in b["teams"]:
                obj(t, ("team_id", "token")); need(is_str(t["team_id"], ID))
                teams.append(t["team_id"]); toks.append(t["token"])
            need(all(type(t) is str and t for t in toks) and len(set(toks)) == len(toks))
            need(len(set(teams)) == len(teams))
            ids = []
            for d in b["deployments"]:
                obj(d, ("deployment_id", "team_id", "criticality", "windows"))
                need(is_str(d["deployment_id"], ID) and type(d["team_id"]) is str and d["team_id"] in teams)
                need(is_int(d["criticality"], 1, 5)); check_windows(d["windows"]); ids.append(d["deployment_id"])
            need(len(set(ids)) == len(ids))
        except Err as e:
            return e.status, {"error": {"code": e.code}}
        self.clear()
        self.teams = set(teams)
        for d in b["deployments"]:
            self.deps[d["deployment_id"]] = dict(deployment_id=d["deployment_id"], team_id=d["team_id"],
                                                 criticality=d["criticality"], windows=list(d["windows"]), runs={}, scan=None)
        self.tokens = {b["feed_token"]: ("feed",), b["scanner_token"]: ("scanner",), b["ops_token"]: ("ops",)}
        self.tokens.update({t["token"]: ("team", t["team_id"]) for t in b["teams"]})
        self.held = set(self.tokens)
        return 204, None

    # -- requests ------------------------------------------------------------------------------
    def handle(self, method, path, query=None, token=None, key=None, body=BAD, observed=None):
        try:
            return self._handle(method, path, query or {}, token, key, body, observed)
        except Err as e:
            return e.status, {"error": {"code": e.code}}

    def _handle(self, method, path, query, token, key, body, observed):
        caller = self.tokens.get(token)
        if caller is None:
            raise Err(401, "unauthenticated")
        for m, rx, name, who in self.ROUTES:
            hit = rx.fullmatch(path)
            if m == method and hit:
                break
        else:
            raise Err(404, "not_found")
        if caller[0] not in who:
            raise Err(403, "forbidden")
        self.caller = caller
        target = None
        if hit.groups():
            target = (self.advs if "adv" in name or name == "exploited" else self.deps).get(hit.group(1))
            if target is None or (caller[0] == "team" and target["team_id"] != caller[1]):
                raise Err(404, "not_found")
        if method == "GET":
            return 200, getattr(self, name)(caller, target, query)
        need(body is not BAD)
        getattr(self, "check_" + name)(body)
        need(type(key) is str and 1 <= len(key) <= 200)
        seen = self.answers.get((caller, key))
        if seen:
            if seen[0] != path or not same(seen[1], body):
                raise Err(409, "idempotency_key_reuse")
            return copy.deepcopy(seen[2])
        try:
            if body["day"] < self.lowest_day(name):
                raise Err(409, "stale_time")
            ans = getattr(self, "do_" + name)(target, body, observed)
            self.accepted(name, body); self.day = max(self.day, body["day"])
        except Err as e:
            ans = (e.status, {"error": {"code": e.code}})
        self.answers[(caller, key)] = (path, copy.deepcopy(body), copy.deepcopy(ans))
        return ans

    def lowest_day(self, name): return self.day          # the lowest day this kind of request may carry
    def accepted(self, name, body): pass

    # -- bodies --------------------------------------------------------------------------------
    def check_tokens(self, b):
        need(type(b) is dict and ("role" in b) != ("team_id" in b))
        obj(b, ("token", "day", "role" if "role" in b else "team_id"))
        need(is_int(b["day"]) and type(b["token"]) is str and b["token"] != "")
        need(b["role"] in ("feed", "scanner") if "role" in b and type(b["role"]) is str else is_str(b.get("team_id"), ID))

    def check_release(self, b):
        obj(b, ("package", "version", "day"))
        need(is_str(b["package"], NAME) and is_str(b["version"], VER) and is_int(b["day"]))

    def check_advisory(self, b):
        obj(b, ("advisory_id", "package", "ranges", "severity", "likelihood", "day"))
        need(is_str(b["advisory_id"], ID) and is_str(b["package"], NAME) and is_int(b["severity"], 0, 100)
             and is_int(b["likelihood"], 0, 1000) and is_int(b["day"]))
        check_ranges(b["ranges"])

    def check_exploited(self, b):
        obj(b, ("day",)); need(is_int(b["day"]))

    def check_scan(self, b):
        obj(b, ("day", "packages")); need(is_int(b["day"]) and type(b["packages"]) is list)
        for p in b["packages"]:
            obj(p, ("package", "version")); need(is_str(p["package"], NAME) and is_str(p["version"], VER))
        need(len({p["package"] for p in b["packages"]}) == len(b["packages"]))

    def check_change(self, b):
        obj(b, ("day",), ("criticality", "windows")); need(is_int(b["day"]) and len(b) > 1)
        if "criticality" in b: need(is_int(b["criticality"], 1, 5))
        if "windows" in b: check_windows(b["windows"])

    def check_plan(self, b):
        obj(b, ("day", "slots")); need(is_int(b["day"]) and is_int(b["slots"], 0, 1000))

    # -- effects -------------------------------------------------------------------------------
    def do_tokens(self, _, b, __):
        who = (b["role"],) if "role" in b else ("team", b["team_id"])
        if who[0] == "team" and who[1] not in self.teams:
            raise Err(404, "not_found")
        if b["token"] in self.held:
            raise Err(409, "token_taken")
        self.tokens = {t: c for t, c in self.tokens.items() if c != who}
        self.tokens[b["token"]] = who; self.held.add(b["token"])
        k = "role" if "role" in b else "team_id"
        return 200, {"token": {k: b[k], "day": b["day"]}}

    def do_release(self, _, b, __):
        if b["version"] in self.releases.get(b["package"], ()):
            raise Err(409, "already_released")
        self.releases.setdefault(b["package"], []).append(b["version"])
        return 201, {"release": dict(b)}

    def do_advisory(self, _, b, __):
        if b["advisory_id"] in self.advs:
            raise Err(409, "already_exists")
        a = self.advs[b["advisory_id"]] = self.new_adv(b)
        self.sync(b["day"])
        return 201, {"advisory": copy.deepcopy(a)}

    def new_adv(self, b):
        a = {k: copy.deepcopy(b[k]) for k in ("advisory_id", "package", "ranges", "severity", "likelihood")}
        return dict(a, published_day=b["day"], exploited_day=None)

    def do_exploited(self, a, b, _):
        if a["exploited_day"] is not None:
            raise Err(409, "already_exploited")
        a["exploited_day"] = b["day"]
        return 200, {"advisory": copy.deepcopy(a)}

    def do_scan(self, d, b, _):
        for p in b["packages"]:
            if p["version"] not in self.releases.get(p["package"], ()):
                raise Err(409, "unknown_release")
        d["runs"] = {p["package"]: p["version"] for p in b["packages"]}; d["scan"] = b["day"]
        self.sync(b["day"])
        return 200, {"deployment": self.dep(d)}

    def do_change(self, d, b, _):
        for k in ("criticality", "windows"):
            if k in b: d[k] = copy.deepcopy(b[k])
        return 200, {"deployment": self.dep(d)}

    def do_plan(self, _, b, observed):
        if b["day"] in self.plans:
            raise Err(409, "already_planned")
        if observed is None:
            ups = self.baseline(b["day"], b["slots"])
        else:
            if observed[0] != 201:
                raise PlanFault(f"expected 201, got {observed}")
            ups = self.judge_plan(b["day"], b["slots"], observed[1])
        self.plans[b["day"]] = ups
        return 201, {"plan": {"day": b["day"], "slots": b["slots"], "upgrades": ups}}

    # -- exposures -----------------------------------------------------------------------------
    def sync(self, day):
        hold = {(d["deployment_id"], a["advisory_id"]) for d in self.deps.values() for a in self.advs.values()
                if a["package"] in d["runs"] and inside(d["runs"][a["package"]], a["ranges"])}
        self.open = {k: v for k, v in self.open.items() if k in hold}
        for k in hold - set(self.open):
            s = self.advs[k[1]]["severity"]
            self.open[k] = (day, day + (7 if s >= 90 else 30 if s >= 70 else 90 if s >= 40 else 180))

    def dep(self, d):
        return {"deployment_id": d["deployment_id"], "team_id": d["team_id"], "criticality": d["criticality"],
                "windows": list(d["windows"]), "packages": [{"package": p, "version": d["runs"][p]} for p in sorted(d["runs"])],
                "last_scan_day": d["scan"]}

    def weight(self, k, day):
        a = self.advs[k[1]]
        return (self.deps[k[0]]["criticality"] * a["severity"]
                * (10 if a["exploited_day"] is not None and a["exploited_day"] <= day else 1)
                * (5 if day > self.open[k][1] else 1))

    def get_advisory(self, _, a, __):
        return {"advisory": copy.deepcopy(a)}

    def get_deployment(self, _, d, __):
        return {"deployment": self.dep(d)}

    def exposures(self, caller, _, q):
        limit, after = 100, None
        if "limit" in q:
            need(re.fullmatch(r"[0-9]{1,9}", q["limit"]) and 1 <= int(q["limit"]) <= 500); limit = int(q["limit"])
        if "after" in q:
            after = tuple(q["after"].split("/")); need(len(after) == 2 and all(ID.fullmatch(x) for x in after))
        if "deployment_id" in q:
            d = self.deps.get(q["deployment_id"])
            if d is None or (caller[0] == "team" and d["team_id"] != caller[1]):
                raise Err(404, "not_found")
        rows = [k for k in sorted(self.open) if (after is None or k > after)
                and q.get("deployment_id", k[0]) == k[0]
                and (caller[0] == "ops" or self.deps[k[0]]["team_id"] == caller[1]) and self.wanted(k, q)]
        return {"exposures": [self.row(k) for k in rows[:limit]], "has_more": len(rows) > limit}

    def wanted(self, k, q):
        return True

    def row(self, k):
        a, (o, f) = self.advs[k[1]], self.open[k]
        return {"deployment_id": k[0], "advisory_id": k[1], "package": a["package"],
                "version": self.deps[k[0]]["runs"][a["package"]], "opened_day": o, "fix_by": f,
                "exploited": a["exploited_day"] is not None, "overdue": self.day > f}

    def summary(self, *_):
        return {"day": self.day, "open_exposures": len(self.open),
                "overdue": sum(self.day > f for _, f in self.open.values()),
                "exploited_open": sum(self.advs[k[1]]["exploited_day"] is not None for k in self.open),
                "risk": sum(self.weight(k, self.day) for k in self.open)}

    # -- plans ---------------------------------------------------------------------------------
    def closers(self, dep, pkg):
        """Newer released versions of pkg that would close an open exposure of dep."""
        if pkg not in self.deps[dep]["runs"]:
            return []
        cur = self.deps[dep]["runs"][pkg]
        hit = [a for (d, a) in self.open if d == dep and self.advs[a]["package"] == pkg]
        return [v for v in self.releases.get(pkg, ()) if ver(v) > ver(cur)
                and any(not inside(v, self.advs[a]["ranges"]) for a in hit)]

    def judge_plan(self, day, slots, body):
        def fault(m): raise PlanFault(f"day {day} slots {slots}: {m}")
        if type(body) is not dict or set(body) != {"plan"} or type(body["plan"]) is not dict or \
                set(body["plan"]) != {"day", "slots", "upgrades"} or body["plan"]["day"] != day or body["plan"]["slots"] != slots:
            fault(f"shape {json.dumps(body)[:200]}")
        ups, seen = body["plan"]["upgrades"], set()
        if type(ups) is not list: fault("upgrades is not a list")
        if len(ups) > slots: fault(f"{len(ups)} upgrades (rule 3)")
        for u in ups:
            if type(u) is not dict or set(u) != {"deployment_id", "package", "version"}: fault(f"upgrade shape {u}")
            d, p, v = u["deployment_id"], u["package"], u["version"]
            if d not in self.deps: fault(f"unknown deployment {u}")
            if day % 7 not in self.deps[d]["windows"]: fault(f"outside windows {u} (rule 3)")
            if p not in self.deps[d]["runs"]: fault(f"package not run {u} (rule 3)")
            if v not in self.releases.get(p, ()): fault(f"version not released {u} (rule 3)")
            if ver(v) <= ver(self.deps[d]["runs"][p]): fault(f"not newer {u} (rule 3)")
            if (d, p) in seen: fault(f"two upgrades for {d} {p} (rule 3)")
            seen.add((d, p))
        if len(ups) < slots:
            for (d, a) in sorted(self.open):
                p = self.advs[a]["package"]
                if (d, p) not in seen and day % 7 in self.deps[d]["windows"] and self.closers(d, p):
                    fault(f"{len(ups)} upgrades but {d} {p} -> {self.closers(d, p)[0]} would close {a} (rule 4)")
        return copy.deepcopy(ups)

    def baseline(self, day, slots):
        ups, seen = [], set()
        for k in sorted(self.open, key=lambda k: (-self.weight(k, day), k)):
            if len(ups) >= slots: break
            d, a = self.deps[k[0]], self.advs[k[1]]
            p = a["package"]
            if day % 7 not in d["windows"] or (k[0], p) in seen: continue
            c = [v for v in self.releases.get(p, ()) if ver(v) > ver(d["runs"][p]) and not inside(v, a["ranges"])]
            if c:
                ups.append({"deployment_id": k[0], "package": p, "version": min(c, key=ver)}); seen.add((k[0], p))
        return ups


def same(a, b):
    return json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)


def serve(port, cls=Model):
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from urllib.parse import urlsplit, parse_qsl, unquote
    import base64, hashlib, pickle
    state, lock = {"m": cls()}, threading.Lock()

    class H(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        disable_nagle_algorithm = True
        def log_message(self, *a): pass
        def answer(self, status, body):
            if status >= 400: body["error"].setdefault("message", "refused")
            data = b"" if body is None else json.dumps(body).encode()
            self.send_response(status); self.send_header("Content-Length", str(len(data)))
            self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(data)
        def go(self):
            u = urlsplit(self.path)
            if self.headers.get("Transfer-Encoding") == "chunked":
                raw = b""
                while (n := int(self.rfile.readline(), 16)): raw += self.rfile.read(n); self.rfile.readline()
                self.rfile.readline()
            else:
                raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            def nope(_): raise ValueError
            try: body = json.loads(raw.decode("utf-8"), parse_constant=nope)
            except ValueError: body = BAD
            with lock:
                m = state["m"]
                if u.path == "/health": return self.answer(200, {"ok": True})
                if u.path == "/_test/reset":
                    return self.answer(*(m.reset(body) if body is not BAD else (422, {"error": {"code": "validation_failed"}})))
                if u.path == "/_test/export":
                    blob = base64.b64encode(pickle.dumps(m)).decode()
                    return self.answer(200, {"blob": blob, "sum": hashlib.sha256(blob.encode()).hexdigest()})
                if u.path == "/_test/import":
                    if type(body) is not dict or set(body) != {"blob", "sum"} or type(body["blob"]) is not str \
                            or hashlib.sha256(body["blob"].encode()).hexdigest() != body["sum"]:
                        return self.answer(422, {"error": {"code": "validation_failed"}})
                    m = pickle.loads(base64.b64decode(body["blob"]))
                    state["m"] = m if type(m) is cls else cls.from_stage1(m); return self.answer(204, None)
                auth = self.headers.get("Authorization") or ""
                tok = auth[7:] if auth.startswith("Bearer ") else None
                return self.answer(*m.handle(self.command, unquote(u.path), dict(parse_qsl(u.query, keep_blank_values=True)),
                                             tok, self.headers.get("Idempotency-Key"), body))
        do_GET = do_POST = go

    class S(ThreadingHTTPServer):
        request_queue_size = 256
        daemon_threads = True
    S(("127.0.0.1", port), H).serve_forever()


if __name__ == "__main__":
    import oracle      # by its own name, so that an exported model can be read by the stage 2 model
    oracle.serve(int(sys.argv[2]))
