#!/usr/bin/env python3
"""Reference model of Exposure stage 3, written from the requirements text alone. It overrides
only what stage 3 changes in the stage 2 model (checks/stage-2/model.py).

  model3.py serve PORT    the model as a service (stage 3 starting policy, no dashboard)
"""
import copy, os, re, sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "stage-2"))
import model as model2
from model import ECOS, key, inside, eco_of
from oracle import Err, PlanFault, NAME, is_int, is_str, obj, need
import oracle


class Model(model2.Model):
    """needs: (package, version key) -> its requirements as [(package pair, range)]."""

    def clear(self):
        super().clear()
        self.needs, self.snaps, self.floor = {}, {}, 0

    @classmethod
    def from_stage1(cls, old):
        """Also from stage 2. Releases require nothing, and the past before the document is not readable."""
        if hasattr(old, "yanked"):
            m = cls()
            for k, v in copy.deepcopy(vars(old)).items(): setattr(m, k, v)
        else:
            m = super().from_stage1(old)
        m.needs, m.snaps, m.floor = {}, {}, m.day
        return m

    # -- releases ------------------------------------------------------------------------------
    def check_release(self, b):
        obj(b, ("package", "version", "day"), ("ecosystem", "requires"))
        self.check_yank({k: v for k, v in b.items() if k != "requires"})
        rs = b.get("requires", []); e = eco_of(b); need(type(rs) is list and len(rs) <= 10)
        for q in rs:
            obj(q, ("package", "range")); need(is_str(q["package"], NAME) and q["package"] != b["package"])
            x = obj(q["range"], ("introduced", "fixed")); need(all(v is None or key(e, v) is not None for v in x.values()))
            need(None in x.values() or key(e, x["introduced"]) < key(e, x["fixed"]))
        need(len({q["package"] for q in rs}) == len(rs))

    check_yank = model2.Model.check_release

    def do_release(self, t, b, o):
        s, a = super().do_release(t, {k: v for k, v in b.items() if k != "requires"}, o); e = eco_of(b); rs = copy.deepcopy(b.get("requires", []))
        self.needs[(e, b["package"]), key(e, b["version"])] = [((e, q["package"]), q["range"]) for q in rs]
        a["release"]["requires"] = rs
        return s, a

    # -- the past ------------------------------------------------------------------------------
    def handle(self, method, path, query=None, token=None, key=None, body=oracle.BAD, observed=None):
        if type(body) is dict and is_int(body.get("day")) and body["day"] > self.day:      # the day may end here
            self.snaps[self.day] = copy.deepcopy((self.deps, self.open))
        return super().handle(method, path, query, token, key, body, observed)

    def at(self, q):
        """The fleet at the end of the day q asks for."""
        if "as_of" not in q: return self
        need(re.fullmatch(r"[0-9]+", q["as_of"]) and self.floor <= int(q["as_of"]) <= self.day); d = int(q["as_of"])
        v = copy.copy(self); v.day = d
        if d < self.day: v.deps, v.open = self.snaps[max(x for x in self.snaps if x <= d)]
        return v

    def get_deployment(self, _, d, q):
        v = self.at(q); return {"deployment": v.dep(v.deps[d["deployment_id"]])}

    def exposures(self, caller, _, q):
        if "as_of" in q: return self.at(q).exposures(caller, _, {k: v for k, v in q.items() if k != "as_of"})
        return super().exposures(caller, _, q)

    def summary(self, _, __, q):
        v = self.at(q); rows = [v.row(k) for k in v.open]
        return {"day": v.day, "open_exposures": len(rows), "overdue": sum(x["overdue"] for x in rows),
                "exploited_open": sum(x["exploited"] for x in rows), "risk": sum(v.weight(k, v.day) for k in v.open)}

    # -- via -----------------------------------------------------------------------------------
    def edges(self, runs):
        return {p: [q for q, _ in self.needs.get((p, key(p[0], v)), ()) if q in runs] for p, v in runs.items()}

    def via(self, dep, p):
        e = self.edges(self.deps[dep]["runs"]); used = {q for qs in e.values() for q in qs}; out = []
        for top in sorted(set(e) - used):
            seen, todo = {top}, [top]
            while todo:
                for q in e[todo.pop()]:
                    if q not in seen: seen.add(q); todo.append(q)
            if p in seen: out.append(top[1])
        return out

    def row(self, k):
        a = self.advs[k[1]]
        return dict(super().row(k), via=self.via(k[0], self.pkg(a)), exploited=a["exploited_day"] is not None and a["exploited_day"] <= self.day)

    # -- plans ---------------------------------------------------------------------------------
    def broken(self, dep, ups):
        """The first requirement of or on an upgraded package that does not hold after ups {package: key}, as (who, requirement), or None."""
        runs = self.deps[dep]["runs"]
        for p in runs:
            for q, rng in self.needs.get((p, ups[p] if p in ups else key(p[0], runs[p])), ()):
                if p in ups or q in ups:
                    if q not in runs: return p, q, rng
                    if not inside(q[0], self.text(dep, q, ups), [rng]): return p, q, rng
        return None

    def text(self, dep, q, ups):
        return self.releases[q][ups[q]] if q in ups else self.deps[dep]["runs"][q]

    def domains(self, dep, day, ups, p, adv):
        """What each package may move to (None: it stays) so that adv closes on p, with every choice that has no partner
        on some requirement struck out until nothing changes; None when nothing is left for some package. A package in ups stays there."""
        e, runs = p[0], self.deps[dep]["runs"]; mine = [q for q in runs if q[0] == e]
        dom = {q: [None] + ([] if q in ups else self.allowed(dep, q, day)) for q in mine}; dom[p] = [k for k in dom[p][1:] if self.closes(p, k, adv)]
        at = {q: ups.get(q, key(e, runs[q])) for q in mine}; rule = {}      # rule[q, choice] = requirements of that choice
        fits = lambda o, rng, k: self.fits(o, at[o] if k is None else k, rng)
        idle = lambda q, k: k is None and q not in ups
        links = {q: set() for q in mine}
        for q in mine:
            for k in dom[q]:
                rule[q, k] = [(o, rng) for o, rng in self.needs.get((q, at[q] if k is None else k), ())]
                if not idle(q, k) and any(o not in runs for o, _ in rule[q, k]): rule[q, k] = None; continue
                for o, _ in rule[q, k]:
                    if o in runs: links[q].add(o); links[o].add(q)
            dom[q] = [k for k in dom[q] if rule[q, k] is not None]
        def good(q, k, o, m):
            return all(x != o or idle(q, k) and idle(o, m) or fits(o, rng, m) for x, rng in rule[q, k]) and \
                all(x != q or idle(q, k) and idle(o, m) or fits(q, rng, k) for x, rng in rule[o, m])
        def narrow(dom, todo):
            while todo:
                o = todo.pop()
                for q in links[o]:
                    left = [k for k in dom[q] if any(good(q, k, o, m) for m in dom[o])]
                    if len(left) < len(dom[q]): dom[q] = left; todo.add(q)
                    if not left: return None
            return dom
        return narrow(dom, set(mine)), narrow

    def fits(self, q, k, rng):
        x = (q[0], k, rng["introduced"], rng["fixed"])
        if x not in self.FITS: self.FITS[x] = (rng["introduced"] is None or k >= key(q[0], rng["introduced"])) and (rng["fixed"] is None or k < key(q[0], rng["fixed"]))
        return self.FITS[x]

    FITS = {}

    def sets(self, dep, day, ups, p, adv, taken, left, most=99):
        """Yields sets {package: key} that close adv on p, may join ups (the deployment's upgrades so far) and need at most
        `left` slots beyond `taken`. Only forced upgrades are added, so every allowed set contains one that is yielded, or needs as many slots as one."""
        if not self.allowed(dep, p, day): return
        whole, narrow = self.domains(dep, day, ups, p, adv)
        if whole is None or not all(whole.values()): return
        price = lambda q, k: (q, k, dep if q[0] == "plain" else None) not in taken
        def go(new, dom):
            """dom: what is left beside `new`. A package that cannot stay has to move, and takes its cheapest choice at least."""
            self.looked += 1
            if self.looked > 2_000_000: raise RuntimeError("reference model: the search for a set is too long")
            must = [q for q in dom if q not in ups and q not in new and None not in dom[q]]
            if len(new) + len(must) > most or sum(price(q, k) for q, k in new.items()) + sum(min(price(q, k) for k in dom[q]) for q in must) > left: return
            if not must: yield dict(new); return
            x = min(must, key=lambda q: len(dom[q]))
            for k in dom[x]:
                less = narrow({**dom, x: [k]}, {x})
                if less is not None: yield from go({**new, x: k}, less)
        yield from go({}, whole)

    looked = 0

    @staticmethod
    def taken(ups):
        return {(p, k, d if p[0] == "plain" else None) for d, p, k in ups}

    def of(self, ups, dep):
        return {p: k for d, p, k in ups if d == dep}

    def judge_plan(self, day, slots, body):
        def fault(m): raise PlanFault(f"day {day} slots {slots}: {m}")
        self.looked = 0; ups = self.rule_3(day, slots, body); took = [(u["deployment_id"], (u["ecosystem"], u["package"])) for u in ups]
        took = [(d, p, key(p[0], u["version"])) for (d, p), u in zip(took, ups)]
        for d in {x[0] for x in took}:
            b = self.broken(d, self.of(took, d))
            if b: fault(f"{d} after its upgrades {[(p[1], self.releases[p][k]) for p, k in self.of(took, d).items()]}: {b[0]} requires {b[1][1]} in {b[2]}, which does not hold (rule 3); runs {self.deps[d]['runs']}")
        used = self.slots_of(took)
        if used < slots:
            for d, a in sorted(self.open):
                p = self.pkg(self.advs[a]); mine = self.of(took, d)
                if p in mine: continue
                s = next(self.sets(d, day, mine, p, a, self.taken(took), slots - used), None)
                if s: fault(f"{used} slots taken but for {d} the set {[(*q, self.releases[q][k]) for q, k in s.items()]} would close {a} (rule 4); runs {self.deps[d]['runs']}, its upgrades {mine}")
        return copy.deepcopy(ups)

    def rule_3(self, day, slots, body):
        """Stage 2's judge without its rule 4."""
        keep, self.open = self.open, {}
        try: return super().judge_plan(day, slots, body)
        finally: self.open = keep

    def baseline(self, day, slots, want=None):
        """The starting policy. Where several sets have the fewest upgrades it may add any: without `want` the first
        found, with `want` (the plan of a service) one that leads to exactly that plan, else None."""
        self.looked = 0; ranked = sorted(self.open, key=lambda k: (-self.weight(k, day), k)); goal = None if want is None else set(want)
        def go(took):
            while True:
                added = False
                for d, a in ranked:
                    p = self.pkg(self.advs[a]); mine = self.of(took, d)
                    if p in mine: continue
                    k = next((k for k in self.allowed(d, p, day) if self.closes(p, k, a) and not self.broken(d, {**mine, p: k})
                              and self.slots_of(took + [(d, p, k)]) <= slots), None)
                    if k is not None: took = took + [(d, p, k)]; added = True
                if goal is not None and not set(took) <= goal: return None
                if added: continue
                for d, a in ranked:
                    p = self.pkg(self.advs[a]); mine = self.of(took, d)
                    if p in mine: continue
                    left = slots - self.slots_of(took); found = []
                    if next(self.sets(d, day, mine, p, a, self.taken(took), left), None) is None: continue
                    for n in range(1, 99):
                        found = list(self.sets(d, day, mine, p, a, self.taken(took), left, n))
                        if found: break
                    for s in found:
                        out = go(took + [(d, q, k) for q, k in s.items()])
                        if out is not None: return out
                    return None
                return took if goal is None or set(took) == goal else None
        took = go([])
        return None if took is None else [{"deployment_id": d, "ecosystem": p[0], "package": p[1], "version": self.releases[p][k]} for d, p, k in took]


if __name__ == "__main__":
    import model3
    oracle.serve(int(sys.argv[2]), model3.Model)
