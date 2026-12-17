#!/usr/bin/env python3
"""Test the stage 4 probes: plant one fault at a time in a scratch copy of stage-4 and expect the probes to fail.

  <python with Playwright> faults.py STAGE_DIR SCRATCH_DIR --port 20208 --stage1 URL --stage2 URL --stage3 URL [--only N,N]
  faults.py STAGE_DIR --fits                       only says which faults no longer find their line

Same runner as checks/stage-1/faults.py. The faults of stage 3 are planted again, with new lines where the code moved.
"""
import importlib.util, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("faults3", os.path.join(HERE, "..", "stage-3", "faults.py"))
three = importlib.util.module_from_spec(spec); spec.loader.exec_module(three)
runner = three.two.one

ECO = "if (ecosystem !== undefined && list[i].advisory.package.ecosystem !== ecosystem) continue;\n      "
ONE = "if (exposures.length === limit) return { exposures, has_more: true };\n      "
PUSH = "exposures.push(exposureView(candidate.id, standing, list[i], acceptances, reading));\n    "
KEPT = three.KEPT

MOVED = {  # older faults whose line reads differently in stage 4: name -> (file, old, new), or None when the fault is gone
    "via kept after a scan": ("views.ts", "let via = viaOfRuns.get(runs);", "let via = viaOfRuns.get(runs) ?? ((globalThis as any).VIA ??= new Map()).get([...runs.keys()].map((p) => p.name).join());\n  if (!via) queueMicrotask(() => (globalThis as any).VIA.set([...runs.keys()].map((p) => p.name).join(), viaOfRuns.get(runs)));"),
    "as_of: exploited as of now": ("views.ts", "exploitedDay !== null && exploitedDay <= day && flaggedDay! <= known;", "exploitedDay !== null && flaggedDay! <= known;"),
    "as_of: exploited only from the next day": ("views.ts", "exploitedDay <= day && flaggedDay!", "exploitedDay < day && flaggedDay!"),
    "as_of: overdue as of now": ("state.ts", ("this.day = Math.max(this.day, day);", "acceptedUntil === null && day > fixBy,"), ("this.day = Math.max(this.day, day);\n    (globalThis as any).NOW = this.day;", "acceptedUntil === null && (globalThis as any).NOW > fixBy,")),
    "overdue on fix_by itself": ("views.ts", "acceptedUntil === null && day > fixBy,", "acceptedUntil === null && day >= fixBy,"),
    "summary overdue off by one": ("views.ts", "const isOverdue = day > openedDay + fixDays(severity);", "const isOverdue = day >= openedDay + fixDays(severity);"),
    "as_of: the start of the day": ("history.ts", "firstIndex(days.length, (i) => days[i] > day);", "firstIndex(days.length, (i) => days[i] >= day);"),
    "as_of: risk with the criticality of now": ("views.ts", "const { criticality, exposures } = deployment.standing.at(day, known);", "const { exposures } = deployment.standing.at(day, known);\n    const { criticality } = deployment.standing.latest;"),
    "as_of: the summary of now kept for a past day": ("state.ts", "if (reading.day === this.day && this.#summary) return this.#summary;", "if (this.#summary) return this.#summary;"),
    "as_of: the summary of a past day kept as now": ("state.ts", "if (reading.day === this.day) this.#summary = summary;", "this.#summary = summary;"),
    "as_of: one day too far": ("state.ts", "as_of > this.day)", "as_of > this.day + 1)"),
    "as_of: any text with a number": ("wire.ts", "if (!/^[0-9]+$/.test(given))", "if (!/[0-9]/.test(given))"),
    "as_of: empty is now": ("wire.ts", "if (given === null) return undefined;", "if (!given) return undefined;"),
    "as_of: an unknown deployment first": ("http.ts", "const reading = fleet.reading({ as_of, known });\n      const deployment = deployment_id === undefined ? undefined : fleet.deployment(deployment_id, teamId);", "const deployment = deployment_id === undefined ? undefined : fleet.deployment(deployment_id, teamId);\n      const reading = fleet.reading({ as_of, known });"),
    "as_of ignored with a deployment filter": ("views.ts", "const standing = candidate.standing.at(reading.day, reading.known);", "const standing = deployment ? candidate.standing.latest : candidate.standing.at(reading.day, reading.known);"),
    "stage 2 answers repeated with requires": ("replay.ts", "[AFTER_STAGE_2, stage2Form]", "[AFTER_STAGE_2, stage3Form]"),
    "stage 1 answers repeated with an ecosystem": ("replay.ts", "[AFTER_STAGE_1, stage1Form]", "[AFTER_STAGE_1, stage2Form]"),
    "kept covers miss a new release": ("planner-input.ts", "covers: revisions.at(-1)!.covers,", "covers: " + KEPT("revisions", "[...revisions.at(-1)!.covers]") + ","),
    "kept covers outlive a reset or an import": ("planner-input.ts", "covers: revisions.at(-1)!.covers,", "covers: " + KEPT("`${id} ${revisions.at(-1)!.covers.length}`", "[...revisions.at(-1)!.covers]") + ","),
    "exposure reopened by every scan": ("exposures.ts", "open.get(advisory) ?? { advisory", "{ advisory"),
    "new release does not update covers": ("packages.ts", "revision.covers.splice(at, 0, inRanges(ecosystem, version, revision.ranges));", ""),
    "any set: deployments share by their packages only": ("planner/sets.ts", "`${pkg}/${release}`).join(' ');\n      return kept(this.#byText", "`${pkg}`).join(' ');\n      return kept(this.#byText"),
    "no bound on the search for the fewest": ("planner/limits.ts", ("fewestStepsEach: 30_000,", "fewestSteps: 300_000,"), ("fewestStepsEach: 3_000_000_000,", "fewestSteps: 3_000_000_000,")),
    "kept positions miss a release": ("planner-input.ts", "        requires: requires.map(({ package: required, range, from, until }) => ({", "        requires: " + KEPT("requires", "requires.map((r) => ({ ...r }))") + ".map(({ package: required, range, from, until }: any) => ({"),
    "has_more counts other ecosystems": ("views.ts", ECO + ONE, ONE + ECO),
    "kept releases miss a yank": ("planner-input.ts", "        yanked,\n        requires: requires.map", "        yanked: " + KEPT("`${name} ${version}`", "{ yanked }") + ".yanked,\n        requires: requires.map"),
    "kept criticality misses a change": ("planner-input.ts", "      lastScanDay,\n      criticality,\n      windows,", "      lastScanDay,\n      criticality: " + KEPT("freezes", "criticality") + ",\n      windows,"),
    "has_more off by one": ("views.ts", ONE + PUSH, PUSH + ONE),
    "advisory published before its package is lost": ("packages.ts", "const pkg = this.#package(body);\n    const { releases } = pkg;", "const pkg = this.#package(body);\n    const { releases } = pkg;\n    if (releases.length === 0) pkg.advisories = [];"),
    "DOCKER stage 1 form lost on a restart": ("service.ts", "this.#journal.replace(history);", "this.#journal.replace(history.filter((line) => line !== AFTER_STAGE_1));"),
    "DOCKER stage 2 documents forget their day in a restart": ("service.ts", "this.#journal.replace(history);", "this.#journal.replace(history.filter((line) => line !== AFTER_STAGE_2));"),
}
NEW = [
    ("a withdrawn advisory can be flagged", "state.ts", "refuseWithdrawn(advisory);\n    if (advisory.exploitedDay", "if (advisory.exploitedDay", "amend_record,fuzz4"),
    ("a withdrawn advisory can be amended", "state.ts", "refuseWithdrawn(advisory);\n    return {\n      status: 200,\n      commit: () => {\n        const moment = this.#moment(body.day);\n        this.#packages.amend", "return {\n      status: 200,\n      commit: () => {\n        const moment = this.#moment(body.day);\n        this.#packages.amend", "amend_record,transfer4,fuzz4"),
    ("since on the day of publication refused", "state.ts", "since < publishedDay", "since <= publishedDay", "since_cases,fuzz4"),
    ("a late scan 15 days back", "state.ts", "LATE_DAYS = 14", "LATE_DAYS = 15", "late_edge"),
    ("a late scan only 13 days back", "state.ts", "LATE_DAYS = 14", "LATE_DAYS = 13", "late_edge"),
    ("a late scan lowers the highest day", "state.ts", "this.day = Math.max(this.day, day);", "this.day = day;", "late_edge,fuzz4"),
    ("late scans before an older document", "state.ts", "return Math.max(this.day - LATE_DAYS, this.#firstKnownDay);", "return this.day - LATE_DAYS;", "stage3_import,old_chains"),
    ("known before an older document", "state.ts", "const lowest = Math.max(as_of, this.#firstKnownDay);", "const lowest = as_of;", "stage3_import,old_chains"),
    ("news of the scan's own day counted again", "state.ts", "this.#news[i].moment.day > day)", "this.#news[i].moment.day >= day)", "same_day,fuzz4"),
    ("a late scan misses later news of advisories", "exposures.ts", "[...scans.slice(place), ...news]", "[...scans.slice(place)]", "late_cases,fuzz4"),
    ("scans before news whatever their order", "exposures.ts", "  events.sort((a, b) => (isUpTo(a.moment, b.moment) ? -1 : 1));", "  events.sort((a, b) => a.moment.day - b.moment.day);", "fuzz4,same_day"),
    ("news before scans whatever their order", "exposures.ts", "[...scans.slice(place), ...news];\n  events.sort((a, b) => (isUpTo(a.moment, b.moment) ? -1 : 1));", "[...news, ...scans.slice(place)];\n  events.sort((a, b) => a.moment.day - b.moment.day);", "same_day,fuzz4"),
    ("a late scan undoes later changes", "exposures.ts", "{ ...now, criticality, windows }", "now", "fuzz4"),
    ("a late scan starts from the day before", "exposures.ts", "afterScan(standing.at(day), scan)", "afterScan(standing.at(day - 1), scan)", "same_day,fuzz4"),
    ("every scan of a new version opens again", "exposures.ts", "open.get(advisory) ?? { advisory", "{ advisory", "late_cases,fuzz4"),
    ("ranges of now at every moment", "packages.ts", "revisions.findLast((revision) => isUpTo(revision.moment, moment))?.covers[position] ?? false", "revisions.at(-1)!.covers[position]", "fuzz4"),
    ("covered before the publication", "packages.ts", "isUpTo(revision.moment, moment))?.covers[position] ?? false", "isUpTo(revision.moment, moment))?.covers[position] ?? revisions[0].covers[position]", "late_cases,fuzz4"),
    ("withdrawn at every moment", "packages.ts", "if (withdrawn && isUpTo(withdrawn, moment)) return false;", "if (withdrawn) return false;", "late_cases,fuzz4"),
    ("severity of now for past days", "packages.ts", "  while (i > 0 && revisions[i].moment.day > day) i--;\n", "", "moments,fuzz4"),
    ("severity from the day after", "packages.ts", "revisions[i].moment.day > day) i--;", "revisions[i].moment.day >= day) i--;", "moments,fuzz4"),
    ("revisions share what they cover", "packages.ts", "before.covers.slice()", "before.covers", "fuzz4"),
    ("a new release reaches only the last revision", "packages.ts", "for (const revision of revisions) {", "for (const revision of revisions.slice(-1)) {", "fuzz4"),
    ("a late flag known before it came", "views.ts", "exploitedDay <= day && flaggedDay! <= known;", "exploitedDay <= day;", "since_cases,fuzz4"),
    ("a late flag known a day after it came", "views.ts", "flaggedDay! <= known;", "flaggedDay! < known;", "since_cases,fuzz4"),
    ("a late scan known a day after it came", "history.ts", "list[i].learnt > known", "list[i].learnt >= known", "known_live,fuzz4"),
    ("known: the day of the late scan itself", "history.ts", "list[i].from <= day", "list[i].from < day", "known_cut,fuzz4"),
    ("known: only the first late scan looked at", "history.ts", "if (list[i].from <= day) return this.#find(list[i], day);", "if (list[i].from <= day) return this.#find(list[i], day);\n      break;", "fuzz4"),
    ("accepted until the day before until", "acceptances.ts", "steps[later - 1].until < day", "steps[later - 1].until <= day", "accept_cases,fuzz4"),
    ("accepted from the next day", "acceptances.ts", "steps[i].from > day)", "steps[i].from >= day)", "accept_cases,fuzz4"),
    ("the last acceptance counts, not the longest", "acceptances.ts", "else if (step.until > steps.at(-1)!.until) steps.push(step);", "else steps.push(step);", "accept_cases,fuzz4"),
    ("an accepted exposure weighs as before", "views.ts", "      if (acceptances.acceptedUntil(deployment.id, advisory.id, day) !== null) continue;\n", "", "accept_cases,fuzz4"),
    ("an accepted exposure is overdue", "views.ts", "overdue: acceptedUntil === null && day > fixBy,", "overdue: day > fixBy,", "accept_cases,fuzz4,ui:accepted"),
    ("a team accepts for another team", "state.ts", "this.#acceptances.prepare(this.deployment(body.deployment_id, teamId), body)", "this.#acceptances.prepare(this.deployment(body.deployment_id, null), body)", "new_bodies,fuzz4"),
    ("stage 3 answers repeated with amended_day", "replay.ts", "new Set(['amended_day', 'withdrawn_day', 'accepted_until'])", "new Set(['withdrawn_day', 'accepted_until'])", "stage3_answers"),
    ("DOCKER a large import loses a line end between two pieces", "journal.ts", "text += index === 0 ? line : `\\n${line}`;", "text += text === '' ? line : `\\n${line}`;", "restart_large"),
    ("DOCKER a large import loses its last piece", "journal.ts", "    yield Buffer.from(text);\n    text = '';\n  }\n  yield Buffer.from(text);", "    yield Buffer.from(text);\n    text = '';\n  }\n  if (text.length === 0 || lines.length < 1000) yield Buffer.from(text);", "restart_large"),
    ("DOCKER the pieces of a large import overwrite each other", "journal.ts", "      writeAll(fd, part, size);\n      size += part.length;", "      writeAll(fd, part, size);\n      size += Math.min(part.length, PIECE);", "restart_large"),
]

named = lambda names: ",".join(n if n[:3] in ("ui:", "s1_", "s2_") else "s3_" + n for n in names.split(","))
FAULTS = NEW + [(name, *MOVED.get(name, old), named(probes)) for name, *old, probes in three.FAULTS if MOVED.get(name, old)]


def command(names):
    ui = [n[3:] for n in names.split(",") if n.startswith("ui:")]
    if ui: return [[sys.executable, os.path.join(HERE, "dashboard.py"), "--only", ",".join(ui)]]
    return [[sys.executable, os.path.join(HERE, "probes.py"), "--only", names]]


def fits(stage):
    """The runner follows a line that moved to one other file. Here: is there such a file, and is the line unique in it?"""
    src = os.path.join(stage, "src"); stale = []
    texts = {os.path.relpath(os.path.join(d, f), src): open(os.path.join(d, f), encoding="utf-8").read() for d, _, fs in os.walk(src) for f in fs}
    for i, (name, file, old, new, _) in enumerate(FAULTS):
        for o in [old] if type(old) is str else old:
            here = [file] if o in texts.get(file, "") else [f for f, t in texts.items() if o in t]
            if len(here) != 1 or texts[here[0]].count(o) != 1: stale.append(i); print(f"STALE {i} {name}: {file}: found {[(f, texts[f].count(o)) for f in here]}: {o[:150]!r}")
            elif here != [file]: print(f"moved {i} {name}: {file} -> {here[0]}")
    print(f"FAULTS {len(FAULTS)} stale {len(set(stale))}"); return 1 if stale else 0


if __name__ == "__main__":
    if "--fits" in sys.argv: sys.exit(fits(sys.argv[1]))
    sys.exit(runner.main(FAULTS, command))
