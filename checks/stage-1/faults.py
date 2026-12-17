#!/usr/bin/env python3
"""Test the probes: plant one fault at a time in a scratch copy of stage-1 and expect the probes to fail.

  faults.py STAGE_DIR SCRATCH_DIR --port 20202 [--only N,N]

Runs the copy directly with node; a fault named DOCKER runs in a container, for the hard-stop probes. A fault whose text is no longer in the source is
reported as "stale" and counts as missed. Exit 1 unless every fault is caught.
"""
import argparse, os, shutil, signal, subprocess, sys, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
FAULTS = [  # name, file, old, new, probes that must notice
    ("overdue on fix_by itself", "state.ts", "overdue: this.day > fixBy", "overdue: this.day >= fixBy", "lifecycle,fuzz"),
    ("summary overdue off by one", "state.ts", "if (day > fixBy) {", "if (day >= fixBy) {", "lifecycle,fuzz"),
    ("severity 90 gets 30 days", "state.ts", "severity >= 90", "severity > 90", "lifecycle,fuzz"),
    ("has_more off by one", "state.ts", "if (exposures.length === limit) return { exposures, has_more: true };\n        exposures.push(this.#exposureView(candidate, list[i]));",
     "exposures.push(this.#exposureView(candidate, list[i]));\n        if (exposures.length === limit) return { exposures, has_more: true };", "paging"),
    ("exposure reopened by every scan", "state.ts", "open.get(advisory) ?? openExposure", "openExposure", "lifecycle,fuzz"),
    ("new release does not update covers", "state.ts", "for (const advisory of pkg.advisories) advisory.covers.splice(at, 0, inRanges(version, advisory.ranges));", "", "fuzz,plan_fleets"),
    ("advisory published before its package is lost", "state.ts", "releases: [], positions: new Map(), advisories }", "releases: [], positions: new Map(), advisories: [] }", "fuzz"),
    ("duplicate package in a scan accepted", "wire.ts", "unique(packages.map((p) => p.package), 'packages');", "", "validation"),
    ("token uniqueness not checked at reset", "wire.ts", "unique([...teams.map((t) => t.token), body.feed_token, body.scanner_token, body.ops_token], 'tokens');", "", "reset_validation"),
    ("equal range ends accepted", "wire.ts", "compareVersions(introduced, fixed) >= 0", "compareVersions(introduced, fixed) > 0", "validation"),
    ("versions compare as text", "version.ts", "return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];", "return a < b ? -1 : 1;", "lifecycle,fuzz"),
    ("refusal not stored", "service.ts", "this.#state.answers.store(attempt.caller, attempt.key, attempt.signature, answer);", "", "retries"),
    ("stale_time before the repeated key", "http.ts", "return service.repeated(attempt) ?? service.write(attempt, name, id, body);",
     "if (body.day < service.fleet.day) throw new ApiError(409, 'stale_time', 'x');\n    return service.repeated(attempt) ?? service.write(attempt, name, id, body);", "order,retries"),
    ("old token still works", "auth.ts", "if (old !== undefined) this.#holders.set(old, null);", "", "tokens"),
    ("held tokens forgotten", "auth.ts", "if (old !== undefined) this.#holders.set(old, null);", "if (old !== undefined) this.#holders.delete(old);", "tokens"),
    ("import digest not checked", "transfer.ts", "if (hash.digest('hex') !== digest) throw foreign();", "", "transfer"),
    ("plan forgets the window", "planner/policy.ts", ".filter((candidate) => candidate.days[0] === 0)", "", "plans,plan_fleets"),
    ("plan one over slots", "planner/policy.ts", "slice(0, input.slots)", "slice(0, input.slots + 1)", "plans,plan_fleets"),
    ("DOCKER refusal kept in memory only", "service.ts", "this.#record(['refused', attempt, answer.status, answer.body]);", "", "restart"),
    ("DOCKER record written after the answer", "journal.ts", "      writeAll(this.#fd, bytes, this.#size);", "      const at = this.#size;\n      setTimeout(() => writeAll(this.#fd, bytes, at), 20);", "kill_under_writes"),
    ("DOCKER new generation written in place", "journal.ts", "const temporary = `${path}.tmp`;", "const temporary = path;", "kill_while_writing"),
    ("plan leaves out an upgrade at a net loss", "planner/policy.ts", ".sort(\n", ".filter((c) => c.urgency > 0)\n    .sort(\n", "plan_fleets,fuzz"),
    ("plan may go to the version it runs", "planner/policy.ts", "let release = current + 1; release < releases", "let release = 0; release < releases", "plan_fleets,fuzz"),
    ("plan day refusal raises the day", "service.ts", "const change = prepare(state, name, id, body);", "state.fleet.accept(body.day);\n    const change = prepare(state, name, id, body);", "day_rises"),
]


def plant(src, file, old, new):
    """Replace old by new once; a line that moved is followed when exactly one other file has it."""
    path = os.path.join(src, file)
    if not os.path.exists(path) or old not in open(path).read():
        found = [os.path.join(d, f) for d, _, fs in os.walk(src) for f in fs if old in open(os.path.join(d, f)).read()]
        if len(found) != 1: return False
        path = found[0]
    text = open(path).read(); open(path, "w").write(text.replace(old, new, 1))
    return True


def main(FAULTS=FAULTS, command=None):
    """command(names) gives the probe command for the names of a fault, without address and options."""
    command = command or (lambda names: [[sys.executable, os.path.join(HERE, "probes.py"), "--only", names]])
    ap = argparse.ArgumentParser(); ap.add_argument("stage"); ap.add_argument("scratch"); ap.add_argument("--port", type=int, default=20202); ap.add_argument("--only"); ap.add_argument("--stage1"); ap.add_argument("--stage2"); ap.add_argument("--stage3")
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))      # so that a stopped run stops its service too
    a = ap.parse_args(); caught, missed = 0, []
    pick = [int(x) for x in a.only.split(",")] if a.only else range(len(FAULTS))
    stamp = f"{os.getpid()}"
    # first the unchanged service, with every probe the chosen faults use: a probe that fails there proves nothing
    groups = [sorted({p for i in pick for p in FAULTS[i][4].split(",") if FAULTS[i][0].startswith("DOCKER") == d}) for d in (False, True)]
    FAULTS = [*FAULTS, ("unchanged", "", "", "", ",".join(x for x in groups[0] if not x.startswith("ui:"))), ("unchanged", "", "", "", ",".join(x for x in groups[0] if x.startswith("ui:"))), ("DOCKER unchanged", "", "", "", ",".join(groups[1]))]
    for i in [k for k in range(len(FAULTS) - 3, len(FAULTS)) if FAULTS[k][4]] + list(pick):
        name, file, old, new, probes = FAULTS[i]; control = name.endswith("unchanged")
        root = os.path.join(a.scratch, f"fault-{stamp}-{i}"); shutil.copytree(a.stage, root)
        edits = [] if control else [(old, new)] if type(old) is str else zip(old, new)
        if not all(plant(os.path.join(root, "src"), file, o, n) for o, n in edits): missed.append(f"{i} {name} (stale)"); print(f"STALE  {i} {name}"); continue
        if name.startswith("DOCKER"):
            tag = f"e9-judge-fault-{stamp}-{i}"
            subprocess.run(["docker", "build", "-q", "-t", tag, root], check=True, capture_output=True)
            subprocess.run(["docker", "run", "-d", "--name", tag, "-e", "PORT=8080", "-p", f"127.0.0.1:{a.port}:8080", tag], check=True, capture_output=True)
            stop = lambda: [subprocess.run(["docker", *x, "-f", tag], capture_output=True) for x in (["rm"], ["rmi"])]
            more = ["--container", tag]
        else:
            svc = subprocess.Popen(["node", "src/server.ts"], cwd=root, env=dict(os.environ, PORT=str(a.port), DATA_DIR=os.path.join(root, "state")), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            stop = lambda: (svc.terminate(), svc.wait())
            more = []
        try:
            for _ in range(100):
                try: urllib.request.urlopen(f"http://127.0.0.1:{a.port}/health", timeout=1); break
                except OSError: time.sleep(.05)
            else: missed.append(f"{i} {name} (does not start)"); print(f"BROKEN {i} {name}"); continue
            if a.stage1: more += ["--stage1", a.stage1]
            if a.stage2: more += ["--stage2", a.stage2]
            if a.stage3: more += ["--stage3", a.stage3]
            runs = [subprocess.run([*c, *(more if "dashboard.py" not in c[1] else []), f"http://127.0.0.1:{a.port}"], capture_output=True, text=True) for c in command(probes)]
        finally:
            stop()
        lines = [x for r in runs for x in r.stdout.splitlines() if x.startswith("FAIL")]
        if control:
            if any(r.returncode for r in runs): print(f"STOP: these probes fail on the unchanged service: {lines}"); return 2
            print(f"probes pass on the unchanged service: {probes}"); continue
        if lines: caught += 1; print(f"CAUGHT {i} {name}: {lines}"[:220], flush=True)
        else: missed.append(f"{i} {name}"); print(f"MISSED {i} {name}")
    print(f"FAULTS planted {len(pick)} caught {caught} missed {missed}")
    return 1 if missed else 0


if __name__ == "__main__":
    sys.exit(main())
