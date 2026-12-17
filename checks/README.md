# checks

Black-box probes per stage, owned by the judge seat. They live outside the stage folders so
that a new probe never changes a service's tree hash.

`stage-1/` (python3, standard library only):

    python3 checks/stage-1/probes.py http://127.0.0.1:PORT     every probe that needs only HTTP, about 10 s
      --container NAME    also the probes that hard-stop and restart that docker container
      --only fuzz,order   some probes     --list   names and the requirement each one proves
      --seed N --rounds N --steps N       a different or longer fuzz

`oracle.py` is a plain model of the requirements; the fuzz compares every answer with it.
`oracle.py serve PORT` runs the model as a service, to test the probes themselves.
`clauses.md` names the proof of every clause of the requirements text.

Full volume and scoring (heavy, one at a time):

    python3 checks/stage-1/volume.py gen DIR                     request files at the maxima, for gate.sh --data DIR
    bash checks/stage-1/onecpu.sh STAGE_DIR DIR OUT_DIR          one CPU, client inside the Docker network, import time
    python3 checks/stage-1/faults.py STAGE_DIR SCRATCH_DIR       planted faults, every one must be caught

Before a change to the planner is pushed, compare its plans with those of the last commit (under a minute a file, no container):

    node checks/compare-plans/compare.ts origin/main stage-3 DIR/writes.jsonl      see checks/compare-plans/README.md

`factory/checks/estimate.py` and the task's check tool need `httpx`, `pytest` and `playwright`: run them with a
virtual environment made from the kickoff's `harness/requirements.txt`, not with the system python.
