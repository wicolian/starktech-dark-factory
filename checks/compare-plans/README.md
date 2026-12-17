# compare-plans

Shows whether a change to the planner changes plans, on every file you name. Run it before you push such a
change. It plays the files in memory, without a container, and needs only Node 24 or later:

    node checks/compare-plans/compare.ts OLD NEW FILE...

`OLD` and `NEW` are each a commit (its newest stage), a commit with a stage (`9c4291c:stage-2`), or a stage
folder, for example `stage-3` with your uncommitted changes:

    node checks/compare-plans/compare.ts origin/main stage-3 hard/writes.jsonl ordinary/writes.jsonl

| Line | Meaning |
|---|---|
| another plan | Days on which the upgrades differ, and the first of them |
| another order | Days with the same upgrades in another order |
| weight closed | Over all days, the weight of the open exposures that the plans close |
| loss | Quarters only: the sum of each day's risk. Lower is better |
| time | The slowest plan and the p99, for the planner and the state alone |

It ends with `SAME PLANS` (exit 0), `OTHER PLANS` (exit 1) or `NOT COMPARED` (exit 2). `PLANNER=baseline` in front
compares the starting policy on both sides. The two sides run one after the other; times are only
comparable when nothing else keeps the machine busy, and they do not replace `checks/stage-1/onecpu.sh`.

## Files

| File | How to make it |
|---|---|
| Ordinary fleet, full volume | `python3 checks/stage-2/volume.py gen ordinary`, then `ordinary/writes.jsonl` |
| Hard fleet, full volume | `python3 checks/stage-3/volume.py gen hard`, then `hard/writes.jsonl` |
| The fleet of `stress.ts` | Start a service on a free port, run `node stage-3/test/stress.ts http://localhost:PORT --scans 300`, then `curl -s http://localhost:PORT/_test/export > stress.json` |
| A quarter | The quarter that `make_quarter` of the task's simulator returns, saved as JSON |

Keep them in `.scratch/`. In the first three files the fleet does not follow the plans, so each day is compared
from the same state. In a quarter the plans are carried out: after the first other plan, later days differ as a
consequence, and the loss says which side did better.
