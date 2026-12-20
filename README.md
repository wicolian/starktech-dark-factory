# Ratchet Factory: five coding seats that ship the Exposure service with no person in the loop

![Ratchet Factory](docs/cover.png)

**Team:** StarkTech. **Track:** Exposure. **Video:** https://youtu.be/XFH1Q_tppg8. **Slides:** `Ratchet-Factory.pdf`.

## For judges: where to find each criterion

All times are UTC on 17 December 2026 in [the e9 room](room.json). The result at dispatch used factory `3a26970`. The seats finished on `395a86e`.

| Criterion | What to verify |
|---|---|
| Factory · 25% | [Five generic mandates](mandates/) and [setup for another task](FACTORY.md#11-set-it-up-for-another-problem). [Four freezes](FREEZE), [the ten-second timeout and fix](FACTORY.md#how-review-changed-stage-3) at 16:16:04–17:29:24, [time and cost](FACTORY.md#10-cost). |
| Exposure · 30% | [24 post-freeze quarters](scores/e9.json) averaged 71.9 in stage 4. See the [per-stage verdicts](NOTES.md#stage-1-verdict) and [seed separation](FACTORY.md#5-held-out-design). Only the organizers can score the held quarters. |
| Agent Teamwork · 25% | [Review changed the work](TEAMWORK.md#review-changed-the-work) shows who found each defect, the fix and the check that guards it. [Dispatch and handoff](TEAMWORK.md#zero-human-input-after-the-dispatch) at 14:19:35 and 14:23:22–14:23:54. Designer and builder addressed each other at 14:25:54 and 14:25:58. No further human messages. |
| App · 20% | [Stage 2 states](stage-2/FEATURES.md#dashboard), [desktop](stage-2/screens/2-open-light-desktop.png), [phone](stage-2/screens/2-open-list-dark-phone.png) and [how to inspect the implementation](#stage-2-dashboard). Judge report at 15:40:28. |

## In one screen

Our software factory built the Exposure service. Five coding-agent seats share one Band room and one git
repository. A person sends one message at the start. After that no person types anything, and the
seats build all four stages of Exposure.

- **One gate.** Only the judge seat can ACCEPT. It checks the exact commit on a fresh clone, with its
  own probes written from the requirements, never from the code. Anything else gets a RETURN with the
  requirement, the input, the expected and observed answer, and one command that shows the defect.
- **One freeze.** Only the lead can write `STAGE N FINAL`, and only for a tree the judge accepted. The
  tree hash goes into `FREEZE`, and nobody changes that folder again.
- **A ratchet.** Every mistake from a run becomes a generic check or a mandate rule in `LEARNING.md`.
  The next run checks for that mistake. The ledger in `FACTORY.md` lists every run. We ran e9 in a fresh room, a fresh result repository and empty memory.

## How it works

```mermaid
flowchart LR
  P([one dispatch message]) --> L[lead<br/>requirement ledger, split,<br/>decisions, freeze]
  L -- "@builder: full requirements + item" --> B[builder<br/>core service]
  L -- "@optimizer: item" --> O[optimizer<br/>scored decision logic]
  L -- "@designer: item" --> D[designer<br/>dashboard, packaging,<br/>counterexamples]
  L -- "@judge: item" --> J{judge<br/>fresh clone, gate.sh,<br/>probes, planted faults,<br/>held-out score}
  B -- "candidate: one commit" --> J
  O -- "candidate" --> J
  D -- "candidate" --> J
  J -- "RETURN: requirement, input,<br/>expected, observed, command" --> B
  J -- "RETURN" --> O
  J -- "ACCEPT commit + tree" --> L
  L -- "STAGE N FINAL<br/>tree into FREEZE" --> N([next stage opens])
```

All five seats run Claude Code with `claude-opus-5-5` at high effort. Each mandate in `mandates/`
names its harness, model and effort in its first lines.

## Result of the judged run

We selected e9, the best of seven scored runs. The score is our stage 4 estimate.

| Item | Judged run | Source |
|---|---|---|
| Run id | e9 | operator `run.json` |
| Factory commit at dispatch | 3a26970 | Floor ledger and dispatch record `judged.json` |
| Result commit before packaging | 395a86e | git |
| Stages final | 4 of 4 | room: lead `STAGE N FINAL` messages |
| Stage 1 / 2 / 3 / 4 accepted at | 632686f / 9c4291c / 041e436 / dfd412c | room: judge `ACCEPT` messages, `FREEZE` |
| Minutes per stage (dispatch or previous final to final) | 41 / 40 / 109 / 108 | room times 14:19:35, 15:00:29, 15:40:40, 17:29:24, 19:17:26 UTC, 17 Dec |
| Delivery time (first to last seat message) | 5 h 03 min (14:23:22 to 19:26:25 UTC) | room |
| Human messages after the dispatch | 0 | room: one User message, the dispatch at 14:19:35 |
| Judge RETURNs | 0 formal; 1 "would RETURN" in stage 3, fixed before any candidate was named | room 16:16:34 |
| Exposure score, post-freeze, 24 quarters (6 seeds x 4 profiles) | mean 71.9 | `scores/e9.json` |
| Per profile: standard / shared / staggered / interrupted | 67.0 / 74.5 / 74.8 / 71.3 | `scores/e9.json` |
| Worst quarter | 53.8 | `scores/e9.json` |
| Judge's own in-run score, stage 4, 32 unseen quarters | 66.9 / 75.1 / 76.6 / 71.4, beats the starting policy in all 32 | room 19:17:05 |
| Checks at the stage 4 ACCEPT | 99/99 container probes with hard kills, 9/9 browser probes, kit check tool stages 1 to 4 pass | room 19:17:05 |
| One CPU, full volume | slowest answer 476 ms (limit 1 s), import 4.2 s (limit 10 s), memory 1.40 GiB (limit 3 GiB) | lead final report, room 19:26:25 |
| Spend, API-equivalent | $251.94 for 619,541,385 tokens, including cache reads | `usage.json` and Floor ledger, see `FACTORY.md` §10 |

The score is the share of the starting policy's loss that our plans avoid, in percent. The 71.9 was
played after the freeze, with the kit simulator on seeds 9001 to 9006 in all four profiles, 24 of 24
quarters valid, none replayed. The scored runs from e7 onward use the same seeds.
The official Exposure score uses three held quarters per stage, with weights of 10%, 20%, 30% and 40%, a cap and a checks adjustment. Our 71.9 measures stage 4 alone.

## Run the app in a clean container

Needs Docker and Python 3. From a fresh clone of this repository:

```sh
cd stage-4
docker build -t exposure . && docker run -d --name exposure -e PORT=8080 -p 127.0.0.1:8080:8080 exposure
curl -i --retry 10 --retry-all-errors --retry-delay 1 http://localhost:8080/health
```

The service is ready when `/health` answers 200. The dashboard is at `http://localhost:8080/dashboard`.
To fill it with sample data (this replaces all state; the dashboard token is then `ops`):

```sh
python3 test/dashboard/seed.py http://localhost:8080
```

Remove it with `docker rm -f exposure`. Each of `stage-1/` to `stage-3/` starts the same way. `RUN.md`
in each folder covers stored state and how to take over the state of an earlier stage. `FEATURES.md`
maps each feature to its module.

![Stage 4 dashboard with sample data](stage-4/screens/2-open-light-desktop.png)

## Stage 2 dashboard

Start the service from `stage-2/` using the same commands with `cd stage-2` in place of `cd stage-4` after removing the stage 4 container. The sample data differs between stages. With stage 2’s seed, open the fleet with `ops`. On day 26 there are 59 open exposures, 12 exploited and 16 overdue. The list shows the first 50 in API order, with the state and due day in text.

1. Compare the [initial screen](stage-2/screens/1-start-light-desktop.png) and [refused token](stage-2/screens/7-refused-light-desktop.png). Neither reveals the fleet. A [service failure](stage-2/screens/8-service-down-light-desktop.png) gives different recovery instructions.
2. Select `crane`, then refresh. The [filter with no matches](stage-2/screens/5-no-match-light-desktop.png) keeps the fleet totals and offers a way back. A [fleet with nothing open](stage-2/screens/6-nothing-open-light-desktop.png) has zero totals.
3. During a [refresh](stage-2/screens/4-reading-again-dark-phone.png), old values dim. [Changed totals](stage-2/screens/3-changed-since-the-last-read-light-desktop.png) show their previous values.

The [HTML](stage-2/src/dashboard/page.html) defines the form and status regions. [readFleet](stage-2/src/dashboard/page.js#L37-L61) checks the summary before requesting exposures and ignores late responses. [CSS below 720 px](stage-2/src/dashboard/page.css#L160-L191) turns each row into a labelled block. [index.ts](stage-2/src/dashboard/index.ts) packages these files into one self-contained response. The [feature map](stage-2/FEATURES.md) traces writes from HTTP through validation, state and the journal.

## How to read this repository

| To see | Read |
|---|---|
| The factory as a product: seats, gate, evidence rules, run ledger, cost, limits | `FACTORY.md` |
| Real room moments: hand-offs, a pre-candidate warning, catches, rulings | `TEAMWORK.md` |
| What each seat owns and the rules it follows | `mandates/` |
| The numbered requirements and every decision with its reason | `NOTES.md` |
| What broke in this run and the check that now catches it | `LEARNING.md` |
| Generic checks any factory can reuse | `factory/checks/` |
| The room, unedited | `room.json` |
| Tokens per model | `usage.json` |

## Honest disclosures

1. **Three lines of a later stage's test file, seen and not used.** During stage 2 one of the
   optimizer's searches used a wildcard and printed three lines of the stage 3 test world (a function
   signature and the start of its docstring). The optimizer reported it in the room itself at
   15:12:34 UTC. The lead recorded it in `NOTES.md` at 15:12:43 and ruled: do not use or repeat them,
   and name files exactly in every search from now on. No seat used them. The lines say what the
   participant guide already says about stage 3.
2. **The operator seeded the repository before the dispatch.** One commit by `operator`,
   "factory: mandates, checks and notes template (no product code)", put the mandates, the generic
   checks and empty `NOTES.md` and `LEARNING.md` in place. All 210 other commits through 395a86e are by seats. Of these, 208 also credit Claude Opus 5.5 in a co-author trailer.
3. **A bug in our own watcher, outside the room.** In practice run e10 our operator script read the
   words "STAGE 4 FINAL" inside a lead message that only said "push nothing until I post STAGE 4
   FINAL", and stopped watching. Nothing was typed into the room and the seats went on. The fix: count
   a final only when a lead message starts with it (`operator/run.py`). It did not affect the judged
   run.
4. **Practice runs had outside events.** In e7 an operator cleanup restarted Docker for about a
   minute, the builder's provider account hit its weekly limit, and the run machine slept for 71
   minutes with its lid closed. e7 is a practice run and is not judged. `FACTORY.md` lists it in the
   ledger with these notes.
5. **The seats drafted the first README and FACTORY during the run.** We used an agent to prepare the submission drafts after the run. The seats' drafts are in git history.
