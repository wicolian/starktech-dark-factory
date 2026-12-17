#!/usr/bin/env python3
"""Reference model for Exposure stage 4: only what stage 4 changes in the stage 3 model (checks/stage-3/model3.py)."""
import os, sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "stage-3"))
import model3
from model3 import ECOS, PlanFault, key


class Model(model3.Model):
    pass
