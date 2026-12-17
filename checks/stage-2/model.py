#!/usr/bin/env python3
"""Reference model of Exposure stage 2, written from the requirements text alone. It overrides
only what stage 2 changes in the stage 1 model (checks/stage-1/oracle.py).

  model.py serve PORT    the model as a service (stage 2 starting policy, no dashboard)
"""
import copy, json, os, re, sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "stage-1"))
import oracle
from oracle import Err, PlanFault, ID, NAME, is_int, is_str, obj, need

ECOS = ("plain", "wren", "heron", "crane")
NUM = r"(?:0|[1-9][0-9]{0,8})"
PLAIN = re.compile(rf"({NUM})\.({NUM})\.({NUM})")
WREN = re.compile(rf"({NUM})\.({NUM})\.({NUM})(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?")
HERON = re.compile(rf"(?:({NUM})!)?({NUM}(?:\.{NUM}){{0,4}})(?:(a|b|rc|\.post|\.dev)({NUM}))?")
CRANE = re.compile(rf"(?:({NUM}):)?([0-9][0-9A-Za-z.+~]*)(?:-([0-9A-Za-z.+~]+))?")
HERON_RANK = {".dev": 0, "a": 1, "b": 2, "rc": 3, None: 4, ".post": 5}
CRANE_CHAR = dict({"~": 0, ".": 200, "+": 201}, **{c: ord(c) for c in map(chr, range(65, 123)) if c.isalpha()})
END = 1      # the end of a run: after "~", before every letter


def crane_part(text):
    out = [((*(CRANE_CHAR[c] for c in a), END), int(d or 0)) for a, d in re.findall(r"([^0-9]*)([0-9]*)", text) if a or d]
    return tuple(out) + (((END,), 0),)      # what follows the end: an empty run, then 0


def key(eco, text):
    """An order key, equal exactly for the same version; None when text is not a version of eco."""
    if type(text) is not str or len(text) > 64:
        return None
    m = {"plain": PLAIN, "wren": WREN, "heron": HERON, "crane": CRANE}[eco].fullmatch(text)
    if not m:
        return None
    if eco == "plain":
        return tuple(map(int, m.groups()))
    if eco == "wren":
        pre, build = (x.split(".") if x is not None else None for x in m.group(4, 5))
        if "" in (pre or []) + (build or []) or any(x.isdigit() and not re.fullmatch(NUM, x) for x in pre or []):
            return None
        core = tuple(int(x) for x in m.group(1, 2, 3))
        return core + ((1,) if pre is None else (0, tuple((1, int(x), "") if x.isdigit() else (0, 0, x) for x in pre)))
    if eco == "heron":
        rel = [int(x) for x in m.group(2).split(".")]
        return (int(m.group(1) or 0), tuple(rel + [0] * (5 - len(rel))), HERON_RANK[m.group(3)], int(m.group(4) or 0))
    if any(len(x) > 9 for x in re.findall("[0-9]+", m.group(2) + "-" + (m.group(3) or ""))):
        return None
    return (int(m.group(1) or 0), crane_part(m.group(2)), crane_part(m.group(3) or "0"))


def inside(eco, v, ranges):
    v = key(eco, v)
    return any((r["introduced"] is None or v >= key(eco, r["introduced"])) and
               (r["fixed"] is None or v < key(eco, r["fixed"])) for r in ranges)


def eco_of(b):
    e = b.get("ecosystem", "plain") if type(b) is dict else "plain"
    need(type(e) is str and e in ECOS)
    return e


class Model(oracle.Model):
    """Packages are (ecosystem, name) pairs. releases: package -> {version key: text as released}."""
    ROUTES = oracle.ROUTES + [("POST", re.compile(r"/yanks"), "yank", ("feed",)),
                              ("POST", re.compile(r"/freezes"), "freeze", ("team", "ops"))]

    def clear(self):
        super().clear()
        self.yanked, self.freezes = set(), {}

    @classmethod
    def from_stage1(cls, old):
        m = cls(); old = copy.deepcopy(old)
        for k in ("teams", "tokens", "held", "open", "answers", "day", "plans"):
            setattr(m, k, getattr(old, k))
        m.releases = {("plain", p): {key("plain", v): v for v in vs} for p, vs in old.releases.items()}
        m.advs = {i: dict(a, ecosystem="plain") for i, a in old.advs.items()}
        m.deps = {i: dict(d, runs={("plain", p): v for p, v in d["runs"].items()}) for i, d in old.deps.items()}
        return m

    # -- bodies --------------------------------------------------------------------------------
    def check_release(self, b):
        obj(b, ("package", "version", "day"), ("ecosystem",)); e = eco_of(b)
        need(is_str(b["package"], NAME) and key(e, b["version"]) is not None and is_int(b["day"]))

    check_yank = check_release

    def check_advisory(self, b):
        obj(b, ("advisory_id", "package", "ranges", "severity", "likelihood", "day"), ("ecosystem",)); e = eco_of(b)
        need(is_str(b["advisory_id"], ID) and is_str(b["package"], NAME) and is_int(b["severity"], 0, 100)
             and is_int(b["likelihood"], 0, 1000) and is_int(b["day"]))
        need(type(b["ranges"]) is list and 1 <= len(b["ranges"]) <= 10)
        for r in b["ranges"]:
            obj(r, ("introduced", "fixed")); need(all(r[k] is None or key(e, r[k]) is not None for k in r))
            need(None in r.values() or key(e, r["introduced"]) < key(e, r["fixed"]))

    def check_scan(self, b):
        obj(b, ("day", "packages")); need(is_int(b["day"]) and type(b["packages"]) is list)
        for p in b["packages"]:
            obj(p, ("package", "version"), ("ecosystem",)); need(is_str(p["package"], NAME) and key(eco_of(p), p["version"]) is not None)
        need(len({(eco_of(p), p["package"]) for p in b["packages"]}) == len(b["packages"]))

    def check_freeze(self, b):
        obj(b, ("deployment_id", "from", "until", "day")); need(is_str(b["deployment_id"], ID))
        need(is_int(b["day"]) and is_int(b["from"], b["day"]) and is_int(b["until"], b["from"]))

    # -- effects -------------------------------------------------------------------------------
    def do_release(self, _, b, __):
        e = eco_of(b); k = key(e, b["version"]); rel = self.releases.setdefault((e, b["package"]), {})
        if k in rel: raise Err(409, "already_released")
        rel[k] = b["version"]
        return 201, {"release": dict(b, ecosystem=e)}

    def do_yank(self, _, b, __):
        p = (eco_of(b), b["package"]); k = key(p[0], b["version"])
        if k not in self.releases.get(p, ()): raise Err(409, "unknown_release")
        if (p, k) in self.yanked: raise Err(409, "already_yanked")
        self.yanked.add((p, k))
        return 200, {"yank": dict(b, ecosystem=p[0], version=self.releases[p][k])}

    def do_freeze(self, _, b, __):
        d = self.deps.get(b["deployment_id"])
        if d is None or self.caller[0] == "team" and d["team_id"] != self.caller[1]: raise Err(404, "not_found")
        self.freezes.setdefault(b["deployment_id"], []).append((b["from"], b["until"]))
        return 201, {"freeze": dict(b)}

    def new_adv(self, b):
        return dict(super().new_adv(b), ecosystem=eco_of(b))

    def do_scan(self, d, b, _):
        runs = {(eco_of(p), p["package"]): p["version"] for p in b["packages"]}
        for p, v in runs.items():
            if key(p[0], v) not in self.releases.get(p, ()): raise Err(409, "unknown_release")
        d["runs"] = runs; d["scan"] = b["day"]; self.sync(b["day"])
        return 200, {"deployment": self.dep(d)}

    # -- exposures -----------------------------------------------------------------------------
    def pkg(self, a): return a["ecosystem"], a["package"]

    def sync(self, day):
        hold = {(d["deployment_id"], a["advisory_id"]) for d in self.deps.values() for a in self.advs.values()
                if self.pkg(a) in d["runs"] and inside(a["ecosystem"], d["runs"][self.pkg(a)], a["ranges"])}
        self.open = {k: v for k, v in self.open.items() if k in hold}
        for k in hold - set(self.open):
            s = self.advs[k[1]]["severity"]
            self.open[k] = (day, day + (7 if s >= 90 else 30 if s >= 70 else 90 if s >= 40 else 180))

    def dep(self, d):
        return {"deployment_id": d["deployment_id"], "team_id": d["team_id"], "criticality": d["criticality"], "windows": list(d["windows"]),
                "packages": [{"ecosystem": e, "package": p, "version": d["runs"][e, p]} for e, p in sorted(d["runs"])], "last_scan_day": d["scan"]}

    def exposures(self, caller, _, q):
        need(q.get("ecosystem", "plain") in ECOS)
        return super().exposures(caller, _, q)

    def wanted(self, k, q):
        return "ecosystem" not in q or self.advs[k[1]]["ecosystem"] == q["ecosystem"]

    def row(self, k):
        a, (o, f) = self.advs[k[1]], self.open[k]
        return {"deployment_id": k[0], "advisory_id": k[1], "ecosystem": a["ecosystem"], "package": a["package"],
                "version": self.deps[k[0]]["runs"][self.pkg(a)], "opened_day": o, "fix_by": f,
                "exploited": a["exploited_day"] is not None, "overdue": self.day > f}

    # -- plans ---------------------------------------------------------------------------------
    def allowed(self, dep, p, day):
        """Version keys that rule 3 allows for this deployment and package on this day, oldest first."""
        d = self.deps[dep]
        if p not in d["runs"] or day % 7 not in d["windows"] or any(a <= day <= b for a, b in self.freezes.get(dep, ())): return []
        return sorted(k for k in self.releases.get(p, ()) if k > key(p[0], d["runs"][p]) and (p, k) not in self.yanked)

    def closes(self, p, k, adv):
        return not inside(p[0], self.releases[p][k], self.advs[adv]["ranges"])

    @staticmethod
    def slots_of(ups):
        """ups: (deployment, package, version key). Plain upgrades take one slot each, others share."""
        return len({(p, k, d if p[0] == "plain" else None) for d, p, k in ups})

    def judge_plan(self, day, slots, body):
        def fault(m): raise PlanFault(f"day {day} slots {slots}: {m}")
        if type(body) is not dict or set(body) != {"plan"} or type(body["plan"]) is not dict or \
                set(body["plan"]) != {"day", "slots", "upgrades"} or body["plan"]["day"] != day or body["plan"]["slots"] != slots:
            fault(f"shape {json.dumps(body)[:200]}")
        ups, took = body["plan"]["upgrades"], []
        if type(ups) is not list: fault("upgrades is not a list")
        for u in ups:
            if type(u) is not dict or set(u) != {"deployment_id", "ecosystem", "package", "version"}: fault(f"upgrade shape {u}")
            d, p = u["deployment_id"], (u["ecosystem"], u["package"])
            if d not in self.deps: fault(f"unknown deployment {u}")
            if day % 7 not in self.deps[d]["windows"]: fault(f"outside windows {u} (rule 3)")
            if any(a <= day <= b for a, b in self.freezes.get(d, ())): fault(f"deployment is frozen {u} (rule 3)")
            if p not in self.deps[d]["runs"]: fault(f"package not run {u} (rule 3)")
            k = key(p[0], u["version"])
            if k is None or k not in self.releases.get(p, ()): fault(f"version not released {u} (rule 3)")
            if (p, k) in self.yanked: fault(f"version is yanked {u} (rule 3)")
            if k <= key(p[0], self.deps[d]["runs"][p]): fault(f"not newer than {self.deps[d]['runs'][p]} {u} (rule 3)")
            if any((d, p) == x[:2] for x in took): fault(f"two upgrades for {d} {p} (rule 3)")
            took.append((d, p, k))
        used = self.slots_of(took)
        if used > slots: fault(f"upgrades take {used} slots (rule 3)")
        if used < slots:
            for d, a in sorted(self.open):
                p = self.pkg(self.advs[a])
                if not any((d, p) == x[:2] for x in took):
                    c = [k for k in self.allowed(d, p, day) if self.closes(p, k, a)]
                    if c: fault(f"{used} slots taken but {d} {p} -> {self.releases[p][c[0]]} would close {a} (rule 4)")
        return copy.deepcopy(ups)

    def baseline(self, day, slots):
        took = []
        for d, a in sorted(self.open, key=lambda k: (-self.weight(k, day), k)):
            p = self.pkg(self.advs[a])
            if any((d, p) == x[:2] for x in took): continue
            c = [k for k in self.allowed(d, p, day) if self.closes(p, k, a) and self.slots_of(took + [(d, p, k)]) <= slots]
            if c: took.append((d, p, c[0]))
        return [{"deployment_id": d, "ecosystem": p[0], "package": p[1], "version": self.releases[p][k]} for d, p, k in took]


if __name__ == "__main__":
    import model
    oracle.serve(int(sys.argv[2]), model.Model)
