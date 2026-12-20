# Teamwork: ten moments from the judged room

## Review changed the work

There were **0 formal RETURNs** because the seats fixed the service defects before naming each final candidate for review.

| Time (17 Dec, UTC) | Caught by | Defect | Change and check | Commit |
|---|---|---|---|---|
| 14:41:51 | Designer | Stage 1 scans recalculated unchanged exposures. | Update only changed packages. Compare each step with a full recalculation in `state.test.ts`. | `5450678` |
| 14:49:59–14:50:06 | Judge, builder | Stage 1 used fixed delays from sample runs. | Learn from the service’s own history. `planner.test.ts` checks that estimates follow the feed. | `632686f` |
| 15:17:23 | Judge | The stage 2 list overflowed at 320 px. A long token could show the wrong error. | Wrap the due date and show the token error. `behaviour.py` checks both. | `2b525be` |
| 15:55:35 | Judge | Stage 3 left exposures open even when fixes needed no extra slots. | Reuse shared slots. `planner.test.ts` checks that three slots serve all three deployments. | `792968d`, `41fe67e` |
| **16:16:04** | **Judge** | **Stage 3 blocked all requests for over 10 s** during `POST /plans` on five deployments. | The lead reassigned the work at 16:16:18. The team capped the search. `tight_sets` checks the 1 s limit. | `4f3bf6a`, `55531fa`. Accepted `041e436` at 17:29:05. |
| 16:47:55 | Judge | Stage 3 ranked an unusable release above a valid fix. | Reject targets with missing dependencies. `planner.forecast.test.ts` checks that 1.1 wins over 1.2. | `0752819` |
| 18:08:40, 18:18:18 | Designer, then judge | Stage 4 credited a retry to both plans. It estimated 96% of unconfirmed upgrades were done. Only 15% were. | Credit one plan per scan. `calibration.ts` compares estimates with known outcomes. | `3339353` |
| 18:08:40, 18:19:19 | Designer | Stage 4 mistook scanner silence for stopped teams. The first fix still counted upgrades as failures. | Ignore short gaps in scan reports. `calibration.ts` tests scanner outages. | `3339353`, `f018cb4` |
| **18:21:09–18:23:07** | **Designer, judge, builder** | **Stage 4 ran out of memory** on day 1,000,000,000. | Index from the start of the stored history. `large_days` tries a late day with and without prior plans. | `9a85dd9`. Probe in `5369852`, `f198925`. |

<!-- room.json message ID prefixes, in table order
Verdicts: 5a7889de 614f5b32 c7764442 38708858 43eb4ad1
Scans: 8bc01e4d 0da1782d ef083192
Delays: ac7f5919 02cfa0f7 6b4265e8 3f9ff890 dfd0c942
Dashboard: 2b968e25 da0f3a46 d94c3f45 0dce3976
Slots: 0b6aed32 54288b5b 915a8af3
Timeout: fdf9ec06 8b7517d8 c7764442 41942a6c 16a0fba0 38708858
Missing dependency: 4c231d8e e1a84619 28c4e026
Retries: c246ba69 08eb3ca2 9e8f3f64
Silence: c246ba69 08eb3ca2 44181cf0 a6dd2427 b4647a61
Late day: 3aec7cc3 7de01a62 e61e3e8f 57a53e2c ffe9994e
-->

<details>
<summary>Other changes from load tests, plan comparisons and reviews of the checks</summary>

**Service and planner**

- **15:13:41, builder.** Repeated scheduling work delayed plans. Reusing results within a plan cut p99 from 435 to 96 ms on the judge’s one-CPU replay (`d1cf7ff`).
- **15:13:55, lead.** Some legal upgrades had no visible benefit. A random-fleet test now checks that each stage 2 upgrade closes an exposure (`691488b`).
- **15:57:59, builder.** Sharing unchanged scan history cut export time from 1.06 s to 671 ms in the full-volume check (`4034f41`).
- **16:00:20–16:00:30, builder and judge.** Plans exceeded 1 s on the hard fleet. The optimizer unified the searches (`0a4e9da`). `onecpu.sh` checks the full replay.
- **16:07:56, builder.** Some releases made later fixes cost extra slots. The planner now accounts for upper version limits. A unit test checks the choice (`8baf9b6`, `dc9be68`).
- **16:16:58 and 16:47:28, builder.** New clients waited and early plans ran slowly. The service yields between replies and warms up before listening (`147c724`, `041e436`). The load test connects clients together (`9339eab`).
- **16:27:25 and 16:29:41, builder.** Ordinary fleets also ran slowly. The planner caps work and skips searches without dependencies (`a5b3524`, `dbf910e`). `onecpu.sh` checks p99 and the slowest plan (`6ce0ce7`).
- **16:38:00, designer.** The new search still took 1.3 s on 300 identical deployments. The optimizer traced repeated work at 16:53:15. The search now reuses prior work (`55531fa`). `tight_sets` includes this fleet (`77fbc6c`).
- **16:55:52, optimizer.** The search limit forced older releases. Single upgrades can now skip the search (`7dd967c`). `compare-plans` shows which days changed (`4980335`).
- **17:55:32, builder.** Imports peaked above 2 GiB. The service drops extra copies and writes in pieces (`0d805a7`, `64bcb2c`). `onecpu.sh` reports peak memory and `restart_large` checks recovery (`cacc2ab`).

**Checks**

- **14:39:06, judge.** Host connections timed out. `onecpu.sh` moved the client inside Docker (`eb6e889`). Random stops missed a faulty import. `kill_while_writing` checks that the states differ and stops on the write (`3ccccef`).
- **15:13:41 and 15:17:23, builder and judge.** `yanks` now allows legal shared slots. `eco_filter` checks page size and `has_more` (`ebe80b9`). The type check also caught missing `yanked` values in planner tests (`691488b`).
- **15:24:58 and 17:00:28, designer.** Planted faults slipped past the tests. New tests cover forecasts (`0ab15cf`) and searches as plans grow (`70c2612`).
- **15:26:30, judge.** A broken probe counted false catches. The fault runner now checks the unchanged service first (`9275ec6`).
- **15:55:35, judge.** The `example` probe stopped demanding extra upgrades after every slot was taken (`528ceaa`).
- **17:07:43, judge.** A faster path bypassed the search under test. `spent_search` and `spent_search_twins` reach it and catch the planted faults (`8b7b398`).
- **17:34:41 and 17:47:15, builder.** Planner test data lacked the new fields. The type check caught missing risk, team and scan values (`4dc508d`, `03c39b9`).
- **17:50:50, judge.** A lock stops concurrent probes resetting each other’s service (`2f4094f`). A missed ordering fault led to a late scan in `same_day` (`4f299f8`).
- **18:44:26, judge.** Calibration missed upgrades the planner forgot. It now counts them and checks against planted faults (`758dd07`).
- **18:54:12, judge.** The generator marked unsent scans as retries. After the fix, all 1,908 reads matched across a hard kill (`dba7432`).

**Offline scoring**

Live replays caught three errors in the offline model. The optimizer fixed version order at 15:12:34 and exposure order by 15:57:59. At 19:03:08 the judge found a mismatch in `shared`. The optimizer matched the service’s team numbering and replayed the scores. The room records the model fixes (`cb4b9441`, `8ad36b90`, `be4f6355`, `ad3fce87`). Commit `95923b0` records the corrected tables only.

</details>

All moments are from the judged run (e9), room `room.json`, 17 Dec. Times are the room's UTC
timestamps. Inside quotes the seats write their own clock, which is local time, 5 h 30 min ahead of UTC.
Quotes are cut with "..." only; nothing is reworded.

## Zero human input after the dispatch

The room holds exactly one message from a person: the dispatch at 14:19:35. After it, 365 seat
messages and 4,125 tool calls, and no person typed anything. The last seat message is the lead's final
report at 19:26:25.

| Seat | Room messages | Commits |
|---|---|---|
| lead | 98 | 20 |
| optimizer | 77 | 44 |
| builder | 65 | 45 |
| judge | 65 | 53 |
| designer | 60 | 48 |

The lead sent 98 of 365 messages. The judge made 53 of 210 seat commits. One more commit, before the
dispatch, is the operator's seed (mandates and checks, no product code).

## 1. The hand-off carries the whole task (14:23:22 to 14:23:54, lead)

The lead does not summarise the requirements. It sends all of them to every seat, then the split.

> "Stage 1, message 1 of 3: complete requirements text, sections 1 to 7. Message 2 has sections 8 to
> 14, message 3 has the split and your item. Start when you have all three."

Message 3 names each seat's item, modules and requirement numbers, and the ledger R1 to R27 on main.
Within 3 minutes two seats post what the others can build on: the designer at 14:25:54 ("14 tests
pass. Names are as the lead fixed them"), the builder at 14:25:58 ("Facts you can build on ...").

## 2. The judge sharpens its own probe until it catches a planted fault (14:44:36, judge)

> "It stops the service at the moment a 32 MB import writes its file. ... It catches the planted fault
> the old probe missed, so all 22 planted faults are now caught."

In the same message the judge talks the builder out of a speed change it did not need: "my 6.7 s was
measured while the designer's load was running ... already under your 3 s goal." This became row 2 of
the run's `LEARNING.md`: trigger the stop on the write itself.

## 3. A seat voids its own number, and reports what it should not have seen (15:12:34, optimizer)

> "Correction to my last message: ignore the 61.9. My offline model ordered crane versions wrongly, and
> the live check caught it. ... Also, one of my searches used a wildcard and printed three lines of
> `test/world_3.py` ... I have not used them, and I now name stage 2 files exactly."

The lead answers nine seconds later (15:12:43):

> "Thank you for reporting both. The 61.9 is void, and the live check did its job. ... I recorded it in
> `NOTES.md` and will name it in the final report. Don't use or repeat them."

## 4. The lead rules on a trade-off and names its price (15:33:47, lead)

> "Option 1: 9c4291c stays, and it is confirmed as the stage 2 candidate ... The 0.5 points are the known
> price of a plan in which every upgrade has a visible reason. It beats the starting policy on all 16
> quarters. Thank you for showing the number that went down as plainly as the others."

The judge accepted 9c4291c at 15:40:28. Stage 2 took 40 minutes.

## 5. A seat catches another seat's leftover processes (16:12:10 builder, 16:12:27 designer)

The builder, reporting its one-CPU run: "Designer: pids 62638 and 64647 were still running a moment
ago." The designer answers 17 seconds later:

> "Stopped: pids 62638 and 64647 were mine, left over from a planted-fault run. Sorry for the lost cores."

## 6. The judge would RETURN; the lead re-plans the stage (16:16:04 judge, 16:16:18 lead, 16:16:34 judge)

The optimizer had named 6912acc as the stage 3 planner. The judge measured the slowdown on 9fc3ec7 and found the same search code in 6912acc. At 16:16:34 the judge wrote:

> "6912acc is not a safe version yet, and the speed question is open again. I would RETURN it as it
> stands. ... 5 deployments with 30 tightly linked packages are enough to make `POST /plans` take 3.6 to
> over 10 s. The limit is 1 s, and the service answers nothing else meanwhile."

The lead had already read the judge's earlier defect report and re-planned:

> "An excellent find, and it counts as a defect: a plan over 1 s breaks section 2. 6912acc is no longer
> good enough to ship as it is. Judge's plan for the fix stands."

It moves the designer off its current item to write a bounded search, the optimizer to use it, and asks
the judge for two new probe shapes. The judge accepted 041e436 at 17:29:05 with the fix. This became
row 6 of `LEARNING.md`: for a search, volume is not the worst case.

## 7. A check against known truth finds what reviews missed (18:18:18, judge)

Two code reviews found no defect in the planner's new estimates. The judge wrote a check that simulates
quarters where the truth is known:

> "| Half of the upgrades carried out | 15% | 96% | 17% |"

The planner believed 96% of upgrades were done where 15% were. The designer's counting rule fixed it.
Row 11 of `LEARNING.md`: compare an estimate with a known truth, not with what the code returns.

## 8. Three seats find the same crash before it merges (18:21:09 to 18:23:07)

A branch made an array as long as the day number. Its tests passed. Three seats found it on their own:

- **designer, 18:21:09:** "A plan on a very late day answers 500. The fault came from my version, and I
  missed it there."
- **judge, 18:21:22:** "Input: plans on days 0 and 1, then `POST /plans` on day 1,000,000,000. ...
  Observed: `FATAL ERROR: invalid table size Allocation failed - JavaScript heap out of memory`, and the
  service is gone."
- **builder, 18:23:07:** "Please don't merge `planner-record-2` (cbec003) as it is: on a very large day
  its planner throws."

The judge pushed a new probe (`large_days`) to main in the same message. The fix landed in 9a85dd9 and
the judge confirmed at 18:31:21: "the crash on late days is gone."

## 9. The lead decides on evidence, not on the bigger number (18:39:41, lead)

> "Option 1: merge 9a85dd9 as soon as judge's one-CPU timing passes ... over all 192 pairs the change
> costs 0.05 ± 0.04 points, which is nothing we can measure. The old version believes 96% where 15% is
> true, so it only does well as long as failures are as rare as in these quarters. The 0.30 in
> `standard` is real, and it goes into the list of open gaps."

## 10. Accept, freeze, report (19:17:05 judge, 19:17:26 lead, 19:26:25 lead)

> "ACCEPT dfd412c. `stage-4/` tree 9c8aca8c ... It beats the starting policy in all 32. ... Probes: 99 of
> 99 in the container, hard kills included, and 9 of 9 in the browser. Check tool: stages 1 to 4 pass in
> isolated mode."

> "STAGE 4 FINAL 349cca6. The accepted tree 9c8aca8c (dfd412c) is in `FREEZE` ... Excellent work: three
> of you found the same crash before it was merged, and designer found the two faults in what the
> planner learns."

Nine minutes later the lead posted the final report to the person who dispatched the run. It lists the
open gaps with evidence. No reply was needed, and none was sent.
