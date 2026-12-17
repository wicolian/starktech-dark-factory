#!/usr/bin/env python3
"""Rules 3 and 4 of every plan on a full-volume request file of stage 4; see checks/stage-3/fullrules.py.

  fullrules.py BASE writes.jsonl [--days 0,5,6] [--until 14]      BASE is used by nobody else meanwhile

What is open, and what of it is accepted on the plan's day, comes from GET /exposures just before the plan.
"""
import importlib.util, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import model4
spec = importlib.util.spec_from_file_location("fullrules3", os.path.join(HERE, "..", "stage-3", "fullrules.py"))
three = importlib.util.module_from_spec(spec); spec.loader.exec_module(three)


class Model(model4.Model):
    def hold(self, *a): pass          # the service says what is open; the fuzz checks that part
    def enter(self, kind, body, what):
        if kind == "scan" and (self.deps[what[0]]["scan"] or 0) > body["day"]: return      # a late scan below a later one changes nothing now
        self.apply((body["day"], kind, body, what))


if __name__ == "__main__":
    sys.exit(three.main(Model))
