| # | Section | Clause | Proof |
|---|---|---|---|
| C1 | Exposure — Stage 4: revisions, late scans and accepted risk | The requirements of stages 1 to 3 continue to apply, with the changes below. |probes.py s1_*, s2_*, s3_*: every probe of stages 1 to 3 through view4, which checks that the new fields are null; stage 4's own views in all others |
| C2 | Exposure — Stage 4: revisions, late scans and accepted risk | Numbered |heading: proved by the clauses below |
| C3 | Exposure — Stage 4: revisions, late scans and accepted risk | section references such as §3 and §9 refer to `stage-1.md`; named sections such as "Reading |heading: proved by the clauses below |
| C4 | Exposure — Stage 4: revisions, late scans and accepted risk | the past" refer to `stage-3.md`. |heading: proved by the clauses below |
| C5 | Exposure — Stage 4: revisions, late scans and accepted risk | This stage has six parts. |heading: proved by the clauses below |
| C6 | Exposure — Stage 4: revisions, late scans and accepted risk | The feed amends and withdraws advisories, and a new severity moves |heading: proved by the clauses below |
| C7 | Exposure — Stage 4: revisions, late scans and accepted risk | fix-by days. |heading: proved by the clauses below |
| C8 | Exposure — Stage 4: revisions, late scans and accepted risk | The feed can learn late that an advisory has been exploited. |heading: proved by the clauses below |
| C9 | Exposure — Stage 4: revisions, late scans and accepted risk | A scan can arrive |heading: proved by the clauses below |
| C10 | Exposure — Stage 4: revisions, late scans and accepted risk | late and change what the service knew about earlier days, and the operations team can read |heading: proved by the clauses below |
| C11 | Exposure — Stage 4: revisions, late scans and accepted risk | what it knew about a day at an earlier time. |heading: proved by the clauses below |
| C12 | Exposure — Stage 4: revisions, late scans and accepted risk | A team can accept the risk of an exposure until |heading: proved by the clauses below |
| C13 | Exposure — Stage 4: revisions, late scans and accepted risk | a day. |heading: proved by the clauses below |
| C14 | Exposure — Stage 4: revisions, late scans and accepted risk | And a team may fail to carry out an upgrade of a plan. |heading: proved by the clauses below |
| C15 | Amendments and withdrawals | (example block) |probes.py amend_record, new_bodies |
| C16 | Amendments and withdrawals | An amendment carries `day` and at least one of `ranges` and `severity`, each as in §7. |probes.py new_bodies (neither, each alone, bad ranges and severities, in the ecosystem of the advisory), amend_record, fuzz4 |
| C17 | Amendments and withdrawals | From |probes.py amend_record, moments, same_day, fuzz4 |
| C18 | Amendments and withdrawals | then on, the advisory has the new values. |probes.py amend_record, moments, same_day, fuzz4 |
| C19 | Amendments and withdrawals | A withdrawal carries `day` only. |probes.py new_bodies |
| C20 | Amendments and withdrawals | From then on, the |probes.py amend_record, moments, late_cases, fuzz4 |
| C21 | Amendments and withdrawals | advisory exposes nothing. |probes.py amend_record, moments, late_cases, fuzz4 |
| C22 | Amendments and withdrawals | Both take an `Idempotency-Key` as in §12. |probes.py transfer4, concurrent4, restart4, new_bodies, fuzz4 |
| C23 | Amendments and withdrawals | Amending, withdrawing or flagging (§7) a withdrawn advisory |probes.py amend_record (amending, withdrawing, flagging, with since), transfer4, fuzz4 |
| C24 | Amendments and withdrawals | is `409 withdrawn`. |probes.py amend_record (amending, withdrawing, flagging, with since), transfer4, fuzz4 |
| C25 | Amendments and withdrawals | The advisory record shows its current `ranges` and `severity`, and always carries |probes.py amend_record, transfer4, fuzz4 |
| C26 | Amendments and withdrawals | `amended_day` (the day of its last amendment, or `null`) and `withdrawn_day` (or `null`). |probes.py amend_record, transfer4, fuzz4 |
| C27 | Exploits found late | (example block) |probes.py since_cases |
| C28 | Exploits found late | A flag may carry `since`: the day from which the advisory has been exploited, an integer from |probes.py new_bodies, since_cases, fuzz4 |
| C29 | Exploits found late | 0 to the flag's `day`. |probes.py new_bodies, since_cases, fuzz4 |
| C30 | Exploits found late | Anything else is `422 validation_failed`. |probes.py new_bodies, since_cases, fuzz4 |
| C31 | Exploits found late | A `since` earlier than the |probes.py since_cases, transfer4, fuzz4 |
| C32 | Exploits found late | advisory's `published_day` is `409 before_publication`. |probes.py since_cases, transfer4, fuzz4 |
| C33 | Exploits found late | The advisory's `exploited_day` |probes.py since_cases, known_cases, fuzz4 |
| C34 | Exploits found late | becomes `since`; without it, the flag's `day`, as in §7. |probes.py since_cases, known_cases, fuzz4 |
| C35 | Exposures over time | What a deployment runs and what an advisory covers can now change for earlier days, so §1 |probes.py same_day, late_cases, moments, fuzz4 (model4 walks the requests in that order) |
| C36 | Exposures over time | rule 2, §9 and rule 5 are restated by moment. |probes.py same_day, late_cases, moments, fuzz4 (model4 walks the requests in that order) |
| C37 | Exposures over time | Requests are ordered by `day`, and requests |probes.py same_day, late_cases, moments, fuzz4 (model4 walks the requests in that order) |
| C38 | Exposures over time | with the same `day` by the order the service accepted them. |probes.py same_day, late_cases, moments, fuzz4 (model4 walks the requests in that order) |
| C39 | Exposures over time | A deployment runs, at a moment, what its last scan up to that moment reported. |probes.py same_day, late_cases, late_edge, fuzz4 |
| C40 | Exposures over time | An advisory has, at a moment, the `ranges` and `severity` of its last amendment up to that |probes.py moments, same_day, late_cases, fuzz4 |
| C41 | Exposures over time | moment, or those it was published with. |probes.py moments, same_day, late_cases, fuzz4 |
| C42 | Exposures over time | It covers nothing before its publication or after |probes.py late_cases, moments, amend_record, fuzz4 |
| C43 | Exposures over time | its withdrawal. |probes.py late_cases, moments, amend_record, fuzz4 |
| C44 | Exposures over time | An exposure of a deployment to an advisory runs from the moment rule 2 starts to hold until |probes.py same_day, late_cases, moments, fuzz4 |
| C45 | Exposures over time | the moment it stops. |probes.py same_day, late_cases, moments, fuzz4 |
| C46 | Exposures over time | Its `opened_day` is the day of its first moment. |probes.py same_day, late_cases, moments, fuzz4 |
| C47 | Exposures over time | Rule 5 becomes: an exposure's `fix_by` is its `opened_day` plus the days §9 gives for the |probes.py moments (every day read again), accept_cases, known_cases, fuzz4 |
| C48 | Exposures over time | advisory's `severity` on the day read: the highest accepted `day`, or `as_of`. |probes.py moments (every day read again), accept_cases, known_cases, fuzz4 |
| C49 | Exposures over time | An open exposure is one that holds now. "Reading the past" shows each day as it is known |probes.py late_cases, late_edge, moments, known_cases, fuzz4 |
| C50 | Exposures over time | now, including what a late scan received afterwards says about it. |probes.py late_cases, late_edge, moments, known_cases, fuzz4 |
| C51 | Late scans | A scan's `day` may be up to 14 lower than the highest accepted `day`. |probes.py late_edge (14 and 15 days, also from day 0), transfer4, fuzz4 |
| C52 | Late scans | Any lower is |probes.py late_edge (14 and 15 days, also from day 0), transfer4, fuzz4 |
| C53 | Late scans | `409 stale_time`. |probes.py late_edge (14 and 15 days, also from day 0), transfer4, fuzz4 |
| C54 | Late scans | Every other request keeps §3's rule. |probes.py late_edge (eleven other requests), new_bodies, s1_order, fuzz4 |
| C55 | Late scans | A scan with a lower `day` than another |probes.py late_edge, late_cases, same_day, fuzz4 |
| C56 | Late scans | scan of the same deployment changes what that deployment runs only until the later scan. |probes.py late_edge, late_cases, same_day, fuzz4 |
| C57 | Late scans | `last_scan_day` is the highest `day` among the deployment's scans. |probes.py late_edge, late_cases, same_day, fuzz4 |
| C58 | Reading what was known | `GET /exposures` and `GET /summary` also accept `known` together with `as_of`: a day from |probes.py known_validation, fuzz4 |
| C59 | Reading what was known | `as_of` up to the highest accepted `day`. |probes.py known_validation, fuzz4 |
| C60 | Reading what was known | Anything else, or `known` without `as_of`, is |probes.py known_validation, fuzz4 |
| C61 | Reading what was known | `422 validation_failed`, checked after `as_of`. |probes.py known_validation, fuzz4 |
| C62 | Reading what was known | With `known`, the response shows day `as_of` |probes.py known_cut (eleven kinds of request make the cut, refused ones do not), known_cases, known_live, known_concurrent, fuzz4 |
| C63 | Reading what was known | as the service knew it at the end of day `known`: as if the only requests made were those it |probes.py known_cut (eleven kinds of request make the cut, refused ones do not), known_cases, known_live, known_concurrent, fuzz4 |
| C64 | Reading what was known | accepted before it first accepted a request with a `day` greater than `known`. |probes.py known_cut (eleven kinds of request make the cut, refused ones do not), known_cases, known_live, known_concurrent, fuzz4 |
| C65 | Accepted risk | (example block) |probes.py accept_cases |
| C66 | Accepted risk | `until` is a day, at least `day`. |probes.py new_bodies, accept_cases |
| C67 | Accepted risk | An unknown deployment, or another team's to a team, is |probes.py new_bodies, transfer4, fuzz4 |
| C68 | Accepted risk | `404 not_found`. |probes.py new_bodies, transfer4, fuzz4 |
| C69 | Accepted risk | An advisory to which the deployment has no open exposure, including an |probes.py new_bodies, accept_cases, fuzz4 |
| C70 | Accepted risk | unknown one, is `409 not_exposed`. |probes.py new_bodies, accept_cases, fuzz4 |
| C71 | Accepted risk | An acceptance is idempotent as in §12. |probes.py transfer4, concurrent4, restart4, fuzz4 |
| C72 | Accepted risk | An exposure is **accepted** on a day when an acceptance of its deployment and advisory has |probes.py accept_cases (edges, overlaps, past days, as known then), known_cases, fuzz4 |
| C73 | Accepted risk | `from` at most that day and `until` at least that day. |probes.py accept_cases (edges, overlaps, past days, as known then), known_cases, fuzz4 |
| C74 | Accepted risk | Every exposure record carries |probes.py accept_cases (edges, overlaps, past days, as known then), known_cases, fuzz4 |
| C75 | Accepted risk | `accepted_until`: the highest `until` among the acceptances covering the day read, or |probes.py accept_cases (edges, overlaps, past days, as known then), known_cases, fuzz4 |
| C76 | Accepted risk | `null`. |probes.py accept_cases (edges, overlaps, past days, as known then), known_cases, fuzz4 |
| C77 | Accepted risk | On a day it is accepted, an exposure is not `overdue` and its weight (§11) is 0. |probes.py accept_cases, fuzz4; dashboard.py |
| C78 | Accepted risk | Rule 4 does not count an exposure accepted on the plan's day. |probes.py accept_plans, accept_list, fuzz4 |
| C79 | Upgrades that fail | A team may fail to carry out an upgrade of a plan. |probes.py failed_upgrades; the interrupted profile in the score |
| C80 | Upgrades that fail | The deployment then runs what it ran |probes.py failed_upgrades; the interrupted profile in the score |
| C81 | Upgrades that fail | before, and the scanner reports a change only when there is one (§8). |probes.py failed_upgrades; the interrupted profile in the score |
| C82 | Upgrades | `POST /_test/import` also accepts a document exported by the stage-3 service. |probes.py stage3_import, old_chains, stage3_fuzz, restart_large |
| C83 | Upgrades | Its advisories |probes.py stage3_import, old_chains, stage3_fuzz |
| C84 | Upgrades | were never amended or withdrawn, there are no acceptances, and the quarter continues from |probes.py stage3_import, old_chains, stage3_fuzz |
| C85 | Upgrades | where the export left it. |probes.py stage3_import, old_chains, stage3_fuzz |
| C86 | Upgrades | A response completed before the export is repeated exactly as it |probes.py stage3_import, stage3_answers, old_chains |
| C87 | Upgrades | was. |probes.py stage3_import, stage3_answers, old_chains |
| C88 | Upgrades | After such an import, a scan dated before the highest `day` the document records is |probes.py stage3_import, old_chains (carry_on, older_continues), stage3_fuzz |
| C89 | Upgrades | `409 stale_time`, and `known` must also be at least that day; earlier is |probes.py stage3_import, old_chains (carry_on, older_continues), stage3_fuzz |
| C90 | Upgrades | `422 validation_failed`. |probes.py stage3_import, old_chains (carry_on, older_continues), stage3_fuzz |
| C91 | A starting policy | The policy of stage 3 applies, with every open exposure accepted on the plan's day left off |probes.py accept_list, accept_plans, s3_example, fuzz4 with --exact-baseline on PLANNER=baseline |
| C92 | A starting policy | the list. |probes.py accept_list, accept_plans, s3_example, fuzz4 with --exact-baseline on PLANNER=baseline |
