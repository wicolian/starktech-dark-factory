#!/usr/bin/env python3
"""Requirement clause table: every clause of a requirements document must name its proof.

  clauses.py init REQUIREMENTS.md TABLE.md    one row per clause (sentence-level), Proof column empty
  clauses.py check TABLE.md                   fails while any row has an empty Proof cell

A clause is each bullet, numbered item, table row and sentence of prose, under its heading.
The judge fills Proof with a probe name, a check name or `n/a: <reason>`.
"""
import re, sys


def clauses(text):
    section, out, in_code = "top", [], False
    for line in text.splitlines():
        if line.strip().startswith("```"):
            in_code = not in_code
            if in_code:
                out.append((section, "(example block)"))
            continue
        if in_code or not line.strip():
            continue
        m = re.match(r"#+\s+(.*)", line)
        if m:
            section = m.group(1).strip()
            continue
        if re.match(r"\s*\|?\s*-{3,}", line):
            continue
        body = re.sub(r"^\s*([-*>]|\d+\.)\s+", "", line).strip()
        parts = [body] if line.lstrip().startswith("|") else re.split(r"(?<=[.;:])\s+(?=[A-Z`(])", body)
        out.extend((section, p.strip()) for p in parts if len(p.strip()) > 3)
    return out


def init(src, dst):
    rows = clauses(open(src).read())
    with open(dst, "w") as f:
        f.write("| # | Section | Clause | Proof |\n|---|---|---|---|\n")
        for i, (sec, c) in enumerate(rows, 1):
            f.write(f"| C{i} | {sec.replace('|', '/')} | {c.replace('|', '/')[:240]} |  |\n")
    print(f"{len(rows)} clauses -> {dst}")


def check(table):
    missing = []
    for line in open(table):
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) >= 4 and re.match(r"C\d+$", cells[0]) and not cells[-1]:
            missing.append(cells[0])
    print({"ok": not missing, "unproved": len(missing), "first": missing[:15]})
    sys.exit(1 if missing else 0)


if __name__ == "__main__":
    {"init": lambda: init(sys.argv[2], sys.argv[3]), "check": lambda: check(sys.argv[2])}[sys.argv[1]]()
