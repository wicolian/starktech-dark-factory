# NOTES: requirement ledger and decision log

Written by the band during the run. The lead owns the ledger; any seat may add a decision.

## Requirement ledger: stage 4

R1 to R47 stay in force, with the changes below. Section names are those of the stage 4 requirements.

| # | Requirement (short) | Section | Owner module |
|---|---|---|---|
| R48 | POST /advisories/{id}/amendments: feed, `day` and at least one of `ranges`, `severity`; new values from then on; idempotent; 409 withdrawn | Amendments and withdrawals | wire, packages |
| R49 | POST /advisories/{id}/withdrawal: feed, `day` only; exposes nothing from then on; idempotent; amending, withdrawing or flagging it later is 409 withdrawn | Amendments and withdrawals | wire, packages |
| R50 | Every advisory record shows current `ranges` and `severity`, `amended_day` and `withdrawn_day`, each a day or null | Amendments and withdrawals | views |
| R51 | Flag with `since` from 0 to its `day`, else 422; before `published_day` 409 before_publication; `exploited_day` is `since`, else `day` | Exploits found late | wire, packages |
| R52 | Exposures by moment: requests in order of `day`, then acceptance; `opened_day` is the day of the first moment; `fix_by` follows the severity on the day read; the past is shown as known now | Exposures over time | exposures, views |
| R53 | A scan's `day` up to 14 below the highest accepted day, lower is 409 stale_time; it changes what runs only until the later scan; `last_scan_day` is the highest scan day; every other request keeps the old rule | Late scans | state, exposures |
| R54 | `known` with `as_of` on GET /exposures and GET /summary: `as_of` to the highest accepted day, else 422, also without `as_of`, after `as_of`; shows what the requests accepted before the first one dated after `known` say | Reading what was known | state, http |
| R55 | POST /acceptances: team (own) or ops, `until` >= `day`, 404 deployment, 409 not_exposed, 201, idempotent | Accepted risk | wire, acceptances |
| R56 | `accepted_until` on every exposure; an accepted exposure is not overdue, weighs 0 and does not count for rule 4 on the plan's day | Accepted risk | views, planner |
| R57 | An upgrade of a plan may fail: the deployment runs what its scans say, and a later plan may ask again | Upgrades that fail | planner |
| R58 | Import of a stage 3 export: goes on, old answers repeat as they were; then a scan below the document's highest day is 409 stale_time and `known` below it is 422 | Upgrades | transfer, replay |
| R59 | Planned quarters lose less than the stage 4 starting policy on every quarter, in each of the four profiles of the sample quarters | A starting policy | planner |

## Requirement ledger: stage 3

R1 to R38 stay in force, with the changes below. Section names are those of the stage 3 requirements.

| # | Requirement (short) | Section | Owner module |
|---|---|---|---|
| R39 | `requires` on a release: at most 10, another package of the same ecosystem, each at most once, a range as in section 3 in that ecosystem's order; shown on every release record, `[]` when none; the package named need not exist | Requirements | wire, state |
| R40 | `via` on every exposure: the top-level packages that reach the exposed package over requirements between packages that run; names in order, no repeats, `[]` when none (a circle) | Top-level packages | via, state |
| R41 | Rule 3: after a deployment's upgrades are carried out together, every requirement of and on an upgraded package holds; a required package that does not run is a requirement that does not hold | Plans | planner |
| R42 | Rule 4: fewer than `slots` slots only when no set of upgrades of one deployment that may join the plan together would close an open exposure | Plans | planner |
| R43 | `as_of` on GET /exposures and GET /summary: 0 to the highest accepted day, else 422, after `limit` and `after`; the fleet at the end of that day: exposures, version, via, exploited, overdue, weights and criticality of that day | Reading the past | history, state, http |
| R44 | `as_of` on GET /deployments/{id}: criticality, windows, packages and last_scan_day of that day | Reading the past | history, state, http |
| R45 | Import of a stage 2 export: releases require nothing, the quarter goes on, old answers repeat as they were; from then on `as_of` below the highest day of the document is 422 | Upgrades | transfer, service |
| R46 | The stage 3 starting policy: single upgrades in repeated walks, then the first exposure a set closes, with the fewest upgrades | A starting policy | planner |
| R47 | Planned quarters lose less than the stage 3 starting policy on every quarter, in each profile of the sample quarters | A starting policy | planner |

## Requirement ledger: stage 2

R1 to R27 stay in force with "package" read as "package in its ecosystem". Section names are those of the stage 2 requirements.

| # | Requirement (short) | Section | Owner module |
|---|---|---|---|
| R28 | Package = ecosystem and name; optional `ecosystem` on release, advisory, scan entry, default `plain`, other values 422; every record names it | Ecosystems | wire, state |
| R29 | A deployment's `packages` ordered by ecosystem, then name; GET /exposures takes `ecosystem`, other values 422 | Ecosystems | state, http |
| R30 | Four version grammars and orders, at most 64 characters, range bounds in the advisory's ecosystem | Versions | versions |
| R31 | Same version, different text: rules use the order; records keep the text as written by the request that gave it | Versions | versions, state |
| R32 | Slots: upgrades of one non-plain package to one version share a slot, plain takes one each; rules 3 and 4 count slots | Plans | planner |
| R33 | POST /yanks: names the release as released, 409 unknown_release, 409 already_yanked, idempotent; scans may still report it; no plan moves to it | Yanked releases | state, planner |
| R34 | POST /freezes by a team (own) or ops: from >= day, until >= from, 404, idempotent; no upgrade on a frozen day | Freezes | state, planner |
| R35 | Import of a stage 1 export: all packages plain, the quarter goes on, answers given before the export repeat exactly as they were | Upgrades | transfer, service |
| R36 | GET /dashboard: no token, served by the service, nothing from another host, the listed `data-testid` elements | Dashboard | dashboard |
| R37 | Dashboard behaviour: nothing of the fleet before open or with a token that is not the ops token; refresh keeps token and filter; first 50 exposures in order | Dashboard | dashboard |
| R38 | Planned quarters lose less than the stage 2 starting policy on every quarter | A starting policy | planner |

## Requirement ledger: stage 1

| # | Requirement (short) | Section | Owner module |
|---|---|---|---|
| R1 | What a deployment runs is its latest scan, nothing else changes it | 1.1 | state |
| R2 | Exposed exactly while running the package inside one of the ranges | 1.2 | state, version |
| R3 | Plan: in-window deployments, packages they run, newer released versions, at most `slots`, one per deployment and package | 1.3 | planner |
| R4 | Fewer than `slots` only when nothing allowed would close an open exposure | 1.4 | planner |
| R5 | Fix-by is set at opening and never changes | 1.5, 8, 9 | state |
| R6 | Dockerfile, RUN.md, `-e PORT`, no network at run time, 2 vCPU, 3 GiB, healthy in 60 s | 2 | packaging |
| R7 | 50 requests in flight, full data volume, 1 s per request (10 s reset and import) | 2 | http, all |
| R8 | State survives a restart, including a hard kill; each sent response stays true | 2 | journal |
| R9 | Day from the request; lower than the highest accepted is 409 stale_time; rises only with 200/201 | 3 | state, http |
| R10 | Version grammar and numeric order; ranges; introduced older than fixed | 3 | version, wire |
| R11 | Name and id grammar; string order | 3 | wire, state |
| R12 | /health; error shape; 422 for malformed, missing, wrong type, out of range, unknown field; 404 for unknown path ids | 4 | http, wire |
| R13 | Check order: token, permission, path ids, body, repeated key, stale_time, state | 4 | http |
| R14 | Reset: validation, 204, replaces everything, invalid changes nothing | 4 | wire, state |
| R15 | 401/403 and the caller table; another team's deployment is 404 | 5 | auth, http |
| R16 | POST /tokens: role xor team_id, 404 team, 409 token_taken (ever held), old token unknown, token not echoed | 5 | auth |
| R17 | POST /releases, 409 already_released | 6 | state |
| R18 | POST /advisories, 1..10 ranges, bounds, 409 already_exists; exploited flag, 409 already_exploited; GET advisory | 7 | state |
| R19 | Scans: replace all, duplicate package 422, unknown_release 409, package order, last_scan_day | 8 | state |
| R20 | Changes: at least one field, new values from that day, open fix-by unchanged | 8 | state |
| R21 | Exposure life cycle: opens by scan or publication, closes, reopens as new; fields; fix_by bands; overdue | 9 | state |
| R22 | GET /exposures: order, team view, deployment_id, limit 1..500 default 100, after, has_more | 9 | state, http |
| R23 | POST /plans: shape, slots 0..1000, one plan per day, 409 already_planned, changes nothing that runs | 10 | state, planner |
| R24 | Weight and GET /summary as of the highest accepted day | 11 | state |
| R25 | Idempotency-Key on every POST listed, 1..200 characters, scoped to the caller, first response replayed incl. refusals, 409 idempotency_key_reuse, before stale_time, across a restart | 12 | idempotency |
| R26 | Export and import: everything, incl. completed responses; foreign document 422 and no change | 13 | transfer |
| R27 | Planned quarters lose less than the starting policy on every quarter | 11, 14 | planner |

## Decisions

Each line: time, seat, decision, reason, commit.

Stage 4:

- 00:12 lead: the planner of 9a85dd9 replaces 3f9cf90, although it scores 0.30 ± 0.09 points lower in `standard`. Over 192 pairs in all four profiles the cost is 0.05 ± 0.04 (standard 67.04 to 66.75, shared 74.27 to 74.27, staggered 74.80 to 74.71, interrupted 70.42 to 70.61). 3f9cf90 counts a failed upgrade as done once a later plan repeats it, and takes a silent scanner for a stop of all teams: it believes 96% done where 15% are (`checks/stage-4/calibration.ts`). It does well only while failures are as rare as in these quarters, and the requirements promise no rate.
- 00:08 lead: the judge accepts plans up to 220 ms at p99 on the ordinary full-volume fleet at one CPU as a missed goal, named in the verdict. The requirement is 1 s; no plan may take over 500 ms.
- 23:42 lead: sets of up to 10 upgrades stay out of stage 4: +0.26 ± 0.08 points from 3 of 12 seeds, with plan times not measured.
- 23:41 lead: memory may reach 1.86 GiB during an import. The old and the new state stand side by side, so that a refused document changes nothing.
- 23:05 lead: the body of an amendment, a withdrawal, a flag with `since` and an acceptance follows section 4 as before: null, a wrong type, an unknown field or a missing one is 422. Version bounds of an amendment follow the advisory's own ecosystem; its id in the path is looked up first.
- 23:05 lead: a flag is checked in the order withdrawn, already_exploited, before_publication. The text gives no order between them; what holds for the advisory as a whole comes before what depends on the body.
- 23:05 lead: an unknown or foreign `deployment_id` in POST /acceptances is a state check like in POST /freezes: after 422, the repeated key and stale_time, and before not_exposed.
- 23:05 lead: an acceptance belongs to the deployment and the advisory, not to one exposure: it still covers an exposure that closes and opens again before `until`. A second acceptance of the same pair is a new 201, and `accepted_until` is the highest that covers the day.
- 23:05 lead: an accepted exposure still counts in `open_exposures` and, when exploited, in `exploited_open`. The text takes it out of `overdue` and `risk` only.
- 23:05 lead: scans and changes answer with the deployment as it is now, also when the scan was dated earlier and changed only the past.
- 23:05 lead: an exposure is followed through every moment, not only through ends of days: one that closes and opens again on one day has that day as its `opened_day`.
- 23:05 lead: `known` is cut by order of acceptance. Any accepted request with a later `day` makes the cut, also a plan or a token. After the cut only two kinds of request can say something about a day up to `known`: late scans and flags with `since`. Everything else is dated after `known`.
- 23:05 lead: the highest day of an imported stage 1, 2 or 3 document is the lowest day for late scans and for `known`. It is part of the state like the lowest `as_of`: it survives a restart, an export and the next import, and a reset lifts it.
- 23:05 lead: a late scan may name any version released by the time it arrives, whatever the release's `day`: section 8 asks only that it has been released.
- 23:10 builder: a deployment keeps its standing for every moment at which it changed. A late scan replays that one deployment from the scan's day to the present, at most 14 days: the scan, later scans, and news of advisories, in order of their moments. What stood there before is kept next to it with the highest day at which it was replaced, which is all that `known` needs (`Timeline.revise` in `history.ts`).
- 23:10 builder: an advisory keeps every revision of its ranges and severity with its moment. `fix_by` is worked out when it is read, so an amendment of the severity touches no exposure.
- 23:10 builder: `history[].upgrades` tells the planner two days: that of the scan that first shows the upgrade, and the highest day by which that scan had arrived. A late scan of an earlier day replaces both.

Stage 3:

- 21:57 lead: an upgrade that closes nothing may also take a slot of its own when it makes a later fix cheaper. This replaces the last sentence of the 21:13 decision. Rules 1 to 4 allow it, and the planner of 8baf9b6 scores better with it.
- 21:48 lead: a plan has a bound on its search steps, so that no fleet can hold the service past the 1 s limit. When it is reached, a plan may leave a slot unused although a set exists. The judge's hard shapes must be solved without reaching it.
- 21:37 lead: speed bars on one CPU: `/plans` p99 under 200 ms on ordinary full-volume fleets, no plan over 400 ms on the judge's hard fleet, where every release requires ten others.
- 21:51 builder: the service answers one request per turn of the event loop, in order of arrival (`oneEachTurn` in `http.ts`). Node takes in one new connection per turn, so after a long plan 49 new clients waited up to 0.4 s longer than clients already connected. On the hard fleet at one CPU the slowest mixed answer went from 730 to 266 ms; the price is about 14% fewer answers per second with 50 clients (one run each).
- 21:28 builder: each deployment keeps what it was at the end of every day on which it changed (`history.ts`), and reads with and without `as_of` take the same path. Scans that wrote a version the same way share one object; without that, the full data volume took 2.0 GB of the 3 GB container and an import 8.5 of its 10 s, with it 1.3 GB and 6.4 s on a busier machine.
- 21:28 builder: the history of an imported stage 2 document is followed by the line `["upgraded",2]`, as stage 1's is by `["upgraded"]`. Answers before it keep the form without `requires`, and the day it stands at is the first that `as_of` can read.
- 21:28 builder: `as_of` takes digits only, as `limit` does: an empty value, a sign or a decimal point is 422.
- 21:13 lead: `requires` follows the body rules of section 4: null, a wrong type, an unknown or missing field, more than 10 entries, the release's own package or a package named twice are 422.
- 21:13 lead: a requirement counts for `via` as soon as both packages run, also when its range does not hold: "requires" and "holds" are two definitions in the text.
- 21:13 lead: rule 3 looks only at requirements of or on an upgraded package. One that is broken already between two packages that stay does not block other upgrades of the deployment.
- 21:13 lead: `as_of` is checked after `limit` and `after` and before an unknown `deployment_id` in the query, as the other query values are. On GET /deployments/{id} the id in the path comes first (section 4).
- 21:13 lead: the lowest `as_of` after taking over a stage 2 or stage 1 document is part of the state: it survives a restart, an export and the next import, and a reset sets it back to 0.
- 21:13 lead: the stage 2 rule "every upgrade closes an exposure" is lifted. It was a choice for readers of the plan, not a requirement, and cost 0.5 points. A set now brings upgrades that close nothing by themselves anyway. An upgrade that closes nothing may join when it takes no slot of its own and lowers the expected loss.
- 21:13 lead: requirements reach the planner as intervals of release positions (`from <= i < until`), because the releases inside a range are neighbours in version order. The planner then compares integers, never version text.

Stage 2:

- 20:43 lead: optimizer reported that a wildcard search printed three lines of a stage 3 test file during stage 2. They say what the participant guide already says about that stage, were not used and were not passed on. Stage 2 files are named exactly in searches from now on.
- 20:35 lead: an unknown or foreign `deployment_id` in POST /freezes is a state check like `team_id` in POST /tokens: after 422, the repeated key and stale_time. `from` before `day` and `until` before `from` are 422 (value out of range).
- 20:35 lead: a scan that only rewrites the text of the same version keeps the exposure and updates its `version` text (R31).
- 20:35 lead: an empty `ecosystem` query value is 422, only the four names are allowed.
- 20:35 lead: releasing a version that was yanked is still 409 already_released: it is released, only not a target.
- 20:35 lead: answers repeated after a stage 1 import keep their stage 1 form, without `ecosystem`. They must survive a restart and a second export of the stage 2 service.
- 20:35 lead: `packages` holds no freeze or yank field; the requirements name none.
- 20:37 builder: the stage 2 export is `exposure-state-2`. A stage 1 document keeps its lines as they are and gets one line `["upgraded"]` after them, in the journal and in every later export: what stands before it was answered in the stage 1 form (R35).
- 20:37 builder: a repeated request gets its stored first answer before any refusal of its path or body, so a stage 1 refusal keeps its exact text although stage 2 would now word it differently or accept the request (R25, R35).
- 20:37 builder: `test/stage-1-export.json` is the export of the frozen stage 1 service after 34 writes, one of every kind and every refusal it stores, with the exact text of every answer.
- 20:54 designer: the dashboard's content policy allows `'unsafe-eval'`. Browser test tools evaluate their conditions inside the page (Playwright's `wait_for_function` failed without it). The page itself evaluates no text and sets all content as text, and only the script with the listed hash runs, so this opens no way in by itself. Accepted by the lead.
- 20:54 designer: the dashboard keeps the token in the open page only, so a reload asks for it again; the chosen ecosystem is in the address and survives. A token too long for a header (16 KB) is refused on the page like any other that is not the ops token.

Stage 1:

- 19:55 lead: TypeScript on Node 24, run directly by Node's type stripping, no runtime dependencies. One event loop makes every request atomic, starts fast, meets the latency bound, needs no build step.
- 19:55 lead: state in memory, one append-only journal written before each response, snapshot on reset and import. A write that reached the kernel survives a killed process (R8).
- 19:55 lead: probes live in `checks/stage-N/`, outside the stage folder, so a new probe does not change the accepted tree.
- 19:55 lead: R25, every answer given to a permitted caller with a valid key is stored, also 404, 409 and 422. Section 12 says a repeat returns the first response, "that includes a first response that was a refusal". The order of R13 still holds: an invalid body answers 422 before the key is looked up; 401 and 403 are never stored.
- 19:55 lead: "same body" means the same JSON value (key order and whitespace do not matter).
- 19:55 lead: POST /tokens with an unknown team_id is a state check (the id is in the body, not the path): after 422, the repeated key and stale_time, before token_taken.
- 19:55 lead: GET /exposures: a malformed `limit` or `after` (422) is checked before the `deployment_id` lookup (404), as a body is before state. Unknown query parameters are ignored, section 4 only bans unknown body fields.
- 19:55 lead: an exposure stays the same one when a scan moves the package to another version still inside the same advisory's ranges: rule 2 never stopped holding.
- 19:55 lead: both fields of a range are required and may be null; a missing one is a missing field (422).
- 19:55 lead: `windows` is returned in the order it was given.
- 19:59 designer: `day` is at most 2^53 - 181, so `day + 180` (the latest fix-by) is exact; a larger one is 422.
- 19:59 designer: a number is judged by its value, so `3.0` is the integer 3; a JSON object that repeats a field keeps the last one; a byte order mark is malformed JSON.
- 19:59 designer: a record in the journal is written to the kernel, not synced to the disk: it survives a killed process or container, not a power cut. A snapshot is synced before it replaces the old file.
- 20:02 designer: independent challenge of the plan policy, from the text alone, on an exact offline model (tiny fleets, every legal plan searched). Three cases where a sensible greedy policy loses. (1) Ranking by the loss saved until the deployment's next window ignores who competes for that next window: 1980 against 660. (2) Ranking by today's weight misses an exposure that passes its fix-by day before the next window: 13060 against 7490. (3) When the only closing upgrade is harmful, rule 4 forces it unless the slot goes to a harmless upgrade that closes nothing, which rule 3 allows: 33600 against 1260. Over 400 random fleets of 4 deployments with nothing published after day 0, loss against the optimum was 1.27 for section 14, 1.15 for today's weight per package, 1.14 for saved until next window.
- 20:05 builder: the history is a list of lines: a reset, accepted writes as requests (a plan also with its upgrades), refusals with their answer. Journal, restart, export and import all use these lines, so there is one way to rebuild the state.
- 20:05 builder: an export carries a SHA-256 digest of its lines, and the lines travel as JSON strings, so a client may re-encode the document. A document that fails the digest, or any line of which does not replay, is refused with 422.
- 20:05 builder: an unknown path or method answers 404 not_found without looking at the token, because section 5 asks for a token on the endpoints it names.
- 20:05 builder: a missing or invalid Idempotency-Key is checked together with the body, after the path ids.
- 20:06 designer: `POST /_test/import` blocks every other request while it runs: 0.86 s at the default load on a laptop, 2.2 to 5.2 s with every deployment scanned every day on one CPU (limit 10 s). Accepted by the lead, because it happens only on an explicit import.
- 20:08 judge: port plan. 20200 reference model, 20201 candidate under probes, 20202 and 20203 planted faults, 20204 to 20209 estimator (`--port 20204 --jobs 3`).
- 23:30 judge: port plan for stage 4. 20200 candidate under probes or for the gate's dashboard check; 20201 to 20203 frozen stages 1 to 3 for planted faults; 20205 to 20207 the same for probes; 20208 service to build request files; 20209 planted faults. The estimator uses 20202 to 20209 (`--port 20202 --jobs 4`), with the others stopped.
- 20:14 designer: a scan recomputes exposures only for packages it adds, moves or removes. An unchanged package keeps its exposures, because publication opens new ones as they come. Covered by a comparison with a full recomputation in `test/state.test.ts` (R2, R19, R21).

## Next stage

Work for later.

- Done: the designer's read of the planner as a new developer, five items. Unit tests for the parts that look
  ahead came in stage 2 (0ab15cf). The overview in `index.ts`, reasons and limits for the constants, one meaning
  for "share" and the simpler `sumExtra` came at the start of stage 3 (ee16fc3), with the same plans.
- Done: the designer's read of the stage 3 planner (7dd967c), seven items, at the start of stage 4, with the same plans.
  `sets.ts` is now `requirements.ts` (what goes together), `installed.ts` (what a deployment could do), `fewest.ts` and
  `any-set.ts` (the two searches) and `sets.ts` (`SetSearch`, which each plan and `groups.ts` create for themselves). All bounds
  on the work are in `limits.ts`. `listCandidates` is four functions, "may go alone" is checked in `sets.ts` only, and
  `test/planner.growing.test.ts` covers reuse and bounds. A planted fault it cannot catch: a reused answer that ignores
  the number of free slots, because while a plan only grows that changes nothing.

- Done: the builder's read of `state.ts`, `history.ts`, `service.ts` and `transfer.ts` of stage 3 (041e436), in the first commits of
  stage 4. `state.ts` is split into `packages.ts`, `exposures.ts`, `views.ts`, `planner-input.ts` and itself, `service.ts` gave `replay.ts`
  and `writes.ts` away, and positions of releases move in one place, `addRelease`. Two small items are left, see "Open gaps".

## Open gaps

What is known and not closed in the four stages. Stage 4 was accepted at dfd412c, which has the planner of 9a85dd9; its scores and figures are in "Stage 4 verdict".

**Answers and operation**

| Gap | Stage | Evidence | Who would notice | To close it |
|---|---|---|---|---|
| An import blocks every other request while it runs | all | On one CPU 6.9 s on the builder's stage 4 fleet (64bcb2c, `stress.ts --scans 300`), 4.2 s on the judge's ordinary one (dfd412c); the limit for the import itself is 10 s | Anyone who reads during an import: the answer comes after it, so later than 1 s | Replay the document in slices between requests, or in a worker thread |
| Memory during an import: old and new state side by side | 4 | Peak 1.86 GiB of 3 on the builder's fleet (64bcb2c), 1.40 and 1.22 GiB on the judge's two (dfd412c); goal 1.6 | Whoever runs it with less than 2 GiB | Drop the old state first, which gives up that a refused document changes nothing, or a smaller form of the history |
| An acknowledged write survives a killed process or container, not a power cut | all | `journal.ts` syncs snapshots, not each record; by decision (19:59 designer) | An operator whose machine loses power: the last writes may be missing | One `fsync` for all writes that wait, and a new measurement of the answer times |
| New connections freeze for 1 to 6 s on a Mac outside a container | 4 | 66 connections waited 3.9 to 5.9 s to connect; none of four container runs had a freeze | Who runs `stress.ts` against a service started directly on a Mac | Nothing in the service. Measure in a container. That closed connections pile up in macOS is likely, not tested |
| The dashboard shows the first 50 exposures and cannot turn the page | 2 to 4 | `FEATURES.md`, "More than 50 exposures" | A person in operations with a long list; the filter by ecosystem narrows it | A button that reads on with `after` |
| The dashboard's content policy allows `'unsafe-eval'` | 2 to 4 | Decision 20:54 designer: Playwright's `wait_for_function` failed without it | A security review | Leave it out, if no browser test has to evaluate conditions in the page |

**Speed of plans**

| Gap | Stage | Evidence | Who would notice | To close it |
|---|---|---|---|---|
| On the builder's fleet, p99 of `/plans` misses the goal of 200 ms at full volume on one CPU | 3, 4 | 276 ms, slowest 281 (041e436); 297 ms, slowest 333 (64bcb2c). Not measured again on one CPU with the planner of dfd412c; outside a container that planner is about as fast there as 3f9cf90 (p99 120 against 127 ms, optimizer). Judge's two fleets meet the goal on dfd412c: 182 and 190 ms, slowest 195 | Nobody at the 1 s limit of the requirements; a slower machine has less room | See "Speed still to win" below |
| The bound on the plan search: where it is reached, a slot may stay unused although a set exists | 3, 4 | Reached in 3 of 18 plans on made-up fleets whose 300 deployments all run different releases (slowest plan 1.0 s on a busy laptop, 0.8 s before), in none of 180 on each of three full-volume fleets. Measured in stage 3 (7dd967c), not again in stage 4 | A fleet with no two deployments alike and tightly linked packages. That was only tried on made-up data, so how near a real fleet comes is unknown | A search that shares work between deployments that are similar, not only equal |
| The bound on the search also changed the choice on the builder's fleet | 3 | Other upgrades than e5f609c on 38 of 180 days; 1,086 instead of 1,478 shared upgrades on day 0, with equal slots. The tuning quarters score the same | Unknown: the loss on that fleet was not measured | Play the fleet as a quarter with both planners |

**Quality of plans**

| Gap | Stage | Evidence | Who would notice | To close it |
|---|---|---|---|---|
| 0.5 points, because every upgrade had to close an exposure | 2 | 60.3 against 60.8 for 0bad61f, seeds 9301 to 9316; lower on 13 of 16 | The score of stage 2 only. Stage 3 lifted the rule | Nothing: stage 2 is frozen |
| Sets of more than 5 upgrades are not looked at | 4 | Up to 10 gave +0.26 ± 0.08 points over 97 pairs, nearly all of it from 3 of 12 seeds | Deployments that need 5 to 8 upgrades for one exploited advisory | A search outward from the package to fix, instead of by size |
| When every team goes silent, or the only one, the planner cannot tell a silent scanner from a stop of all teams | 4 | Comment in `carried-out.ts` (737f8b1). It takes the upgrades for done for up to two weeks and asks for others first. `node checks/stage-4/calibration.ts stage-4`: all 20 rows pass. After 20 silent days its bar covers only the belief about the teams | Operations, if all teams really stop: the same upgrades are asked for late | Nothing in the API tells the two apart; a signal that the scanner is alive would |
| A stop of only part of a team is seldom found | 4 | Comment on `SHOWN_THOUGH_STOPPED`: one upgrade shown speaks against a stop | A team of which some deployments stand still: its slots go on being used | Judge by deployment as well as by team |
| Learning from the record without its two faults costs 0.30 points in `standard` | 4 | 9a85dd9 against 3f9cf90: −0.30 ± 0.09 there, −0.05 ± 0.04 over all 192 pairs; where it is off, it expects too few upgrades to be done (61 against 79 in one made-up history) | The score of `standard` quarters | Leave a plan out of the count, instead of taking it for failed, in more of the cases a scan cannot decide |
| Packages that few deployments run, and exposures open 14 days or more, were not looked at on their own | 3, 4 | 42% of the gap to the planner that knows the future was on such old exposures in stage 2; not tested since | The loss, by an unknown amount | One played comparison for each |
| Rule 4 can force an upgrade that does not lower the day's weight | 1 | 33,600 against 1,260 on a made-up case; 14 of 31,268 upgrades on the tuning seeds | Hardly anyone | Nothing: dropped by decision, stage 1 is frozen |

**Checks and code**

| Gap | Stage | Evidence | Who would notice | To close it |
|---|---|---|---|---|
| 82 older planted faults were not planted again on the accepted commit | 3 | "Stage 3 verdict"; they were caught on earlier commits. In stage 4 all 140 of the list were caught on the accepted tree | Who relies on the probes after a change to stage 3 | Run `checks/stage-3/faults.py` on 041e436 |
| `history.ts` holds `Timeline`, while "history" elsewhere means the lines of the journal; and `accept` must follow every `commit`, which only its caller `writes.ts` sees to | 4 | The builder's read of stage 3, items 4 and 7 | The next developer | Rename the file; let `Fleet` call `accept` itself |

### Speed still to win

Profile of the ten slowest plans on the builder's fleet, 3f9cf90, shares of the plan time:

1. **Best sets, 41%:** `bestSets` in `candidates.ts`, about half of it in the search, `searchIn` in `groups.ts`. No cheap change to the search itself was found.
2. **Prices of the coming days, 23%:** `slotPrices` in `schedule.ts`, mostly `sumExtra`.
3. **What each day saves, 14%:** `bySameDays` with `savedByDay` in `candidates.ts`.

- **The reserve: branch `planner-faster`.** Five small changes in four files, the same 360 of 360 plans on two full fleets. It saves 7% on the builder's fleet (10% on the first ten plans) and 0% on the stage 3 fleet (3%). Too little for a new check, so it is not in the accepted commit, which met the judge's bar without it.
- **Tried without a measurable gain:** a warm-up with plan history and accepted risks, and 32 or 64 MB for short-lived objects.
- **Where more could be:** the same plan takes about 110 ms when repeated and up to about 200 ms the first time, so much of a slow plan is probably Node still compiling.

## How much loss is left to win: stage 4 (designer)

Measured offline with the planner before edccc93, on tuning seeds only. Not held out, and not repeated after the correction of the
offline model at 00:18 (see "Planner evidence: stage 4"), which moved a loss by 0.05%. Seed 1310 was the worst
tuning quarter in every profile: a score of 51.6 in standard, 58.2 in shared, 58.7 in staggered, 55.7 in interrupted.

**Where seed 1310 loses,** in % of the loss. A day on which the deployment is closed keeps the reason of its last open day.

| Cause | standard | shared | staggered | interrupted |
|---|---|---|---|---|
| No slot left that day | 77.7 | 78.3 | 80.0 | 77.9 |
| Waiting for its first window, or a freeze | 10.6 | 13.3 | 12.3 | 12.0 |
| Requirements: no allowed set, even with free slots | 6.8 | 4.2 | 3.7 | 3.7 |
| Upgrade failed | 2.7 | 2.0 | 1.8 | 1.7 |
| No release fixes it | 2.1 | 2.0 | 1.9 | 1.9 |
| Whole team out | – | – | – | 2.6 |
| Service not told yet (late scan) | 0.1 | 0.3 | 0.3 | 0.3 |
| Accepted before, came back | 0.1 | 0.1 | 0.1 | 0.1 |

The plans use 1,300 to 1,305 of the 1,320 slots. So what matters is which exposure gets a slot.

**Wider sets of upgrades.** On day 60 of standard 1310, 52 deployments still had one exploited advisory, and most of them needed
5 to 8 upgrades at once; the planner looks at sets of up to 5. Tried: up to 10 upgrades, 60 sets instead of 20, 20,000 and
4 million steps instead of 5,000 and 1 million.

| Profile | Pairs | Gain in points | Standard error |
|---|---|---|---|
| shared | 25 | +0.40 | 0.15 |
| staggered | 24 | +0.37 | 0.15 |
| standard | 19 | +0.30 | 0.19 |
| interrupted | 29 | 0.00 | 0.12 |
| **all** | **97** | **+0.26** | **0.08** |

- **How the pairs were made:** both planners play the same quarter with the same draws of failed upgrades, late scans and
  acceptances, and the draws differ from pair to pair. Seeds 1301 to 1312, one to three draws for each seed and profile. The
  run was planned with four draws and stopped at 97 of 192 pairs, because the machine was needed.
- **Three seeds carry the gain:** 1306, 1307 and 1310 gain 1.16 ± 0.21, the other nine 0.01 ± 0.05. They were picked out after the
  results were known. The limits had also been chosen on 1310; without that seed the gain is 0.15 ± 0.06.
- **Decision (lead, 23:36): the limits stay.** The gain is small, comes from a quarter of the seeds, and the plan times of wider sets at
  full volume on one CPU are not measured.

**Three counterexamples that did not hold up.** On one day the plan got a set of 7 or 8 upgrades that the planner does not consider.
In the quarter's own draw each looked like a clear gain. Over 16 other draws none is clear:

| Day, deployment | Own draw | 16 draws, change of the loss |
|---|---|---|
| 60, d005 | −1.03 M | −0.31 ± 0.23 M |
| 32, d001 | −1.82 M | −0.57 ± 0.54 M |
| 25, d005 | −3.20 M | −0.61 ± 0.76 M |

Random allowed sets on the same day moved the loss just as far: −0.81, −1.79 and −1.80 M on day 60, +1.82, −3.19 and +1.16 M on
day 25. One changed upgrade shifts which later ones fail. So two planners are compared over several draws, never over one.

**Left to win:**
- A cheaper search for sets of 6 to 10 upgrades, for example one that follows the requirements outward from the package to fix
  instead of trying combinations by size.
- What the planner believes of upgrades without an answer (9a85dd9) is mostly a little too low: in made-up histories where teams
  also deploy on their own it expects 61 to be done where 79 are. It then asks again for a few that are done. When ever newer
  releases follow each other, a scan cannot tell whether the older plan worked too.
- If every team stops at once, the planner cannot tell that from a silent scanner. It then takes their upgrades for done for up to two weeks and
  asks for others first. Accepted by the lead.

## How much loss is left to win: stage 3 (builder)

Mean losses in millions on sample quarters 531 to 536 of three worlds, played offline with the planner of 792968d. Each row below the planner changes one thing and keeps the rest.

| | `standard` | `shared` | `staggered` |
|---|---|---|---|
| Starting policy | 273.1 | 373.8 | 365.0 |
| Planner of 792968d | 80.7 | 82.0 | 75.9 |
| of that plain / shared packages | 57.1 / 23.5 | 63.1 / 18.9 | 56.5 / 19.4 |
| Told which advisories will be exploited | 79.9 | 81.3 | 75.1 |
| No release has requirements | 43.2 | 46.8 | 38.2 |
| Three times the slots | 22.8 | 22.4 | 19.5 |
| Knows the future, and no release has requirements | 35.2 | 38.4 | 31.1 |

Mean loss by the first thing that kept the exposure open:

| | `standard` | `shared` | `staggered` |
|---|---|---|---|
| Passed over, one upgrade was enough | 33.0 | 34.9 | 31.7 |
| Passed over, needed a set of 2 or 3 | 20.5 | 22.1 | 19.9 |
| Passed over, needed a set of 4 or more | 9.3 | 10.1 | 9.1 |
| No open day yet | 7.8 | 5.1 | 5.2 |
| The requirements leave no set | 5.4 | 5.2 | 5.6 |
| No fixed release yet | 4.6 | 4.7 | 4.5 |

- Slots bind: 1293, 1259 and 1294 of 1320 are used, and three times as many would take away about 73% of the loss.
- Requirements cost 35 to 38 million, nearly half of the loss. That is the price of sets in slots, not all of it can be won back.
- Exposures that need a set hold 37% to 39% of the loss, those where one upgrade was enough 41% to 43%.
- Knowing the exploits is worth 1%. Nothing to win there, as in stage 2.
- No run gives a lower bound for stage 3: the planner that knows the future was only played without requirements.

## Speed of plans at full volume on one CPU (builder)

Candidate 041e436, one run per fleet, service in a container with one CPU. The bar: no plan over 500 ms. The goal: p99 under 200 ms on the two ordinary fleets.

| Fleet | `/plans` p99 | Slowest plan | p99 at 4f3bf6a | Slowest at 4f3bf6a |
|---|---|---|---|---|
| Builder's, `stress.ts --scans 300` | 276 ms | 281 ms | 345 ms | 514 ms |
| Judge's stage 2 fleet | 163 ms | 255 ms | 226 ms | 255 ms, 347 ms under mixed load |
| Judge's hard fleet | 214 ms | 260 ms, 393 ms under mixed load | 193 ms | 208 ms |

- **The builder's fleet misses the goal of 200 ms.** Only its first days are slow: at a5bd160 no plan after day 4 took more than 154 ms.
- **Why the first days are slow:** 16,157 exposures are open on day 0, the most of the whole run. At a5bd160 the first five plans took 1,370 ms together: 470 ms went into the search of `groups.ts`, 225 ms into `slotPrices` and 145 ms into garbage collection.
- **Day 0 is slower still because Node has not compiled the planner yet.** `warmup.ts` therefore makes 30 plans for a made-up fleet before the service listens. Replayed on one CPU, day 0 then takes 293 to 297 ms instead of 393 to 432 ms, and day 1 194 to 206 ms instead of 241 to 309 ms (three runs each).
- **What the warm-up costs:** the service answers `/health` after 1.9 s instead of 0.35 s. More rounds or a larger made-up fleet did not help further.
- **Plans of the candidate on these fleets, 180 days each:** identical to 4f3bf6a on all three. Against e5f609c, the code before the search steps were bounded:
  - Stage 2 fleet: the same upgrades every day, in another order on 28 days.
  - Hard fleet: other upgrades on 7 days (15, 102, 103, 105, 141, 144, 147), another order on 3 more.
  - Builder's fleet: other upgrades on days 0 to 32 and on 5 later days, another order on 2 more. Every plan uses as many slots as before, but the shared slots of the first weeks carry fewer upgrades: 1,086 instead of 1,478 on day 0. What that costs in loss was not measured.
- Import takes 3.9 to 5.4 s (limit 10 s), memory stays at 1.27 GiB or less (container 3 GiB).

## Stage 4 at full volume on one CPU (builder)

64bcb2c, `stress.ts --scans 300` (10% late scans, a quarter of the advisories amended, reads with `known`), one run, container with one CPU.

| | Result | Bar |
|---|---|---|
| Reads p99, also with `known` | 120 to 165 ms | 200 ms |
| Slowest answer except the import | 409 ms (the export) | 1 s |
| Plans p99, slowest | 297, 333 ms | no plan over 500 ms, goal p99 200 ms |
| Import | 6.9 s | 10 s |
| Memory peak, cached files included | 1.86 GiB | 2 GiB |

- **The memory peak is the import:** the old and the new state are both there until the document has proved whole. At 09393de the peak was 2.10 GiB, because the 139 MB document was also held as received pieces, as one body and as three texts for the journal. A lower heap limit (1024 MB) did not change the peak.
- **Freezes of 1 to 6 s outside a container are the Mac's, not the service's.** They hit only new connections, which waited that long to connect while the queue of the listening port was far from full and kept connections went on being answered. `stress.ts` reconnects all 50 clients before each plan, about 10,000 connections a run. No container run had one. Measure in a container.
- **Where a slow plan spends its time:** see "Speed still to win" under "Open gaps".

## The bound on the search for sets (designer)

Every search of a plan counts down steps: each state it looks at costs as many as the running packages have releases
together. `PLAN_STEPS` and `FEWEST_STEPS` in `sets.ts` bound the questions of a plan, `STEPS` in `groups.ts` the
candidates. Past the bound for the fewest upgrades, the answer is any set that may join; past the bound for any set, "none found".
Measured with the planner of 7dd967c on a busy laptop, for the planner alone:

| Input | Fewest upgrades | Any set | Slowest plan |
|---|---|---|---|
| `tight_sets` of 77fbc6c: 5 or 300 equal deployments, 30 packages that require each other, 12 or 1,000 slots | reached by some | not reached, at most 89% used | 0.4 s |
| All of its shapes with 300 equal deployments | reached by most | reached by the baseline on one shape with 12 slots | 0.5 s |
| Six shapes with 300 deployments that run different releases, 12, 30 and 1,000 slots: 18 plans for each planner | reached by some | reached in 3 plans of the policy, 5 of the baseline | 1.0 s (0.8 s at 55531fa, less busy) |
| Judge's stage 2 fleet, 180 plans | not reached | not reached | 0.2 s |
| Judge's hard fleet, 180 plans | not reached, at most 5% used | not reached | 0.2 s |

- **Where "any set" is reached, a plan may leave a slot unused although a set exists.** Of the inputs above, only made-up ones did that.
- **55531fa reached the bound for the fewest upgrades on an ordinary fleet:** in 31 of the 180 plans of the judge's stage 2 fleet.
  The filling then took older releases (found by the optimizer). I had compared plans only on the hard fleet and three tuning
  quarters. Since 7dd967c an upgrade that may join alone needs no search.
- With few slots, `anySet` is exact: compared with every combination on 10,000 small fleets.
- The builder's fleet, which `stress.ts --scans 300` makes, reaches neither bound in 180 plans: at most 2% of the steps for the fewest upgrades.

## Challenge to the stage 3 planner (designer)

Two to three deployments, a plain library with its clients, 28 days, nothing hidden: no exploit, release or
advisory still to come. There the best legal sequence of plans can be computed exactly. Then full quarters, offline,
tuning seeds 1201 to 1206 in each profile (not held out).

| | Loss above the best, 3,000 tiny fleets, 3 / 4 slots a day | `standard` | `shared` | `staggered` |
|---|---|---|---|---|
| 6912acc | 3.7% / 2.9% | 68.62 | 77.05 | 79.37 |
| Rule 1: a set pays for the open exposures that nothing can close after it | 1.7% / 0.9% | 68.63 | 77.18 | 79.25 |
| Rules 1 and 2: and counts only what it adds to what its other packages could do alone | 1.4% / 0.6% | 68.67 | 77.10 | 79.22 |
| 8baf9b6: a requirement with an upper end costs the next fix | 2.8% / 2.0% | 69.32 | 77.23 | 79.95 |

- **Rules 1 and 2 are not kept.** They repair real mistakes in the tiny fleets and gain nothing in a quarter, and their
  slowest plans took over a second. Likely reason, not tested: new releases open closed doors again, and slots are the tighter limit.
- **8baf9b6** is better than 6912acc on 12 of the 18 quarters, equal on 2, worse on 4.
- Also tried: better releases in the same slots once a deployment's sets are chosen. No change on the one quarter played.

## How much loss is left to win: stage 2 (builder)

Losses in millions on sample quarters 521 to 526, played offline with the planner of 5ed2a2f. On seed 521 the offline player and the simulator against the live service give the same loss (20,203,030). The planner that knows the future is a heuristic, so the true gap may be larger.

| Seed | Starting policy | Planner of 5ed2a2f | of that plain / shared | Planner that knows the future | of that plain / shared |
|---|---|---|---|---|---|
| 521 | 52.8 | 20.2 | 13.7 / 6.5 | 16.2 | 11.4 / 4.9 |
| 522 | 51.5 | 19.3 | 12.8 / 6.5 | 16.8 | 11.8 / 5.0 |
| 523 | 60.8 | 21.3 | 13.8 / 7.4 | 15.5 | 9.9 / 5.7 |
| 524 | 39.0 | 15.9 | 9.9 / 6.0 | 13.5 | 8.1 / 5.4 |
| 525 | 47.0 | 16.3 | 9.7 / 6.5 | 13.2 | 8.3 / 4.9 |
| 526 | 66.7 | 25.1 | 17.6 / 7.5 | 21.8 | 16.0 / 5.8 |
| Mean | 53.0 | 19.7 | 12.9 / 6.7 | 16.2 | 10.9 / 5.3 |

Mean loss by the first thing that kept the exposure open (planner of 5ed2a2f, then the one that knows the future):

| | Plain | Shared |
|---|---|---|
| An upgrade was possible but got no slot | 9.55, 8.01 | 2.23, 1.30 |
| Exploited since the last chance to upgrade | 0.34, 0.10 | 0.13, 0.01 |
| No window yet | 2.03, 1.83 | 2.57, 2.20 |
| Fix not released yet | 0.94, 0.92 | 1.67, 1.64 |
| Frozen | 0.04, 0.03 | 0.05, 0.05 |
| Fix yanked | 0.03, 0.03 | 0.09, 0.08 |

- Slots are divided alike: 908 plain and 394 shared a quarter, against 924 and 396.
- With the slots it gets now, plain cannot lose less than 9.8 under any plan (a lower bound, mean of the six quarters).
- Told which advisories will be exploited, the same planner loses 0.8% less. Nothing to win there.
- 42% of the gap is on exposures open for 14 days or more, which are 23% of the loss. Packages run by fewer than 30 deployments lose a third (plain) and two fifths (shared) more than they need to; packages run by 80 or more about a tenth.

## How much loss is left to win (builder, stage 1)

Losses in millions, played offline on sample quarters with the planner of 16baf24. The offline player and the real simulator against the live service give the same loss on seed 501.

| Seed | Starting policy | Planner of 16baf24 | Planner that knows the future | Lower bound for any plan |
|---|---|---|---|---|
| 501 | 60.6 | 30.4 | 18.1 | 17.8 |
| 502 | 56.3 | 24.6 | 15.2 | 14.7 |
| 503 | 56.5 | 21.3 | 16.3 | 14.4 |
| 504 | 69.2 | 31.5 | 20.0 | 19.3 |
| 505 | 92.0 | 44.4 | 29.2 | 26.5 |
| 506 | 76.9 | 34.1 | 20.1 | 19.5 |

- About 85% of the gap to the future-knowing planner lies in which deployment and package gets a slot. Which version to take is worth about 1%: the newest is right.
- Most of that gap needs advisories nobody can foresee: 42% of the planner's upgrades are hit by a new advisory within 7 days, 28% of the future-knowing planner's.
- Ranking packages that attract advisories lower (benefit divided by `1 + 3 x 7 x rate x share covering the newest release`) loses 4.1% less than the planner of 16baf24 on fresh seeds 511 to 516.
- Tried and dropped: planning each deployment and package 21 days ahead against the advisories its package should expect, as averages or as 8 sampled futures. On the same fresh seeds it loses 2% to 3% more than the discount.

## Stage 1 verdict

ACCEPT 632686f by judge at 20:30, tree a19e0bc00e74849200007bb85ae427d80faa3588, recorded in `FREEZE`. 19:49 to 20:30, no RETURN. Score on unseen seeds 7001 to 7008: mean 57.3, worst 52.5 (safe version 53.7). One planner (763a12b) was withdrawn before its verdict, because constants matched the sample world.

## Stage 2 verdict

ACCEPT 9c4291c by judge at 21:11, `stage-2/` tree 28f7812ee887bd840e72736374fa0ea276f22118. No RETURN.

- Score on unseen seeds 7101 to 7108: mean 62.2, worst 53.7 (7104), mean loss 19.3 M against 52.0 M for the starting policy. Safe version 0bad61f on the same seeds: 62.4. These seeds are now used up.
- One CPU, full volume: p99 28 ms over 16,801 requests, `/plans` p99 101 ms and slowest 108 ms, a 185 MB document imported in 5.5 s, 1.42 of 3 GiB of memory afterwards.
- 45 probes in a container with hard kills, 7 browser probes, 59 of 59 planted faults caught.

## Stage 3 verdict

ACCEPT 041e436 by judge at 22:59, `stage-3/` tree 0a2c35ac7a371324d771f7fc6df0f99a5c51a92d. No formal RETURN. Judge found one defect before the candidate was named: `POST /plans` took 3.6 to over 10 s on 5 deployments with 30 tightly linked packages. Fixed in 55531fa.

| Profile, unseen seeds 7201 to 7208, live | Starting policy, mean loss | 041e436, mean loss | Score, mean | Worst |
|---|---|---|---|---|
| standard | 227.1 M | 67.4 M | 70.9 | 61.7 (7201) |
| shared | 317.9 M | 68.6 M | 79.3 | 67.1 (7202) |
| staggered | 314.1 M | 62.5 M | 80.7 | 69.8 (7205) |

- All 24 quarters beat the starting policy. These seeds are now used up. The safe version 6912acc was not played on them; on 9401 to 9408 it is 0.3 to 0.5 below 041e436 (optimizer, offline).
- Nine held-out quarters (9401 to 9403 in each profile) played live give optimizer's offline losses to the last digit.
- One CPU, 180 days: hard fleet `/plans` p99 196 ms, slowest 209 ms, 254 ms under mixed load; stage 2 fleet p99 180 ms, slowest 204 ms. That is the second run of the stage 2 fleet: the first, beside planted faults and probe runs, gave 221 and 243 ms, and 324 ms under mixed load.
- 70 probes in a container, 9 of them with hard kills, 8 browser probes, check tool for stages 1 to 3, gate, build without cache and network, designer's 12 steps at two widths.
- The gate's first run failed only at the dashboard, because judge had no service running for it. The second passed.
- 21 planted faults in the planner, all caught. Four were missed at first and led to the probes `spent_search` and `spent_search_twins`. The other 82 faults of the list were planted on earlier commits of this stage, not again on 041e436.
- Known and accepted by lead: on made-up fleets whose 300 deployments all run different releases, the bound on the search can be reached, and a slot may then stay unused (slowest plan 0.8 s).

## Stage 4 verdict

ACCEPT dfd412c by judge at 00:46, `stage-4/` tree 9c8aca8cd14be4152d809a1eef271096c86afa22 (the same as 9a85dd9). No formal RETURN. Found before the candidate was named: cbec003 ran out of memory on a plan for day 1,000,000,000 (designer and builder found the same), and edccc93 learnt wrongly from failed upgrades and silent scanners (designer). Both are fixed in 9a85dd9.

| Profile, unseen seeds 7301 to 7308, live | Starting policy, mean loss | dfd412c, mean loss | Score, mean | Worst |
|---|---|---|---|---|
| standard | 228.2 M | 75.2 M | 66.9 | 61.0 (7302) |
| shared | 330.3 M | 83.6 M | 75.1 | 69.5 (7307) |
| staggered | 317.6 M | 75.0 M | 76.6 | 73.3 (7305) |
| interrupted | 355.0 M | 102.4 M | 71.4 | 64.7 (7307) |

- All 32 quarters beat the starting policy. These seeds are now used up. The version before the last planner fix, 3f9cf90, was not played on them. On optimizer's 192 pairs, replayed after the verdict, dfd412c scores 0.06 points lower than 3f9cf90 on average, and 0.31 lower in `standard`; the lead accepted that for a planner that learns correctly.
- Quarter 9501, played live in four profiles: seven of eight losses equal optimizer's to the last digit. `shared` is 71,605,878 live in three plays, 71,887,502 in the offline model, which numbered the teams in another order; a rounding then settled a tie differently.
- One CPU, 180 days: ordinary fleet `/plans` p99 182 ms, slowest 195 ms; hard fleet 190 and 193 ms. With 50 clients the slowest answer took 476 ms. Import 4.2 s, memory peak 1.40 GiB with it.
- 99 probes in a container, hard kills included, 9 browser probes, gate, check tool for stages 1 to 4, build without cache and network, 180 unit tests, designer's 13 steps at two widths, rules 3 and 4 judged exactly on 14 full-volume plans.
- `checks/stage-4/calibration.ts` compares what the planner believes of its earlier upgrades with the truth of simulated quarters: 20 of 20 rows within 15 points.
- The gate's first run failed at the reads after the hard kill, because judge's request file sent six new scans as if they were retries. Fixed in dba7432; the second run passed.
- Planted faults: all 140 of the list caught on this tree, and 7 of 7 in what the planner learns. Three were missed at first and led to a case in `same_day` and two changes in `calibration.ts`.

## Clean-up at the start of stage 2 (builder)

Same behaviour as the frozen stage 1: after sample quarter 501 both export the same bytes.

- The severity bands and the factors 10 and 5 and the weight formula are only in `src/risk.ts`, used by `state.ts` and the planner. In stage 2 the planted faults "severity 90 gets 30 days" and "summary overdue off by one" need new lines to match: `src/risk.ts`, and `const isOverdue` in `state.ts`.
- A write that passed its checks is a `PreparedWrite`; what a reset or an import replaces is `Contents`.
- The id in a path is looked up in one place, `find` in `WRITES` (`service.ts`).

## Planner evidence: stage 1 (optimizer)

Score is 100 x (1 - loss / starting policy's loss), per quarter, then averaged. Every quarter uses
the sizes of the simulator's default. Offline numbers come from our own model of section 11,
which gave exactly the live service's loss on seeds 1001 and 1002 (31,984,011 and 28,739,970).
Tuning seeds 1001-1012, selection seeds 2001-2012; no confirmation seed is used for choosing.

Slots bind: with unlimited slots the simple policy reaches 90 on the tuning seeds. A planner that
knows the whole future is bounded at 61 to 77 on seeds 1001, 1002, 1004, 1007, and a replay of
its plans reaches 55 to 74, against 45 to 67 for ours.

| Step (one assumption each) | Tuning mean | Worst seed | Kept |
|---|---|---|---|
| Starting policy | 0 | 0 | baseline |
| One upgrade judged by all it closes, 7 days ahead, newest version on a tie (a13ec5f) | 52.8 | 37.4 | safe version |
| Expected cost of advisories to come added to the ranking | 44.7 | 25.7 | no: urgent work waits |
| Place upgrades on coming window days at slot prices, rank by cost of waiting | 53.6 | 37.0 | yes |
| A later upgrade also clears what arrives meanwhile | 55.8 | 41.7 | yes |
| Advisory pace from how many deployments run the package | 55.9 | 41.6 | yes, steadier early |
| Wait for a fix that is named but not released | 57.1 | 44.1 | yes, better on every seed |
| Several later upgrades per package; longer horizon; preventive upgrades without exposure | 55.1 to 57.4 | | no gain worth the code |
| Rank busy packages lower by a direct discount, as in the builder's note, on top of the above | 44.9 to 55.2 | 40.8 | no: counted twice |
| Stop counting at day 90 | 57.6 | 45.4 | no: the requirements do not give a quarter's length |

763a12b had delays measured on the tuning seeds as constants; judge and lead turned it down. The
planner now estimates exploit delay, fix timing, advisory pace and severity from the service's own
record (`planner/record.ts`), starting from round values. Nothing was lost by it, and it holds
where the delays differ. Mean score, worst seed in brackets, 12 quarters each:

| Planner | Tuning quarters | Exploits 2.5 times later | Named fixes 8 days later |
|---|---|---|---|
| a13ec5f, safe version | 52.8 (37.4) | 54.2 (45.9) | 39.7 (20.2) |
| 763a12b, measured constants | 57.2 (44.7) | 58.2 (48.5) | 41.8 (25.3) |
| Estimates from the record | 57.2 (44.8) | 58.4 (49.1) | 43.9 (28.0) |

Designer's counterexamples, played offline:
- 1, the next window is already taken: loss 660, the optimum. Covered by placing upgrades on coming days.
- 2, fix-by passes before the next window: loss 7490, the optimum (starting policy 13060).
- 3, a harmless upgrade to escape a harmful one under rule 4: not covered, 33600 against 1260. Dropped:
  only 14 of 31,268 planned upgrades on the tuning seeds did not lower the day's weight, and the cure
  would change software on deployments for no benefit of their own.

Plan time at section 2 maxima (9,000 installed packages): 21 ms median, 38 ms worst on a busy laptop.
- 20:21 lead: planner estimates of exploit delay, fix delay and late fixes are weak starting values that the service's own record replaces, not constants measured on sample quarters. Reason: a planner fitted to how the sample world is generated is wrong when the real numbers differ. Applies to the planner commit after 763a12b (R27).
- 20:24 judge: diff review of every planner commit checks, by the lead's decision, that no constant is there that only the simulator explains. Exploit delay and fix timing start from round values with a stated reason and give way to what the service has seen; exploits that have not happened yet count as open cases. 763a12b does not meet this and is not the candidate.
- 20:31 judge: ACCEPT 632686f, `stage-1/` tree a19e0bc00e74849200007bb85ae427d80faa3588. Score 57.3 on seeds 7001-7008, worst 52.5; safe version 53.7. Later stages: score on seeds other than 7001-7008 too.

### Confirmation of 632686f

Held-out seeds 9101-9116, never used for a choice. Played by `factory/checks/estimate.py` against
containers limited to one CPU. Losses in millions; safe version is the a13ec5f policy.

| Seed | Starting policy | Safe version | 632686f | Safe score | 632686f score |
|---|---|---|---|---|---|
| 9101 | 68.7 | 30.2 | 26.3 | 56.1 | 61.7 |
| 9102 | 74.6 | 34.9 | 32.7 | 53.2 | 56.2 |
| 9103 | 79.5 | 37.8 | 35.8 | 52.4 | 55.0 |
| 9104 | 85.0 | 49.2 | 44.0 | 42.0 | 48.2 |
| 9105 | 79.3 | 37.1 | 34.3 | 53.2 | 56.8 |
| 9106 | 57.7 | 30.6 | 27.8 | 46.9 | 51.9 |
| 9107 | 63.6 | 28.6 | 26.9 | 55.0 | 57.7 |
| 9108 | 88.2 | 39.3 | 36.5 | 55.5 | 58.6 |
| 9109 | 50.7 | 28.5 | 26.4 | 43.7 | 47.9 |
| 9110 | 63.5 | 27.6 | 24.4 | 56.6 | 61.6 |
| 9111 | 58.5 | 24.8 | 22.9 | 57.6 | 60.9 |
| 9112 | 88.1 | 41.4 | 39.1 | 53.0 | 55.6 |
| 9113 | 41.9 | 22.0 | 19.5 | 47.4 | 53.5 |
| 9114 | 68.6 | 38.1 | 35.4 | 44.4 | 48.5 |
| 9115 | 50.9 | 23.6 | 22.3 | 53.6 | 56.1 |
| 9116 | 69.2 | 35.3 | 31.4 | 49.0 | 54.6 |
| Mean | 68.0 | 33.1 | 30.3 | 51.2 | 55.3 |

- Better than the starting policy and than the safe version on all 16. Smallest gain over the safe version
  2.5 points (9115); leaving out any one seed keeps the mean gain between 3.9 and 4.2.
- Answer times over 80,026 calls: p99 13 ms, slowest 70 ms. No rule broken, no record differed.
- Tuning mean was 57.2 and selection mean 57.0 (763a12b), so expect about 55 on new quarters.
- Worst case, 9109: 26.4 left, of which 16.5 is neither exploited nor overdue, 5.9 exploited, 1.9 overdue,
  2.0 not fixable by any release. Typical case, 9112: 39.1 left, split 23.0, 5.6, 8.0, 2.6. Both are
  mostly the queue for slots.

## Planner evidence: stage 2 (optimizer)

Score as in stage 1. Tuning seeds 1101-1112, selection seeds 2101-2112, offline on our own model.
The model gives exactly the live service's loss on seeds 1101 (starting policy 67,383,302; 0bad61f
26,976,222) and 1104 (691488b 18,772,792). Its first version ordered crane versions wrongly; the live check
found that, and every number from it was thrown away and measured again.

What is new against stage 1: upgrades that share a slot are one candidate. It may be placed on several
coming days, and each later visit saves what arrived, or was fixed, since the one before.
Deployments open on the same days are added up, so cost stays bounded.

| Policy (one assumption each, against the last row but one) | Tuning mean | Worst seed | Kept |
|---|---|---|---|
| Starting policy | 0 | 0 | baseline |
| Rank by what today's upgrade saves, no placing on later days | 57.4 | 45.4 | no |
| One visit per shared group | 42.0 | 2.3 | no: the group looks done after its first few deployments |
| At most 2, at most 4 visits | 55.1, 60.2 | 30.7, 44.6 | no limit is better |
| Rank groups of one or two deployments lower, x0.7 | 61.5 | 48.9 | no: they are worth their slot |
| A plan's worth fades 3% a day, as in stage 1 (selection 61.1) | 61.5 | 48.0 | no |
| **It fades 5% a day (selection 61.5)** | **61.6** | **48.8** | **yes** |
| Also move deployments along that have no exposure to close (selection 61.9) | 62.1 | 48.9 | no, see below |

- **Free upgrades** that close nothing would bring 0.5 points on both sets. The lead's bar was 1 point: a
  reader of the plan should see a reason for each upgrade.
- **The 5%** is a round guess, not a measured rate. Between 3% and 10% the mean moves by less than half a point
  on either set (measured with free upgrades).
- No gain worth the code (0.1 or less): a second release per package, moving or dropping days already
  placed, more price rounds, more visits for plain packages.
- **What limits the score is slots.** On seeds 1101-1106, knowing every exploit day ahead adds 1.2 points;
  25% more slots add 12. Of the 41.1% of the starting loss that is left there:

| Where the loss is left | Plain | Shared |
|---|---|---|
| Had an open day since it opened, got no slot | 21.5 | 5.4 |
| No open day yet | 3.8 | 4.7 |
| No release fixes it | 1.9 | 3.7 |

  Freezes account for under 0.1 of it.

### Held-out run of 9c4291c

Seeds 9301-9316, never used for a choice. Played by `factory/checks/estimate.py` against containers
limited to one CPU. Losses in millions; the safe version is 0bad61f.

| Seed | Starting policy | Safe version | 9c4291c | Safe score | 9c4291c score |
|---|---|---|---|---|---|
| 9301 | 47.1 | 20.3 | 21.0 | 56.8 | 55.4 |
| 9302 | 49.0 | 19.0 | 19.0 | 61.2 | 61.1 |
| 9303 | 71.0 | 22.0 | 22.0 | 69.0 | 69.0 |
| 9304 | 47.1 | 18.7 | 18.7 | 60.2 | 60.2 |
| 9305 | 68.4 | 21.3 | 21.5 | 68.8 | 68.5 |
| 9306 | 43.7 | 13.9 | 14.4 | 68.1 | 67.0 |
| 9307 | 44.1 | 18.9 | 19.1 | 57.2 | 56.5 |
| 9308 | 30.3 | 15.1 | 15.6 | 50.1 | 48.6 |
| 9309 | 42.4 | 19.5 | 19.1 | 54.1 | 54.9 |
| 9310 | 54.2 | 18.0 | 18.9 | 66.8 | 65.1 |
| 9311 | 62.7 | 21.1 | 21.4 | 66.3 | 65.8 |
| 9312 | 44.1 | 17.5 | 17.7 | 60.4 | 59.8 |
| 9313 | 45.9 | 17.4 | 17.6 | 62.1 | 61.6 |
| 9314 | 58.3 | 18.9 | 19.1 | 67.5 | 67.2 |
| 9315 | 62.7 | 29.7 | 29.5 | 52.6 | 53.0 |
| 9316 | 37.7 | 18.5 | 18.7 | 50.8 | 50.4 |
| Mean | 50.5 | 19.4 | 19.6 | 60.8 | 60.3 |

- **Better than the starting policy on all 16. Not better than the safe version:** 0.5 points lower on
  average, lower on 13 of 16, at worst 1.7 (9310). Leaving out any one seed keeps the mean difference
  between -0.6 and -0.4.
- **Why**, from replaying the same quarters offline (equal to the live loss on all 16, for both versions):

| Mean score, seeds 9301-9316 | Worth fades 3% a day | 5% a day |
|---|---|---|
| With free upgrades | 60.8 (0bad61f) | 60.8 (5ed2a2f) |
| Every upgrade closes an exposure | 60.3 | 60.3 (9c4291c) |

  The lead's rule on free upgrades costs what was measured before it was decided, about 0.5. The gain of the 5% fade
  on the tuning and selection seeds (0.2 to 0.4) did not hold: here it is 0.0 and -0.1.
- Answer times of 9c4291c over 93,855 calls: p99 16 ms, slowest 93 ms, with the judge's probes running alongside.
  No rule broken. Full volume on one CPU, measured by the builder: `/plans` p99 96 ms.
- Worst case, 9308: 15.6 left, of which 8.5 is neither exploited nor overdue, 3.0 exploited, 1.1 overdue, 3.0
  not fixable by any release. Typical case, 9312: 17.7 left, split 12.0, 1.3, 1.5, 3.0.
- These seeds are now used up: the next confirmation needs fresh ones.

## Planner evidence: stage 4 (optimizer)

Score as before: the share of the starting policy's loss avoided, 0 to 100, per profile. Tuning seeds 1301-1312, selection
seeds 2301-2312, offline on our own model. The planner is told only what the service
has been told. The model gives exactly the loss of the live service of dfd412c in seven quarters played to check it: 1301 in standard and
interrupted, 9501 in all four profiles, 9504 in interrupted. Two faults of the model had to be corrected for that, after the commit was named:

- **00:18:** a scan dated the day of a plan did not count as an answer to that plan. The service counts it.
- **00:34:** teams were numbered by name, the service numbers them by first appearance. The numbers mean nothing, but another order of
  adding up settles a tie by rounding, and from there the plans differ.

Together they moved no held-out quarter by more than 0.4 points and no mean by more than 0.1. The held-out table, the 192 pairs and the lines for the
stage 3 planner, 3f9cf90 and 9a85dd9 were played again with the corrected model. The other lines and tables are from before.

| Policy | standard: mean, worst | shared | staggered | interrupted | Kept |
|---|---|---|---|---|---|
| Starting policy of stage 4 | 0 | 0 | 0 | 0 | baseline |
| Planner of stage 3 (tuning) | 63.6, 51.6 | 70.8, 58.2 | 70.9, 58.7 | 67.2, 55.7 | no |
| And the chance that an upgrade without a scan was done (tuning) | 66.4 | 73.2 | 73.3 | 68.7 | yes |
| And teams that have stopped, accepted exposures cost nothing, 3f9cf90 (tuning) | 66.2, 55.4 | 73.2, 61.5 | 73.4, 62.0 | 69.4, 58.6 | yes |
| **And the record read correctly, 9a85dd9 (tuning)** | **65.8, 54.2** | **73.2, 61.8** | **73.3, 61.8** | **69.5, 59.0** | **candidate** |
| Planner of stage 3 (selection) | 64.2, 49.0 | 73.4, 62.7 | 73.6, 63.8 | 69.1, 58.5 | |
| 3f9cf90 (selection) | 67.4, 54.8 | 75.4, 64.9 | 76.1, 67.2 | 71.5, 61.6 | |
| 9a85dd9 (selection) | 67.3, 54.0 | 75.6, 65.9 | 75.8, 66.5 | 71.7, 61.4 | |

Against the stage 3 planner, 9a85dd9 gains 2.7 ± 0.2 in standard, 2.3 ± 0.2 in shared, 2.3 ± 0.1 in staggered and 2.4 ± 0.2
in interrupted (mean and standard error of 24 pairs each), and is better in all 96.

A small change moves single quarters by one or two points either way, so the mean of 12 quarters is only good to about 0.25.

**What the correction cost.** 3f9cf90 counted one scan as evidence for every plan that had asked for the upgrade, and took a day on
which the scanner reported nothing for a day on which every team had stopped. 9a85dd9 corrects both. It also looks back 60 days
instead of 90, for speed, which costs nothing (+0.01 ± 0.01). Same quarters for both, 48 pairs per profile: tuning, selection and 24 more:

| Profile | 3f9cf90 | 9a85dd9 | Difference, standard error |
|---|---|---|---|
| standard | 67.07 | 66.76 | −0.31 ± 0.10 |
| shared | 74.28 | 74.28 | +0.01 ± 0.06 |
| staggered | 74.81 | 74.68 | −0.13 ± 0.08 |
| interrupted | 70.42 | 70.62 | +0.20 ± 0.08 |
| all | | | −0.06 ± 0.04 |

This is the replay with the corrected model. It says the same as the first run, on which the decision rests (−0.30, −0.01, −0.09, +0.19; all −0.05 ± 0.04).
The loss in standard is real and not explained. The lead took the correction all the same (00:13): over all profiles the cost cannot be measured, and the
old version believed 96% carried out where 15% was true, so it only does well while failures are as rare as in these quarters.

**What is new** (`carried-out.ts`, `stops.ts`):

- **Upgrades without an answer.** A team may fail to carry an upgrade out, and then no scan comes. A scan may also come days
  late. The planner works out the chance that the upgrade was done from the service's own record: the share carried out so
  far, and how long scans took. It then counts what another upgrade saves from the old release and from the new one, each by
  its chance. The planner of stage 3 asked for every unreported upgrade again at full value. This is most of the gain.
- **Teams that have stopped.** For each day and team, the chance that the team carried nothing out, given that day and those around
  it. How often teams stop and for how long is learned from the same record. An upgrade for a team that has likely stopped
  saves little today and waits for a likelier day. Worth 0.7 points (tuning) and 1.1 (selection) in `interrupted`, nothing elsewhere.
- **Accepted exposures cost nothing until the day after the acceptance ends**, as R56 says. No measurable gain: without it,
  67.3, 75.4, 75.8 and 71.5 on the selection seeds.

**The starting guesses** are nine of ten upgrades carried out, nine of ten changes reported the next day, and one stop in a hundred days
lasting three. The first two count as ten upgrades seen and the last as one stop, so the record soon replaces them.

**How much better knowledge would help** (tuning, not a possible policy): knowing which upgrades were done gives 66.1, 73.2, 73.5
and 69.5, the same as the estimate. Also knowing each morning which teams have stopped gives 70.7 in `interrupted`, 1.3 more.

**No gain**, each tried alone:

| Change | standard | shared | staggered | interrupted | Against |
|---|---|---|---|---|---|
| A simple rule for stops in place of the learned one (selection) | 67.2 | 75.2 | 76.0 | 71.3 | 67.2, 75.5, 75.9, 71.5 |
| A later visit counts only the share that is carried out (tuning) | 66.0 | 73.2 | 73.4 | 69.4 | 66.1, 73.2, 73.3, 69.5 |
| Upgrades for advisories that may soon be exploited, 2 days ahead of the flag (tuning) | 65.9 | 73.0 | 73.2 | 69.5 | 66.2, 73.2, 73.4, 69.4 |
| The same, 5 days ahead (tuning) | 66.0 | 72.9 | 73.4 | 69.2 | 66.2, 73.2, 73.4, 69.4 |

Differences below 0.3 in this table are within what chance gives on 12 quarters.

**What is left to win:**

- **Wider sets.** Sets of up to 10 upgrades gave +0.26 ± 0.08 over 97 pairs, nearly all from 3 of 12 seeds. Not taken, for the time they
  need on one CPU.
- **Which teams have stopped today**, at most 1.3 points in `interrupted`. The service learns it a day late at best.
- **Why standard lost 0.3** with the correction, see above.

### Held-out quarters: dfd412c, seeds 9501-9508

The planner of dfd412c is that of 9a85dd9. The seeds were chosen before any result and played offline after the commit was named. They were played three
times with the same planner, because the model was corrected twice; this is the last time. Losses in millions. The means of the first run were
69.6, 76.1, 77.6 and 72.6. These seeds are now used up.

| Profile | Seed | Starting policy | stage 3 planner | 9a85dd9 | Score stage 3 planner | Score 9a85dd9 |
|---|---|---|---|---|---|---|
| standard | 9501 | 186.2 | 62.9 | 58.3 | 66.2 | 68.7 |
| standard | 9502 | 247.3 | 61.0 | 56.4 | 75.3 | 77.2 |
| standard | 9503 | 243.8 | 93.3 | 85.7 | 61.7 | 64.8 |
| standard | 9504 | 340.8 | 92.6 | 86.1 | 72.8 | 74.7 |
| standard | 9505 | 289.8 | 122.7 | 113.9 | 57.7 | 60.7 |
| standard | 9506 | 132.6 | 49.7 | 45.9 | 62.5 | 65.4 |
| standard | 9507 | 306.0 | 113.2 | 102.3 | 63.0 | 66.6 |
| standard | 9508 | 567.0 | 133.1 | 121.5 | 76.5 | 78.6 |
| **standard** | **mean, worst** | 289.2 | 91.1 | 83.8 | 67.0, 57.7 | **69.6, 60.7** |
| shared | 9501 | 294.5 | 74.5 | 71.6 | 74.7 | 75.7 |
| shared | 9502 | 313.1 | 57.7 | 51.7 | 81.6 | 83.5 |
| shared | 9503 | 375.6 | 104.4 | 100.0 | 72.2 | 73.4 |
| shared | 9504 | 459.0 | 83.5 | 75.8 | 81.8 | 83.5 |
| shared | 9505 | 374.3 | 132.5 | 123.5 | 64.6 | 67.0 |
| shared | 9506 | 157.9 | 47.1 | 42.5 | 70.1 | 73.1 |
| shared | 9507 | 380.5 | 106.2 | 98.8 | 72.1 | 74.0 |
| shared | 9508 | 678.8 | 150.3 | 147.8 | 77.9 | 78.2 |
| **shared** | **mean, worst** | 379.2 | 94.5 | 88.9 | 74.4, 64.6 | **76.1, 67.0** |
| staggered | 9501 | 279.9 | 68.7 | 61.6 | 75.4 | 78.0 |
| staggered | 9502 | 294.6 | 60.9 | 52.1 | 79.3 | 82.3 |
| staggered | 9503 | 355.7 | 89.5 | 80.7 | 74.8 | 77.3 |
| staggered | 9504 | 461.5 | 89.7 | 85.8 | 80.6 | 81.4 |
| staggered | 9505 | 365.3 | 121.1 | 112.3 | 66.9 | 69.3 |
| staggered | 9506 | 167.4 | 47.1 | 41.2 | 71.9 | 75.4 |
| staggered | 9507 | 369.0 | 99.8 | 94.6 | 72.9 | 74.4 |
| staggered | 9508 | 655.2 | 127.9 | 114.9 | 80.5 | 82.5 |
| **staggered** | **mean, worst** | 368.6 | 88.1 | 80.4 | 75.3, 66.9 | **77.6, 69.3** |
| interrupted | 9501 | 311.1 | 88.1 | 81.4 | 71.7 | 73.8 |
| interrupted | 9502 | 339.2 | 73.7 | 66.5 | 78.3 | 80.4 |
| interrupted | 9503 | 390.8 | 124.8 | 117.7 | 68.1 | 69.9 |
| interrupted | 9504 | 496.3 | 107.8 | 98.6 | 78.3 | 80.1 |
| interrupted | 9505 | 388.9 | 148.9 | 144.7 | 61.7 | 62.8 |
| interrupted | 9506 | 167.5 | 57.0 | 52.2 | 66.0 | 68.9 |
| interrupted | 9507 | 403.2 | 132.9 | 126.1 | 67.0 | 68.7 |
| interrupted | 9508 | 712.6 | 181.4 | 173.1 | 74.5 | 75.7 |
| **interrupted** | **mean, worst** | 401.2 | 114.3 | 107.5 | 70.7, 61.7 | **72.5, 62.8** |

Points gained over the stage 3 planner, better in all 32 quarters:

- standard: gain over stage 3 planner +2.61, leave one out +2.47 to +2.72, worst +1.86, better in 8 of 8; score leave one out 68.3 to 70.9
- shared: gain over stage 3 planner +1.68, leave one out +1.50 to +1.87, worst +0.37, better in 8 of 8; score leave one out 75.0 to 77.3
- staggered: gain over stage 3 planner +2.27, leave one out +2.09 to +2.47, worst +0.84, better in 8 of 8; score leave one out 76.9 to 78.8
- interrupted: gain over stage 3 planner +1.84, leave one out +1.70 to +1.96, worst +1.06, better in 8 of 8; score leave one out 71.4 to 73.9

## Planner evidence: stage 3 (optimizer)

Score as before, per profile. Tuning seeds 1201-1212, selection seeds 2201-2212, offline on our own model.
With the planners of b7a818d the model gives exactly the live service's loss on shared 1201 (starting
policy 414,161,200; ours 281,663,007) and staggered 1202 (307,647,152; 303,609,708). The first live check
found that the model listed the exposures in another order; that is fixed.

The candidate is 041e436. Its planner is that of 7dd967c: capped requirements (8baf9b6), then the bound on the search.

What is new against stage 2: a candidate is a set of upgrades that must move together, with every
deployment that can take it in the same slots. Sets are ranked by what they lose per slot by waiting.

| Policy | standard: mean, worst | shared | staggered | Kept |
|---|---|---|---|---|
| Starting policy | 0 | 0 | 0 | baseline |
| Stage 2 ranking of single upgrades, sets only to fill up (tuning, 8 seeds) | 16.6, 1.6 | 15.6, 3.3 | 12.8, 1.3 | no |
| Sets of upgrades, 6912acc (tuning) | 70.8, 60.9 | 79.7, 71.2 | 81.1, 74.8 | safe version |
| And a price on capped requirements, 8baf9b6, search without a bound (tuning) | 71.5, 62.3 | 79.9, 71.3 | 81.6, 75.4 | yes |
| **And the bound, 7dd967c (tuning)** | **71.5, 62.3** | **80.0, 71.4** | **81.6, 75.4** | **candidate** |
| 6912acc (selection) | 67.5, 53.9 | 78.2, 67.8 | 79.8, 69.3 | |
| 8baf9b6 (selection) | 68.3, 56.4 | 78.5, 68.1 | 80.1, 70.4 | |

- **Capped requirements** (the lead's idea): a release that requires another package below some version stands in
  the way of that package's next fix. It counts as if the next advisories on that package stayed open, at
  the pace the feed has shown. That takes no new constant; a third and three times the weight scored the same.
- **What limits the score is slots.** On standard 1202, 1204 and 1211, 25% more slots would gain 6 to 11 points, and
  releases that require nothing 10 to 18. See also the builder's table above.
- **No gain worth the code**, each tried alone against the set planner on the 12 standard tuning seeds (70.8):

| Change | Mean |
|---|---|
| Rank again after each set, by new slots only | 70.8 |
| Choose the set that saves the most over the whole fleet | 70.7 to 71.1; shared 79.6 against 79.7 |
| Choose plain sets by savings less the price of their slots | 70.5 to 70.8 |
| A plan's worth fades 3% or 7% a day instead of 5% | 70.7, 70.7 |
| All later slots count, not 80% | 70.8 |
| Sets of up to 8 upgrades instead of 5 | 70.8 |
| Larger sets wait longer, or less long (against 71.46 with capped requirements) | 70.3, 71.4 |

- **Not tested on their own:** rarely run packages, and exposures open 14 days or more.

**The search has a bound** (`groups.ts`). Without one, 5 deployments with 30 packages tied together tightly took over
10 s for the list of candidates alone. The search now looks only at packages tied to each other, deployments that run
the same releases of them share the answer, and all searches of a plan share 1 million steps, at most 5,000 for one.
Those with the most to save go first. Tuning seeds, mean:

| Bound for a plan | standard: mean, worst | shared | staggered |
|---|---|---|---|
| None | 71.46, 62.3 | 79.93, 71.3 | 81.63, 75.4 |
| 2 million | 71.43, 62.3 | 79.95, 71.3 | 81.63, 75.4 |
| **1 million** | **71.47, 62.3** | **79.98, 71.4** | **81.61, 75.4** |
| 0.5 million | 71.42, 62.3 | 79.87, 70.5 | 81.45, 74.4 |
| 1 million, selection seeds | 68.24, 56.4 | 78.53, 68.1 | 80.06, 70.4 |

In fleet order instead of most to save first, 1 million cost 0.29 in standard. An early version without the
groups lost up to 11 points when its bound was far too low: deployments at the end got no candidates at all.
Live and offline agree again at 7dd967c: staggered 1202 loses 75,332,284 in both.

### Held-out quarters: 041e436, seeds 9401-9408

Chosen before any result and played once, offline, after the candidate was closed. Losses in millions. 6912acc is the
earlier safe version.

| Profile | Seed | Starting policy | 6912acc | 041e436 | Score 6912acc | Score 041e436 |
|---|---|---|---|---|---|---|
| standard | 9401 | 272.2 | 42.4 | 41.7 | 84.4 | 84.7 |
| standard | 9402 | 225.2 | 63.6 | 60.1 | 71.7 | 73.3 |
| standard | 9403 | 213.5 | 68.6 | 68.3 | 67.8 | 68.0 |
| standard | 9404 | 366.9 | 90.2 | 82.5 | 75.4 | 77.5 |
| standard | 9405 | 218.1 | 77.2 | 76.3 | 64.6 | 65.0 |
| standard | 9406 | 238.9 | 84.3 | 86.2 | 64.7 | 63.9 |
| standard | 9407 | 188.7 | 58.6 | 59.3 | 69.0 | 68.6 |
| standard | 9408 | 205.0 | 56.7 | 58.4 | 72.3 | 71.5 |
| **standard** | **mean, worst** | 241.1 | 67.7 | 66.6 | 71.3, 64.6 | **71.6, 63.9** |
| shared | 9401 | 349.5 | 36.9 | 37.2 | 89.4 | 89.4 |
| shared | 9402 | 329.2 | 51.8 | 50.3 | 84.3 | 84.7 |
| shared | 9403 | 331.0 | 91.0 | 88.7 | 72.5 | 73.2 |
| shared | 9404 | 462.5 | 86.1 | 81.2 | 81.4 | 82.4 |
| shared | 9405 | 337.5 | 80.7 | 79.3 | 76.1 | 76.5 |
| shared | 9406 | 342.1 | 79.4 | 76.6 | 76.8 | 77.6 |
| shared | 9407 | 263.5 | 49.9 | 49.5 | 81.1 | 81.2 |
| shared | 9408 | 327.3 | 52.5 | 53.2 | 84.0 | 83.8 |
| **shared** | **mean, worst** | 342.8 | 66.0 | 64.5 | 80.7, 72.5 | **81.1, 73.2** |
| staggered | 9401 | 338.0 | 38.1 | 37.7 | 88.7 | 88.9 |
| staggered | 9402 | 333.7 | 54.5 | 53.2 | 83.7 | 84.1 |
| staggered | 9403 | 307.8 | 65.6 | 63.0 | 78.7 | 79.5 |
| staggered | 9404 | 473.1 | 76.7 | 70.8 | 83.8 | 85.0 |
| staggered | 9405 | 317.0 | 71.5 | 71.2 | 77.4 | 77.5 |
| staggered | 9406 | 329.0 | 73.6 | 71.2 | 77.6 | 78.4 |
| staggered | 9407 | 254.2 | 48.0 | 47.6 | 81.1 | 81.3 |
| staggered | 9408 | 313.1 | 51.6 | 50.7 | 83.5 | 83.8 |
| **staggered** | **mean, worst** | 333.2 | 60.0 | 58.2 | 81.8, 77.4 | **82.3, 77.5** |

- **Against the starting policy** all 24 quarters are better. The worst is standard 9406 with 63.9. Leaving out
  any one seed, the mean stays within 69.7 to 72.7 in standard, 79.9 to 82.2 in shared and 81.4 to 83.0 in staggered.
- **Against 6912acc** the gain is small: 0.3 in standard, 0.4 in shared, 0.5 in staggered, above zero whichever seed is
  left out. In standard it is the least certain: better in 5 of 8 quarters, 0.8 worse in two (9406, 9408) and 0.4 in one (9407), and only 0.06
  is left without its best quarter. Shared is better in 6 of 8, staggered in all 8.
- **What is left of the starting loss** in standard: 1.8% fell while no fix was out, 6.8% is
  exploited exposures, 9.0% overdue ones, 10.9% the rest.
- **Live and offline are equal.** The table is offline. The judge played 9401-9403 live in every profile on 041e436: all
  nine losses match it to the last digit. The judge's own live score on 7201-7208 is in "Stage 3 verdict".
