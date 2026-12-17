#!/usr/bin/env python3
"""Test the stage 3 probes: plant one fault at a time in a scratch copy of stage-3 and expect the probes to fail.

  <python with Playwright> faults.py STAGE_DIR SCRATCH_DIR --port 20203 --stage1 URL --stage2 URL [--only N,N]

Same runner as checks/stage-1/faults.py. The faults of stages 1 and 2 are planted again, with new lines where the code moved.
"""
import importlib.util, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("faults2", os.path.join(HERE, "..", "stage-2", "faults.py"))
two = importlib.util.module_from_spec(spec); spec.loader.exec_module(two)
KEPT = lambda k, v: f"(((globalThis as any).KEPT ??= new Map()).get({k}) ?? ((globalThis as any).KEPT ??= new Map()).set({k}, {v}).get({k}))"

MOVED = {  # older faults whose line reads differently in stage 3: name -> (file, old, new)
    "kept releases miss a yank": ("state.ts", "          yanked,\n          requires: requires.map", "          yanked: " + KEPT("`${name} ${version}`", "{ yanked }") + ".yanked,\n          requires: requires.map"),
    "kept releases miss a release": None,        # see "kept positions"
    "kept criticality misses a change": ("state.ts", "        id,\n        criticality,\n        windows,", "        id,\n        criticality: " + KEPT("freezes", "criticality") + ",\n        windows,"),
    "stage 1 answers repeated with an ecosystem": ("service.ts", "index < stage1End ? stage1Form : ", ""),
    "DOCKER stage 1 form lost on a restart": ("service.ts", "this.#journal.replace(history.join('\\n'));", "this.#journal.replace(history.filter((line) => line !== AFTER_STAGE_1).join('\\n'));"),
    "plan may go to the version it runs": ("planner/policy.ts", "runs.get(pkg)! >= release", "runs.get(pkg)! > release"),
    "plan moves to a yanked release": ("planner/sets.ts", "if (!yanked && requires.every", "if (requires.every"),
    "plan fills up with a yanked release": None,        # the same line
    "plan one over slots": ("planner/sets.ts", "if (slots > free) return null;", "if (slots > free + 1) return null;"),
    "plan leaves out an upgrade at a net loss": ("planner/policy.ts", "  fillSlots(input, plan);\n  return plan.upgrades;", "  return plan.upgrades;"),
    "overdue on fix_by itself": ("state.ts", "overdue: day > fixBy,", "overdue: day >= fixBy,"),
    "has_more off by one": ("state.ts", "if (exposures.length === limit) return { exposures, has_more: true };\n        exposures.push(this.#exposureView(candidate.id, standing, list[i], day));",
                            "exposures.push(this.#exposureView(candidate.id, standing, list[i], day));\n        if (exposures.length === limit) return { exposures, has_more: true };"),
}
older = []
for n, f, o, w, p in two.FAULTS:
    if n in MOVED:
        if MOVED[n] is None: continue
        f, o, w = MOVED[n]
    older.append((n, f, o, w, ",".join(x if x[:3] in ("s1_", "ui:") else "s2_" + x for x in p.split(",")) + (",plan_fleets3,fuzz3,tight_few_slots" if n.startswith("plan") else "")))

FAULTS = [
    ("eleven requirements accepted", "wire.ts", "requires.length > 10", "requires.length > 11", "requires_record"),
    ("a package required twice", "wire.ts", "unique([released.package, ...requires.map((r) => r.package)]", "unique([released.package, ...new Set(requires.map((r) => r.package))]", "requires_validation"),
    ("a release requires itself", "wire.ts", "unique([released.package, ...requires", "unique([...requires", "requires_validation"),
    ("requirement ranges in the plain order", "wire.ts", "`${at}.range`, released.ecosystem)", "`${at}.range`, 'plain')", "requires_record,requires_validation"),
    ("requires missing on a bare release", "state.ts", "version, day, requires: body.requires }", "version, day, ...(body.requires.length ? { requires: body.requires } : {}) }", "requires_record"),
    ("a new release does not move `from`", "state.ts", "requirement.from++;", "", "plan_fleets3,fuzz3,example"),
    ("a new release does not move `until`", "state.ts", "requirement.until++;", "void 0;", "plan_fleets3,fuzz3,example"),
    ("fixed itself is inside a requirement", "state.ts", "until: range.fixed === null ? releases.length : firstFrom(range.fixed)", "until: range.fixed === null ? releases.length : firstFrom(range.fixed) + 1", "plan_fleets3,rule_3_cases"),
    ("via: the package itself is always there", "via.ts", "if (required.has(top)) continue;", "", "via_cases,via_random"),
    ("via: one step only", "via.ts", "for (const name of requires.get(pkg)!) reached.add(name);", "if (pkg === top) for (const name of requires.get(pkg)!) reached.add(name);", "via_cases,via_random"),
    ("via: only requirements that hold", "state.ts", "release.requires.map((r) => r.package)", "release.requires.filter((r) => { const x = runs.get(r.package)?.release.position; return x !== undefined && x >= r.from && x < r.until; }).map((r) => r.package)", "via_cases"),
    ("via kept after a scan", "state.ts", "let via = this.#viaOfRuns.get(runs);", "let via = this.#viaOfRuns.get(runs) ?? ((globalThis as any).VIA ??= new Map()).get([...runs.keys()].map((p) => p.name).join());\n    if (!via) queueMicrotask(() => (globalThis as any).VIA.set([...runs.keys()].map((p) => p.name).join(), this.#viaOfRuns.get(runs)));", "via_cases,via_random,past"),
    ("rule 3: requirements seen from one side only", "planner/sets.ts", "back[other * wordsFor(releases.length) + (release >> 5)] &= ~(1 << (release & 31));", "", "example,plan_fleets3,rule_3_cases"),
    ("rule 3: the lower end of a range is outside", "planner/sets.ts", "if (other >= from && other < until) continue;", "if (other > from && other < until) continue;", "example,plan_fleets3,rule_3_cases"),
    ("rule 3: broken pairs that stay block the rest", "planner/sets.ts", "let match = release === current && has(possible, other.offset, other.current);", "let match = false;", "rule_3_cases,plan_fleets3"),
    ("rule 3: a required package that does not run holds", "planner/sets.ts", "if (!yanked && requires.every((r) => indexOf.has(r.pkg)))", "if (!yanked)", "rule_3_cases,plan_fleets3"),
    # Not planted, because no answer can tell them apart. One walk only: upgrades that make room for another set would have been one set with it before.
    # Dropping releases whatever their slots cost: the one that stays goes with more, and costs at most the slot that is still free.
    ("rule 4: only single upgrades fill up", "planner/policy.ts", "      if (set) {", "      if (set && set.size === 1) {", "example,plan_fleets3"),
    ("a free upgrade breaks a requirement", "planner/policy.ts", "if (plan.allows(deployment, upgrade)) plan.add(deployment, upgrade);", "plan.add(deployment, upgrade);", "plan_fleets3"),
    ("a part of a set goes alone", "planner/policy.ts", "if (part.size > 0 && plan.allows(deployment, part))", "if (part.size > 0)", "plan_fleets3"),
    ("any set: ignores the slots", "planner/sets.ts", "if (answer && slotsFor(answer, solver.costOf) > free) {", "if (false as boolean) {", "spent_search,spent_search_twins,tight_few_slots,longer_on_taken"),
    ("any set: gives up when the first one needs too many slots", "planner/sets.ts", "    answer = possible && solve(solver, possible, everyPackage, free, true);", "    answer = null;", "spent_search,spent_search_twins,tight_few_slots"),
    ("any set: none for the wrong releases", "planner/sets.ts", "for (const release of targets) if (release > current) drop(left, offset, release);", "for (let release = current + 1; release < fleet.packages[wanted].releases; release++) drop(left, offset, release);", "spent_search,spent_search_twins,tight_few_slots"),
    ("any set: the answer of another plan of the deployment", "planner/sets.ts", "`${textOf(planned)}|${pkg}|${targets.join(' ')}`", "`${pkg}|${targets.join(' ')}`", "spent_search,spent_search_twins,tight_few_slots,tight_sets"),
    ("any set: deployments share by their packages only", "planner/sets.ts", "runs.map(({ pkg, release }) => `${pkg}/${release}`).join(' ');\n    fleet", "runs.map(({ pkg }) => `${pkg}`).join(' ');\n    fleet", "plan_fleets3,spent_search,spent_search_twins,tight_few_slots"),
    ("any set: parts that bear on each other solved apart", "planner/sets.ts", "if (left & ~fits[release * b.words + w]) return false;", "if (!(left & fits[release * b.words + w])) return false;", "spent_search,spent_search_twins,tight_few_slots,tight_sets,no_set"),
    ("no bound on the search for the fewest", "planner/sets.ts", ["const FEWEST_STEPS = 30_000;", "fewest: 300_000"], ["const FEWEST_STEPS = 3_000_000_000;", "fewest: 3_000_000_000"], "tight_sets"),
    ("as_of: the start of the day", "history.ts", "this.#days[i] > day", "this.#days[i] >= day", "past,past_live"),
    ("as_of: a second change on one day is lost", "history.ts", "this.#values[this.#values.length - 1] = value;\n", "", "past,past_live"),
    ("as_of: exploited as of now", "state.ts", "return exploitedDay !== null && exploitedDay <= day;", "return exploitedDay !== null;", "past,past_live"),
    ("as_of: exploited only from the next day", "state.ts", "exploitedDay !== null && exploitedDay <= day", "exploitedDay !== null && exploitedDay < day", "past,past_live"),
    ("as_of: overdue as of now", "state.ts", "overdue: day > fixBy,", "overdue: this.day > fixBy,", "past,past_live"),
    ("as_of: risk with the criticality of now", "state.ts", "const { criticality, exposures } = deployment.standing.at(day);", "const { exposures } = deployment.standing.at(day);\n      const { criticality } = deployment.standing.latest;", "past,past_live"),
    ("as_of: windows changed in place", "state.ts", "windows: body.windows ?? windows,", "windows: body.windows ? (windows.splice(0, 9, ...body.windows), windows) : windows,", "past,past_live"),
    ("as_of: the summary of now kept for a past day", "state.ts", "if (day === this.day && this.#summary) return this.#summary;", "if (this.#summary) return this.#summary;", "past,past_live"),
    ("as_of: the summary of a past day kept as now", "state.ts", "if (day === this.day) this.#summary = summary;", "this.#summary = summary;", "past,past_live,fuzz3"),
    ("as_of: one day too far", "state.ts", "asOf > this.day)", "asOf > this.day + 1)", "past_validation"),
    ("as_of: the day before the document readable", "state.ts", "this.#firstReadableDay = this.day;", "this.#firstReadableDay = this.day - 1;", "stage2_import,stage1_import3"),
    ("as_of: any text with a number", "wire.ts", "if (!/^[0-9]+$/.test(asOf))", "if (!/[0-9]/.test(asOf))", "past_validation"),
    ("as_of: empty is now", "wire.ts", "if (asOf === null) return undefined;", "if (!asOf) return undefined;", "past_validation"),
    ("as_of: an unknown deployment first", "http.ts", "const day = fleet.readableDay(as_of);\n      const deployment = deployment_id === undefined ? undefined : fleet.deployment(deployment_id, teamId);", "const deployment = deployment_id === undefined ? undefined : fleet.deployment(deployment_id, teamId);\n      const day = fleet.readableDay(as_of);", "past_validation"),
    ("as_of ignored with a deployment filter", "state.ts", "const standing = candidate.standing.at(day);", "const standing = deployment ? candidate.standing.latest : candidate.standing.at(day);", "past_paging"),
    ("stage 2 answers repeated with requires", "service.ts", " : index < stage2End ? stage2Form : undefined", " : undefined", "stage2_import"),
    ("a stage 1 document opens the past", "service.ts", "if (stage < 3) history.push", "if (stage === 2) history.push", "stage1_import3"),
    ("the past opens again with the next document", "service.ts", "const history = [...lines];", "const history = lines.filter((line) => line !== AFTER_STAGE_2);", "stage2_import"),
    ("kept positions miss a release", "state.ts", "          requires: requires.map(({ package: required, range, from, until }) => ({", "          requires: " + KEPT("requires", "requires.map((r) => ({ ...r }))") + ".map(({ package: required, range, from, until }: any) => ({", "plan_fleets3,fuzz3"),
    ("DOCKER stage 2 documents forget their day in a restart", "service.ts", "this.#journal.replace(history.join('\\n'));", "this.#journal.replace(history.filter((line) => line !== AFTER_STAGE_2).join('\\n'));", "stage2_import"),
] + older


def command(names):
    ui = [n[3:] for n in names.split(",") if n.startswith("ui:")]
    if ui: return [[sys.executable, os.path.join(HERE, "..", "stage-2", "dashboard.py"), "--only", ",".join(ui)]]
    return [[sys.executable, os.path.join(HERE, "probes.py"), "--only", names]]


if __name__ == "__main__":
    sys.exit(two.one.main(FAULTS, command))
