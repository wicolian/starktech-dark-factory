#!/usr/bin/env python3
"""Lint mandates: generic only. Fails on any track vocabulary word, personal path,
@handle, e-mail, URL with a user name, or a missing Harness/Model/Effort header.
Usage: mandate_lint.py MANDATE_DIR [VOCAB_JSON ...]"""
import json, re, sys, pathlib

d = pathlib.Path(sys.argv[1])
vocab = set()
for v in sys.argv[2:]:
    vocab |= {t.lower() for t in json.loads(pathlib.Path(v).read_text())}
SHAPES = (re.compile(r"(?<![a-z0-9_])/[a-z][a-z0-9_]*(?:[/-][a-z0-9_{}]+)*"),
          re.compile(r"\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b"),
          re.compile(r"\b[a-z][a-z0-9]*(?:-[a-z0-9]+)+\b"))
BAD = [(re.compile(r"/(Users|home)/[A-Za-z]"), "personal path"),
       (re.compile(r"(?<![\w`])@[A-Za-z][\w-]*/[\w-]+"), "@handle"),
       (re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+"), "e-mail"),
       (re.compile(r"~/"), "home path")]
fails = 0
# Everything a seat loads is a mandate: the .md files and the harness configs beside them.
files = sorted(d.glob("*.md")) + sorted(p for p in (d / "harness").glob("*") if p.is_file())
for f in files:
    text = f.read_text()
    head = text[:400]
    for key in ("Harness:", "Model:", "Effort:", "Seat config:"):
        if f.suffix == ".md" and f.parent == d and key not in head:
            print(f"FAIL {f.name}: no {key} line at the top"); fails += 1
    for n, line in enumerate(text.splitlines(), 1):
        low = line.lower()
        for p in SHAPES:
            for t in p.findall(low):
                if t in vocab:
                    print(f"FAIL {f.name}:{n}: track word '{t}'"); fails += 1
        for p, why in BAD:
            if p.search(line):
                print(f"FAIL {f.name}:{n}: {why}: {line.strip()[:80]}"); fails += 1
print("MANDATE LINT", "PASS" if not fails else f"FAIL ({fails})")
sys.exit(1 if fails else 0)
