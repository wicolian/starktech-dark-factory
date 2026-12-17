# LEARNING.md: what broke in this run, and the generic check or rule that now catches it

Each line: what broke, the generic rule, where it now lives (check script or mandate).

| # | What broke | Generic rule | Lives in |
|---|---|---|---|
| 1 | One-CPU replay from macOS: 3 of 15,541 requests timed out while connecting after 7.8 s, and a lost release caused 12 false 409s. Not the service: 15,541 new connections inside the Docker network had no failure. Reproduced with `GET /health` only through the port mapping: 18,000 new connections, 773 slow or failed, the first after about 9,400; 15,500 requests on one kept connection, none. At that point 9,439 of 16,384 local ports were waiting, so the ports were not used up; which part of the mapping stalls is not known | Replay large request files from a container in the service's Docker network, never through the macOS port mapping | `checks/stage-1/onecpu.sh`, `factory/checks/container_check.sh` |
| 2 | The probe that stops the service during an import missed a planted fault (new journal written in place): a stop at a random moment almost never falls inside the few milliseconds of writing | Trigger the stop on the write itself: watch the data folder and stop at the first new file | `checks/stage-1/probes.py` kill_while_writing |
| 3 | The first version of kill_while_writing passed without proving anything: the old and the new state gave the same reads, so every result counted as good | A probe that compares two states first checks that they differ, prints how often each outcome was seen, and is trusted only after it has failed on a planted fault | `checks/stage-1/probes.py`, `checks/stage-1/faults.py` |
