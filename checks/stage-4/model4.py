#!/usr/bin/env python3
"""Reference model of Exposure stage 4, written from the requirements text alone. It overrides
only what stage 4 changes in the stage 3 model (checks/stage-3/model3.py).

Every accepted request is an entry of `log`. The state at a moment is made by walking the entries in
order of day, then of acceptance. `known` walks only the entries before the first one dated later.

  model4.py serve PORT    the model as a service (stage 4 starting policy, no dashboard)
"""
import copy, os, re, sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "stage-3"))
import model3, oracle
from model3 import ECOS, PlanFault, key, inside, eco_of
from oracle import Err, ID, is_int, is_str, obj, need

LATE = 14


def days_for(s): return 7 if s >= 90 else 30 if s >= 70 else 90 if s >= 40 else 180


class Model(model3.Model):
    ROUTES = model3.Model.ROUTES + [("POST", re.compile(r"/advisories/([^/]+)/amendments"), "adv_amend", ("feed",)),
                                    ("POST", re.compile(r"/advisories/([^/]+)/withdrawal"), "adv_withdraw", ("feed",)),
                                    ("POST", re.compile(r"/acceptances"), "accept", ("team", "ops"))]

    def clear(self):
        super().clear(); self.log, self.accs, self.start, self.late_floor, self.old_days = [], [], None, 0, {}

    def reset(self, b):
        out = super().reset(b)
        if out[0] == 204: self.begin()
        return out

    def begin(self):
        """The state before the first entry of the log."""
        self.start = copy.deepcopy((self.deps, self.advs, self.open))

    @classmethod
    def from_stage1(cls, old):
        """Also from stages 2 and 3. Nothing was amended, withdrawn or accepted; the days before the document's highest are final."""
        if hasattr(old, "needs"):
            m = cls()
            for k, v in copy.deepcopy(vars(old)).items(): setattr(m, k, v)
        else: m = super().from_stage1(old)
        for a in m.advs.values(): a.update(amended_day=None, withdrawn_day=None)
        m.log, m.accs, m.late_floor, m.old_days, m.snaps = [], [], m.day, m.snaps, {}
        m.begin(); return m

    def lowest_day(self, name):
        return max(self.late_floor, self.day - LATE) if name == "scan" else self.day

    # -- the log -------------------------------------------------------------------------------
    def handle(self, *a, **k):
        return oracle.Model.handle(self, *a, **k)      # without stage 3's copies at the end of each day

    def accepted(self, name, body):
        if not self.log or self.log[-1][2] is not body: self.log.append((body["day"], "other", body, None))

    def enter(self, kind, body, what):
        """Add an entry, then bring the present up to date: the last moment by itself, an earlier one by walking everything again."""
        e = (body["day"], kind, body, what); last = all(body["day"] >= x[0] for x in self.log[-1:]) and body["day"] >= self.day
        self.log.append(e)
        if last: self.apply(e)
        else:
            v = self.view(self.day, self.log); self.deps, self.advs, self.open = v.deps, v.advs, v.open

    def view(self, day, log):
        """The fleet at the end of `day`, when the entries of `log` are all that was ever accepted."""
        v = copy.copy(self); v.day = day; deps, advs, opened = copy.deepcopy(self.start)
        v.deps, v.advs, v.open = deps, advs, opened
        if day < self.late_floor: v.deps, v.open = copy.deepcopy(self.old_days[max(x for x in self.old_days if x <= day)])
        for e in sorted((e for e in log if e[0] <= day), key=lambda e: e[0]): v.apply(e)
        v.accs = [e[3] for e in log if e[1] == "accept"]
        for e in log:
            if e[1] == "flag" and e[3][0] in v.advs: v.advs[e[3][0]]["exploited_day"] = e[3][1]
        return v

    def apply(self, e):
        day, kind, _, x = e
        if kind == "scan": self.deps[x[0]].update(runs=dict(x[1]), scan=day); self.hold(day, [x[0]], self.advs)
        elif kind == "publish": self.advs[x["advisory_id"]] = copy.deepcopy(x); self.hold(day, self.deps, [x["advisory_id"]])
        elif kind == "amend":
            self.advs[x[0]].update(copy.deepcopy(x[1]), amended_day=day); self.hold(day, self.deps, [x[0]])
        elif kind == "withdraw": self.advs[x]["withdrawn_day"] = day; self.hold(day, self.deps, [x])
        elif kind == "change": self.deps[x[0]].update(copy.deepcopy(x[1]))
        elif kind == "flag": self.advs[x[0]]["exploited_day"] = x[1]
        elif kind == "accept" and x not in self.accs: self.accs = self.accs + [x]

    def hold(self, day, deps, advs):
        """Rule 2 for these pairs after a request of `day`."""
        for a in list(advs):
            r = self.advs[a]; p = self.pkg(r)
            for d in list(deps):
                runs = self.deps[d]["runs"]; k = (d, a)
                if r["withdrawn_day"] is None and p in runs and inside(p[0], runs[p], r["ranges"]):
                    first = self.open[k][0] if k in self.open else day; self.open[k] = (first, first + days_for(r["severity"]))
                else: self.open.pop(k, None)

    # -- bodies --------------------------------------------------------------------------------
    def check_adv_amend(self, b):
        obj(b, ("day",), ("ranges", "severity")); need(is_int(b["day"]) and len(b) > 1)
        if "severity" in b: need(is_int(b["severity"], 0, 100))
        # the ranges are read in the ecosystem of the advisory in the path
        if "ranges" in b:
            e = self.target["ecosystem"]; self.check_advisory({"advisory_id": "x", "package": "x", "severity": 0, "likelihood": 0, "day": 0, "ecosystem": e, "ranges": b["ranges"]})

    def check_adv_withdraw(self, b): obj(b, ("day",)); need(is_int(b["day"]))

    def check_exploited(self, b):
        obj(b, ("day",), ("since",)); need(is_int(b["day"])); need("since" not in b or is_int(b["since"], 0, b["day"]))

    def check_accept(self, b):
        obj(b, ("deployment_id", "advisory_id", "until", "day")); need(is_str(b["deployment_id"], ID) and is_str(b["advisory_id"], ID))
        need(is_int(b["day"]) and is_int(b["until"], b["day"]))

    def _handle(self, method, path, *a):
        hit = re.fullmatch(r"/advisories/([^/]+)/amendments", path); self.target = self.advs.get(hit.group(1)) if hit else None
        return super()._handle(method, path, *a)

    # -- effects -------------------------------------------------------------------------------
    def new_adv(self, b): return dict(super().new_adv(b), amended_day=None, withdrawn_day=None)

    def do_advisory(self, _, b, __):
        if b["advisory_id"] in self.advs: raise Err(409, "already_exists")
        self.enter("publish", b, self.new_adv(b)); return self.shown(b["advisory_id"], 201)

    def shown(self, a, status=200): return status, {"advisory": copy.deepcopy(self.advs[a])}

    def standing(self, a):
        if a["withdrawn_day"] is not None: raise Err(409, "withdrawn")
        return a["advisory_id"]

    def do_adv_amend(self, a, b, _):
        i = self.standing(a); self.enter("amend", b, (i, {k: b[k] for k in ("ranges", "severity") if k in b})); return self.shown(i)

    def do_adv_withdraw(self, a, b, _):
        i = self.standing(a); self.enter("withdraw", b, i); return self.shown(i)

    def do_exploited(self, a, b, _):
        i = self.standing(a); day = b.get("since", b["day"])
        if a["exploited_day"] is not None: raise Err(409, "already_exploited")
        if day < a["published_day"]: raise Err(409, "before_publication")
        self.enter("flag", b, (i, day)); return self.shown(i)

    def do_scan(self, d, b, _):
        runs = {(eco_of(p), p["package"]): p["version"] for p in b["packages"]}; i = d["deployment_id"]
        for p, v in runs.items():
            if key(p[0], v) not in self.releases.get(p, ()): raise Err(409, "unknown_release")
        self.enter("scan", b, (i, runs)); return 200, {"deployment": self.dep(self.deps[i])}

    def do_change(self, d, b, _):
        i = d["deployment_id"]; self.enter("change", b, (i, {k: b[k] for k in ("criticality", "windows") if k in b})); return 200, {"deployment": self.dep(self.deps[i])}

    def do_accept(self, _, b, __):
        d = self.deps.get(b["deployment_id"]); k = (b["deployment_id"], b["advisory_id"])
        if d is None or self.caller[0] == "team" and d["team_id"] != self.caller[1]: raise Err(404, "not_found")
        if k not in self.open: raise Err(409, "not_exposed")
        self.enter("accept", b, (*k, b["day"], b["until"], len(self.log)))
        return 201, {"acceptance": {"deployment_id": k[0], "advisory_id": k[1], "from": b["day"], "until": b["until"]}}

    # -- reads ---------------------------------------------------------------------------------
    def at(self, q):
        if "as_of" not in q: need("known" not in q); return self
        need(re.fullmatch(r"[0-9]+", q["as_of"]) and self.floor <= int(q["as_of"]) <= self.day); d, log = int(q["as_of"]), self.log
        if "known" in q:
            need(re.fullmatch(r"[0-9]+", q["known"]) and max(d, self.late_floor) <= int(q["known"]) <= self.day)
            log = log[:next((i for i, e in enumerate(log) if e[0] > int(q["known"])), len(log))]
        return self.view(d, log)

    def get_deployment(self, t, d, q):
        return super().get_deployment(t, d, {k: v for k, v in q.items() if k != "known"})

    def exposures(self, caller, _, q):
        if "as_of" in q or "known" in q: return self.at(q).exposures(caller, _, {k: v for k, v in q.items() if k not in ("as_of", "known")})
        return super().exposures(caller, _, q)

    def accepted_until(self, k, day):
        return max((x[3] for x in self.accs if x[:2] == k and x[2] <= day <= x[3]), default=None)

    def row(self, k):
        x = super().row(k); u = self.accepted_until(k, self.day)
        return dict(x, accepted_until=u, overdue=x["overdue"] and u is None)

    def weight(self, k, day):
        return 0 if self.accepted_until(k, day) is not None else super().weight(k, day)

    # -- plans ---------------------------------------------------------------------------------
    def without_accepted(self, day, f, *a):
        keep, self.open = self.open, {k: v for k, v in self.open.items() if self.accepted_until(k, day) is None}
        try: return f(*a)
        finally: self.open = keep

    def judge_plan(self, day, slots, body): return self.without_accepted(day, super().judge_plan, day, slots, body)

    def baseline(self, day, slots, want=None): return self.without_accepted(day, super().baseline, day, slots, want)


if __name__ == "__main__":
    import model4
    oracle.serve(int(sys.argv[2]), model4.Model)
