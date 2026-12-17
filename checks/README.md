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
