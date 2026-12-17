#!/usr/bin/env python3
"""Test the stage 2 probes: plant one fault at a time in a scratch copy of stage-2 and expect the probes to fail.

  <python with Playwright> faults.py STAGE_DIR SCRATCH_DIR --port 20203 --stage1 URL [--only N,N]

Same runner as checks/stage-1/faults.py. Names that start with ui: belong to dashboard.py.
"""
import importlib.util, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("faults1", os.path.join(HERE, "..", "stage-1", "faults.py"))
one = importlib.util.module_from_spec(spec); spec.loader.exec_module(one)

MOVED = {  # stage 1 faults whose line reads differently in stage 2
    "summary overdue off by one": ("state.ts", "const isOverdue = day > fixBy;", "const isOverdue = day >= fixBy;"),
    "new release does not update covers": ("state.ts", "advisory.covers.splice(at, 0, inRanges(ecosystem, version, advisory.ranges));", ""),
    "advisory published before its package is lost": ("state.ts", "const pkg = this.#package(body);\n        const { releases } = pkg;", "const pkg = this.#package(body);\n        const { releases } = pkg;\n        if (releases.length === 0) pkg.advisories = [];"),
    "duplicate package in a scan accepted": ("wire.ts", "unique(packages.map((p) => `${p.ecosystem} ${p.package}`), 'packages');", ""),
    "equal range ends accepted": ("wire.ts", "compareVersions(eco, introduced, fixed) >= 0", "compareVersions(eco, introduced, fixed) > 0"),
    "versions compare as text": ("versions/plain.ts", "compare: (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2],", "compare: (a, b) => (a.join('.') < b.join('.') ? -1 : a.join('.') > b.join('.') ? 1 : 0),"),
    "plan forgets the window": ("planner/rules.ts", "deployment.windows.includes(day % 7) && ", ""),
    "plan may go to the version it runs": ("planner/policy.ts", "if (release <= run.release) continue;", "if (release < 0) continue;"),
    "plan day refusal raises the day": ("service.ts", "const change = prepare(state, attempt, name, id, body);", "state.fleet.accept(body.day);\n    const change = prepare(state, attempt, name, id, body);"),
    "plan one over slots": ("planner/policy.ts", "slice(0, input.slots)", "slice(0, input.slots + 1)"),
    "plan leaves out an upgrade at a net loss": ("planner/policy.ts", "return fillSlots(input, upgrades, open);", "return upgrades;"),
}
STAGE1 = [(n, *MOVED.get(n, (f, o, w)), ",".join("s1_" + x for x in p.split(",")) + (",plan_fleets2,fuzz2,slots" if n.startswith("plan") else "")) for n, f, o, w, p in one.FAULTS]

FAULTS = [
    ("wren: numeric identifier older", "versions/wren.ts", "return typeof b === 'number' ? a - b : 1;", "return typeof b === 'number' ? a - b : -1;", "order_chains"),
    ("wren: shorter pre-release newer", "versions/wren.ts", "return a.length - b.length;", "return b.length - a.length;", "order_chains"),
    ("wren: leading zero in a pre-release accepted", "versions/wren.ts", "if (identifiers.some((id) => DIGITS.test(id) && !IS_NUMBER.test(id))) return null;", "", "grammar"),
    ("heron: .dev newer than a", "versions/heron.ts", "['.dev', 'a', 'b', 'rc', '', '.post']", "['a', 'b', 'rc', '.dev', '', '.post']", "order_chains"),
    ("heron: zeros at the end count", "versions/heron.ts", "while (release.at(-1) === 0) release.pop();", "", "order_chains,same_version"),
    ("crane: ~ newer than the end", "versions/crane.ts", "if (character === '~') return -1;", "if (character === '~') return 1;", "order_chains"),
    ("crane: . newer than +", "versions/crane.ts", "if (character === '.') return 1000;", "if (character === '.') return 1002;", "order_chains"),
    ("crane: 10 digits accepted in a revision", "versions/crane.ts", " || LONG_NUMBER.test(match[3] ?? '')", "", "grammar"),
    ("64 characters refused", "versions/index.ts", "text.length <= MAX_LENGTH", "text.length < MAX_LENGTH", "grammar"),
    ("release found by its text", "state.ts", ["byVersion.get(canonical(body.ecosystem, body.version))", "byVersion.set(canonical(ecosystem, version), release)"], ["byVersion.get(body.version)", "byVersion.set(version, release)"], "same_version"),
    ("yank answers the request's text", "state.ts", "version: release.version, day: body.day", "version: body.version, day: body.day", "same_version"),
    ("scan text replaced by the release's", "state.ts", "{ release, version: item.version }", "{ release, version: release.version }", "same_version"),
    ("packages not ordered by ecosystem", "state.ts", "compareText(a.ecosystem, b.ecosystem) || compareText(a.name, b.name)", "compareText(a.name, b.name) || compareText(a.ecosystem, b.ecosystem)", "ecosystems"),
    ("ecosystem filter after the limit", "state.ts", "if (exposures.length === limit) return { exposures, has_more: true };", "", "eco_filter"),
    ("has_more counts other ecosystems", "state.ts", "if (ecosystem !== undefined && list[i].advisory.package.ecosystem !== ecosystem) continue;\n        if (exposures.length === limit) return { exposures, has_more: true };", "if (exposures.length === limit) return { exposures, has_more: true };\n        if (ecosystem !== undefined && list[i].advisory.package.ecosystem !== ecosystem) continue;", "eco_filter"),
    ("a team freezes another's deployment", "state.ts", "this.deployment(deployment_id, teamId)", "this.deployment(deployment_id)", "freezes"),
    ("freeze ends a day early for the planner", "state.ts", "until >= day", "until > day", "freezes"),
    ("freeze ends a day early in the rules", "planner/rules.ts", "day <= until", "day < until", "freezes"),
    ("freeze from before its day accepted", "wire.ts", "day(f.from, 'from', today)", "day(f.from, 'from')", "freezes"),
    ("plain upgrades share a slot", "planner/rules.ts", "input.packages[pkg].sharesSlot ?", "true ?", "slots,plan_fleets2,s1_plan_fleets"),
    ("plan moves to a yanked release", "planner/candidates.ts", "(yanked ? [] : [release])", "[release]", "yanks,plan_fleets2"),
    ("plan fills up with a yanked release", "planner/policy.ts", "!yanked && !covers[r]", "!covers[r]", "yanks,plan_fleets2,fuzz2"),
    ('kept covers miss a new release', "state.ts", 'covers: advisory.covers,', 'covers: (((globalThis as any).KEPT ??= new Map()).get(advisory) ?? ((globalThis as any).KEPT ??= new Map()).set(advisory, [...advisory.covers]).get(advisory)),', 'plans_follow'),
    ('kept covers outlive a reset or an import', "state.ts", 'covers: advisory.covers,', 'covers: (((globalThis as any).KEPT ??= new Map()).get(`${advisory.id} ${advisory.covers.length}`) ?? ((globalThis as any).KEPT ??= new Map()).set(`${advisory.id} ${advisory.covers.length}`, [...advisory.covers]).get(`${advisory.id} ${advisory.covers.length}`)),', 'plans_follow'),
    ('kept releases miss a yank', "state.ts", '        releases,\n      })),', '        releases: (((globalThis as any).KEPT ??= new Map()).get(releases.map((r) => r.version).join()) ?? ((globalThis as any).KEPT ??= new Map()).set(releases.map((r) => r.version).join(), releases.map((r) => ({ ...r }))).get(releases.map((r) => r.version).join())),\n      })),', 'plans_follow'),
    ('kept releases miss a release', "state.ts", '        releases,\n      })),', '        releases: (((globalThis as any).KEPT ??= new Map()).get(releases) ?? ((globalThis as any).KEPT ??= new Map()).set(releases, releases.map((r) => ({ ...r }))).get(releases)),\n      })),', 'plans_follow'),
    ('kept criticality misses a change', "state.ts", 'deployments: deployments.map(({ id, criticality, windows, runs, freezes }) => ({\n        id,\n        criticality,', 'deployments: deployments.map(({ id, criticality, windows, runs, freezes }) => ({\n        id,\n        criticality: (((globalThis as any).KEPT ??= new Map()).get(freezes) ?? ((globalThis as any).KEPT ??= new Map()).set(freezes, criticality).get(freezes)),', 'warm_plans'),
    ("stage 1 answers repeated with an ecosystem", "service.ts", "index < upgradedAt ? stage1Form : undefined", "undefined", "stage1_import"),
    ("DOCKER stage 1 form lost on a restart", "service.ts", "this.#journal.replace(history.join('\\n'));", "this.#journal.replace(history.filter((line) => line !== UPGRADED).join('\\n'));", "stage1_import"),
    ("ui: overdue shown before exploited", "dashboard/page.js", "exposure.exploited ? 'exploited' : exposure.overdue ? 'overdue' : 'open'", "exposure.overdue ? 'overdue' : exposure.exploited ? 'exploited' : 'open'", "ui:opens"),
    ("ui: a late answer replaces a newer one", "dashboard/page.js", ["newest?.abort();", "if (reading === newest) show("], ["", "show("], "ui:late_answers"),
    ("ui: filter not sent", "dashboard/page.js", "if (ecosystem.value) query.set('ecosystem', ecosystem.value);", "", "ui:filter_and_refresh"),
    ("ui: 51 rows", "dashboard/page.js", "const ROWS = 50;", "const ROWS = 51;", "ui:fifty"),
    ("ui: fleet stays after a wrong token", "dashboard/page.js", ["for (const part of [fleet, error, failure]) part.hidden = true;", "for (const part of VALUES) part.replaceChildren();", "for (const item of part.querySelectorAll('[data-testid]')) item.removeAttribute('data-testid');"], ["for (const part of [error, failure]) part.hidden = true;", "", ""], "ui:refusals"),
    ("ui: a team token shows its exposures", "dashboard/page.js", "const figures = await get('/summary', withToken, reading.signal);", "const figures = await get('/summary', withToken, reading.signal).catch(() => ({ day: 0, open_exposures: 0, overdue: 0, exploited_open: 0, risk: 0 }));", "ui:refusals"),
] + STAGE1


def command(names):
    ui = [n[3:] for n in names.split(",") if n.startswith("ui:")]
    if ui: return [[sys.executable, os.path.join(HERE, "dashboard.py"), "--only", ",".join(ui)]]
    return [[sys.executable, os.path.join(HERE, "probes.py"), "--only", names]]


if __name__ == "__main__":
    sys.exit(one.main(FAULTS, command))
