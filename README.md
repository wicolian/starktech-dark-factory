# Exposure: a service built by a software factory

**Track:** Exposure. **Team:** to be filled in by the team.

Five coding-agent seats built the service in this repository from a written set of requirements.
The repository holds the service and the factory that made it.

## Run the service

Each stage folder is a complete service with its own `Dockerfile` and `RUN.md`.

| Folder | What it holds | State |
|---|---|---|
| `stage-4/` | The newest accepted one. Adds changed and withdrawn advisories, exploits and scans that arrive late, reading what the service knew at an earlier time, accepted risk, plans that expect some upgrades to fail, and taking over the state of a stage 1, 2 or 3 service | accepted by the judge seat at commit dfd412c |
| `stage-3/` | Adds requirements between packages, the top-level packages that bring a vulnerable one in, reading the fleet as it was on an earlier day, and taking over the state of a stage 1 or stage 2 service | accepted by the judge seat at commit 041e436 |
| `stage-2/` | Adds four package ecosystems, withdrawn releases, freezes, a dashboard, and taking over the state of a stage 1 service | accepted by the judge seat at commit 9c4291c |
| `stage-1/` | HTTP API that tracks what deployments run, what they are exposed to, and the daily patch plan | accepted by the judge seat at commit 632686f |

With Docker installed:

```sh
cd stage-4
docker build -t exposure . && docker run -d --name exposure -e PORT=8080 -p 8080:8080 exposure
curl -i http://localhost:8080/health
```

The dashboard is at `http://localhost:8080/dashboard`. It asks for the operations token, which is set
when data is loaded. To look at it with sample data (this replaces everything the service holds; the
token is then `ops`):

```sh
python3 test/dashboard/seed.py http://localhost:8080
```

![The dashboard with sample data: how many exposures are exploited, overdue and open, the risk, and the list](stage-4/screens/2-open-light-desktop.png)

`RUN.md` in the folder covers stored state, the move from an earlier stage, and tests. `FEATURES.md` says what
the service does and which module does it, so start there to read the code.

## Find your way around

| To see | Read |
|---|---|
| How the factory works and how to set it up for another problem | `FACTORY.md` |
| What each seat owns and the rules it follows | `mandates/` |
| The numbered requirements, and every decision with its reason | `NOTES.md` |
| What broke during the run and what now catches it | `LEARNING.md` |
| The checks that work for any problem | `factory/checks/` |
| The probes for this problem, and how to run them | `checks/README.md` |

To trace a piece of code to its reason, find its module in the requirement table in `NOTES.md`. The
decisions below that table explain how unclear points were read.
