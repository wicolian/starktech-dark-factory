#!/usr/bin/env python3
"""Browser probes for stage 4: every dashboard probe of stages 2 and 3.

  <python with Playwright> dashboard.py http://127.0.0.1:20200 [--only brought_in] [--shots DIR]
"""
import importlib.util, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("dashboard3", os.path.join(HERE, "..", "stage-3", "dashboard.py"))
three = importlib.util.module_from_spec(spec); spec.loader.exec_module(three)
two = three.two


if __name__ == "__main__": sys.exit(two.main())
