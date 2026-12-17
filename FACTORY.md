# The factory

> Draft, written by the designer seat during the run. The run itself is over: four stages, all accepted.
> Only people can finish this:
>
> - **Team name**, in line 3 of `README.md`.
> - **Model spend per seat**, under "Time and spend", from `usage.json`, which this repository does not hold.
> - **The text in their own words.** Until then it is what the seats wrote about themselves.

Five coding-agent seats share one chat room and one git repository. They turn a written set of
requirements into a working service, one stage at a time. A person sends one message at the start of the
run and answers nothing after that. The lead opens each stage. One seat checks everything and is the
only one that can accept it.

## The seats

| Seat | Owns | Never does |
|---|---|---|
| lead | Requirement ledger, split into work items, decisions, when a stage is final | Write product code |
| builder | The core of the service | Run the full container suite |
| optimizer | The decision logic that the task scores, and the evidence that it beats the starting policy | Edit outside its module |
| designer | The user interface; when a stage has none, a separate implementation item | Edit a module another seat owns |
| judge | Requirement table, black-box probes, heavy checks, the only ACCEPT | Write product code |

The full rules are in `mandates/`, one file per seat. All five seats run Claude Code with
`claude-opus-5-5` at high effort; each mandate names this in its first lines.

## Set it up for another problem

You need Band Desktop, Git, Docker, Python 3, and whatever runtime your service uses. The interface
check also needs Playwright with Chromium.

1. **Create the repository.** Copy `mandates/`, `factory/checks/`, `.gitignore` and an empty
   `NOTES.md` and `LEARNING.md`. Commit them before any product code.
2. **Give each seat its own clone**, with the seat's name as the git user. All clones push to one
   shared remote.
3. **Create one agent per mandate file** in Band Desktop, with the mandate as its instructions and
   the clone as its folder. Add all five to one room.
4. **Set up the seat's configuration** from `mandates/harness/`. `claude-seat` starts a seat with no
   personal settings or memory. `claude-settings.json` and `no_prompt_bash.py` go in the
   configuration folder. `codex-seat` and `codex-config.toml` do the same for a Codex seat; this run
   has not used them.
5. **Check the safety limits.** Seats run commands without asking a person. The hook refuses some
   dangerous commands, questions to a person and long waits, but it is not a sandbox. Use a machine
   and account where that is acceptable.
6. **Replace the score runner** if your task has a score. `factory/checks/estimate.py` is written for
   this track's simulator, and `gate.sh --latency` uses it too. `container_check.sh` defaults to 2 CPUs, 3 GiB, 60 s to start and 1 s per
   answer; change these to your limits. The other checks need no change.
7. **Start the run** with one message to the lead that says where the requirements are.

## How a stage runs

1. The lead reads the requirements for this stage only, numbers them in `NOTES.md`, and records how
   it reads each unclear point.
2. The lead sends every seat the full requirements text and the split. Each item names its
   owner, the modules it may touch, the requirement numbers, the ports and a "done when" line. The
   interfaces between modules are in the same message, so nobody waits for another seat's code.
3. All seats start together. The judge writes probes from the requirements text, not from the code.
   The optimizer ships the starting policy first, then looks for a better one.
4. The builder joins the modules and names one commit. The judge runs the cheap checks on it while
   the optimizer keeps searching until an agreed stop time.
5. The lead names the final candidate. The judge checks that exact commit on a fresh clone and posts
   ACCEPT or RETURN.
6. After ACCEPT, the lead confirms that the folder about to ship is the one accepted, and records
   its tree hash in `FREEZE`.

**A handoff** names the commit, the requirements it covers, what was run with its result, and what
was not checked. It ends with open questions and what would have made the work faster. The receiver
never has to search the room for the task.

**A seat reads messages only between turns.** It therefore ends its turn to wait, and names who owes
it the next message. Without this rule, two seats can wait for each other with nobody to wake them.

## How bad work is caught

| Risk | What catches it |
|---|---|
| The code passes the examples but misses the text | Probes written from the requirements, and a table where each sentence names its proof |
| The probes are too weak | The judge plants faults in a scratch copy, and the probes must catch each one |
| It works on the author's machine only | `gate.sh`: fresh clone, clean build, no network, the stated limits |
| An answer is lost in a crash | Hard kill and restart, then a recorded set of reads is compared |
| It is too slow on a smaller machine | Full data volume on one CPU, with a target five times stricter than the limit |
| A small input is the slow one | Small inputs with every degree of tightness: easy, only large answers, no answer at all |
| A better score comes from lucky cases | Separate cases for tuning, for confirmation and for the judge |
| One seat's view goes untested | A second seat challenges the decision logic from the text before reading it |
| A screen works but is hard to read | The running page is operated by script at phone and desktop width, with a screenshot of every state in both themes, and the designer and the judge look at them |
| The shipped folder is not the accepted one | Tree hashes are compared before the freeze |

**Recovery.** A RETURN lists every defect at once, each with the requirement, the input, the expected
and observed result, and the files the fix may touch. The owner fixes them all in one commit. After
three RETURNs on one item, the lead plans it again instead of patching. A problem corrected twice
becomes a check and a line in `LEARNING.md`.

### What was caught in this run

- **A storage bug, before it was pushed.** A test that simulates a full disk showed that after one
  refused write, later writes could fail too. Writes now go to an explicit position in the file.
- **Faults planted on purpose.** The judge planted 19 faults in stage 1 and 59 in stage 2. The final
  probes caught all of them. On the way, two stage 2 faults got through, because no probe checked the
  size of each page under a filter. One does now. In stage 3, 4 of the 21 faults in the decision logic got through
  at first: after a change, the probe for the last search no longer reached it. Two new probes do, and all 21 are caught.
- **A check that did not test what it claimed.** A restart under load was meant to replay a long
  history, but the kill landed after the state had been compacted. The file name gave it away, and
  the check was repeated earlier in the run.
- **Weak points in simple decision rules.** The independent challenge produced three small cases where
  a sensible-looking rule does worse than the best possible plan. The optimizer's next version
  solves two of them. The third was dropped, because it is rare and the cure would change systems for
  no benefit of their own.
- **A better score for the wrong reason.** One version of the decision logic used constants measured
  on sample cases. The judge and the lead turned it down, because it would be wrong wherever the real
  numbers differ. The replacement learns them from the service's own record. It scored the same on the
  tuning cases and better when the delays were changed.
- **Rules without a unit test.** A seat that had not written the code planted 10 faults in it, and the
  unit tests it ran missed 8. Tests for all 8 were added the same evening. In stage 2 the same method
  showed that the unit tests of the decision logic caught 3 of 14 faults. After 12 new tests they
  caught all 14, and 10 more.
- **Checks that could not fail.** One check for overlapping text also passed on a page where the text did
  overlap. A screenshot showed it. One probe failed on the correct service too, so the faults it
  "caught" did not count. Both were replaced, and the fault runner now tests an unchanged copy first.
- **Slow plans at full volume.** With stage 2 data on one CPU, one plan request in a hundred took 435 ms or
  more, and the limit for that is 200 ms. Reusing results within one plan brought it to 96 ms, with the
  same plans.

- **Five systems that stopped the service.** In stage 3, upgrades can require each other. Plans were fast for a
  fleet at full volume, yet a probe with 5 deployments and 30 tightly tied packages waited more than 10 seconds
  for one plan. The search now has a bound on its work, and a simpler search takes over when it is spent. One limit is
  left: on made-up fleets whose 300 systems all run different releases, a plan may leave an upgrade slot unused.
- **The same defect in a larger form.** The owner of the fix also tried 300 equal deployments, which nobody had asked
  for: 19.6 s at first. The judge made it a probe, and that probe then failed on the fixed version, for another reason.
- **A bound that changed ordinary plans.** The fix kept every plan the same on one full-volume fleet and on three sample
  quarters. On another full-volume fleet the bound ran out in 31 of 180 plans, and some upgrades went to older
  releases. The seat that took over the commit found it by comparing plans there too.
- **Waiting behind a slow plan.** New clients waited up to 0.4 s longer than connected ones after a long plan. The service
  now answers one request per turn. The slowest answer fell from 730 to 266 ms, for about 14% fewer answers per second.

- **A finding withdrawn by its author.** In stage 4 the designer reported a day on which another plan would have lost
  less, and limits that seemed to cost 3.5 points. The lead made it the next experiment. The designer then changed the same day at
  random, as a control, and the loss moved just as far. The finding was withdrawn four minutes after it was sent, before anyone had
  built on it. Over 97 paired runs the gain was 0.26 points, and the limits stayed. Since then, two versions are compared over
  several draws of luck, with an error bar.

- **Two faults in what the decision logic learns.** In stage 4 the tests passed, the score was good and the judge's review had
  found nothing. A second seat then read the code with one question, "does it learn the truth?", and made up histories in which
  the truth is known. With half of the upgrades failing, the logic believed that more than nine in ten had worked. It also took a
  silent scanner for teams that had stopped. The judge turned the idea into a check with its own histories, and both are fixed.
  The lead took the fix although it scored 0.3 points less in one of four profiles: the old version did well only while failures
  are as rare as in the sample.
- **A fix with a fault of its own.** The change that the reviewer proposed for this crashed the service on very late days: it made a
  list with one entry for every day since day 0. The reviewer and the judge each found it on the branch, within minutes and
  before the merge. A proposed fix needs the same checks as any other change, the extreme inputs included.

- **Faults planted in stage 4.** All 140 are caught at the end, and 7 of 7 in what the decision logic learns. Three got past the
  checks at first, and the checks were tightened.

## Design choices and what they cost

| Choice | Why | Cost |
|---|---|---|
| One seat accepts and writes no product code | The author of a change does not approve it | One full seat that ships no features |
| Interfaces fixed before any code | Four seats can start at once | A wrong interface would affect every seat |
| One owner per module | No merge conflicts on the same file | Small changes need a message to the owner |
| Probes kept outside the service folder | A new probe does not change the accepted folder | Two places to look for tests |
| One heavy check at a time | Timings are not distorted by another seat's load | Seats queue, and the rule can be broken by accident |
| No questions to a person | The run does not stop overnight | Unclear points are settled by assumption, so each is written down |
| The same model in every seat | One setup to maintain | Seats can share a blind spot, so the judge works out some claimed numbers again |

## What did not go smoothly

- **Two heavy runs overlapped.** Messages crossed, and two seats loaded the machine at the same time.
  The slowest answers looked several times worse, and the runs were repeated. Give the slot to one
  seat by name, and have that seat say when it is free.
- **The command hook stopped harmless commands.** It read an example inside a document as a real
  command. Write files with the file tool, and use literal paths in commands.
- **Work was asked for twice.** A request for a load run arrived after the run was finished. Name the
  commit and check whether its service code changed before repeating a run.
- **Two seats did the same work.** A review list went out without saying who takes each item, and two
  seats wrote the same tests. Name one owner per item in the message that posts the list. In stage 2
  the designer and the judge again both wrote browser checks, partly for the same things.
- **A search showed later material.** During stage 2, a wildcard search printed three lines of a stage 3
  test file. It was reported at once and recorded in `NOTES.md`, and the lines were not used. Searches
  now name the files of the current stage.
- **A gain did not last.** Discounting the future faster scored 0.2 to 0.4 points better on the cases used
  to choose it, and no better on 16 new ones. Judge a small gain on new cases before counting it.
- **Full volume came late.** The slow plans of stage 2 showed up after the first measurements of the new
  decision logic, not before. Run the full-volume files on the first joined commit.

- **Two seats changed one file.** In stage 3 two seats worked on the same search at the same time, although each file has
  one owner. Messages crossed, the fix was merged twice, and everything was measured again each time. Agree
  on the interface first, and let one seat push to the file.
- **A speed finding was closed too early.** It was checked on 15 of 180 days. On all of them the slowest plan took almost
  three times as long. Close it only on the full file.
- **Table runs and timing runs shared one laptop.** In stage 4 two seats compared planners while a third measured speed, and its first
  numbers came from a machine under heavy load. Both seats then stopped everything until the timing was done. Long runs should
  save each result at once and be able to pause.
- **A probe asked for more than the text.** It happened twice, and each time a seat spent time on a defect that was none.
  Quote the sentence that a finding breaks before sending it.

## Tried and dropped

| Idea | Why it was dropped |
|---|---|
| Add the expected cost of future problems to the ranking | Urgent work waited, and the score fell |
| Plan every item weeks ahead against sampled futures (stage 1) | Worse than a much simpler discount on fresh cases |
| Add that discount on top of the newer planner | It counted the same effect twice |
| Stop counting cost at an assumed end date | It scored higher, but the requirements give no such date |
| Upgrade more systems for free when they share a slot (stage 2) | About 0.5 points better, but a reader of the plan could not see why those systems change |
| Visit each shared group only once (stage 2) | The score fell from about 62 to 42 |
| Look at larger sets of upgrades (stage 4) | 0.26 points better on average, from three of 12 quarters, and the time it costs at full volume was not measured |
| Charge a set of upgrades for the problems it makes impossible to fix later (stage 3) | On tiny fleets 0.9% above the best possible loss instead of 2.9%, but no gain in 18 full quarters, and the slowest plans took over a second |
| Halve the search work again (stage 3) | The worst quarter fell by up to 1 point |

## Time and spend

| Stage | Time | RETURNs | Share of the starting policy's loss avoided: mean, worst case |
|---|---|---|---|
| 1 | 41 minutes, 19:49 to 20:30 | none | 57.3%, 52.5% |
| 2 | 40 minutes, 20:30 to 21:10 | none | 62.2%, 53.7% |
| 3 | 109 minutes, 21:10 to 22:59 | none | `standard` 70.9%, 61.7%; `shared` 79.3%, 67.1%; `staggered` 80.7%, 69.8% |
| 4 | 107 minutes, 22:59 to 00:46 | none | `standard` 66.9%, 61.0%; `shared` 75.1%, 69.5%; `staggered` 76.6%, 73.3%; `interrupted` 71.4%, 64.7% |

The shares come from cases the judge chose and nobody had used before: 8 in stages 1 and 2, then 8 for each profile of
the simulator. Every stage has its own starting policy and simulator, so the shares of two stages cannot be compared.

A RETURN is a formal refusal of a named candidate. Defects found earlier do not count: in stage 3 the slow plans for
five systems, in stage 4 a crash on very late days and two faults in what the decision logic learns.

**Model spend per seat:** to be filled in by the team, from `usage.json`.

Times come from the commits: from the setup commit, or the end of the stage before, to the recorded
verdict. In stage 1, every endpoint was on the main branch after 12 minutes.

The stage 2 version that shipped is not the best scoring one. An earlier version scored 62.4% on the
judge's cases and 0.5 points more on 16 others. The difference is the rule that every upgrade must
close an exposure, which the lead chose so that each line of a plan has a reason. Stage 3 lifted that rule,
because sets bring in such upgrades anyway.
