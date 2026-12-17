| # | Section | Clause | Proof |
|---|---|---|---|
| C1 | Exposure — Stage 3: dependencies and reading the past | The stage-1 and stage-2 requirements continue to apply, with the changes below. | probes.py s1_*, s2_*: every probe of stages 1 and 2 through a view that also requires `requires` on each release and `via` on each exposure; the browser probes checks/stage-3/dashboard.py, which include those of stage 2 |
| C2 | Exposure — Stage 3: dependencies and reading the past | Numbered | heading: proved by the clauses below |
| C3 | Exposure — Stage 3: dependencies and reading the past | section references such as §3 and §10 refer to `stage-1.md`; named sections such as | heading: proved by the clauses below |
| C4 | Exposure — Stage 3: dependencies and reading the past | "Versions" refer to `stage-2.md`. | heading: proved by the clauses below |
| C5 | Exposure — Stage 3: dependencies and reading the past | This stage has three parts. | heading: proved by the clauses below |
| C6 | Exposure — Stage 3: dependencies and reading the past | A release says which versions of other packages it works with. | heading: proved by the clauses below |
| C7 | Exposure — Stage 3: dependencies and reading the past | Exposures say which top-level packages bring the vulnerable one in. | heading: proved by the clauses below |
| C8 | Exposure — Stage 3: dependencies and reading the past | And the operations team | heading: proved by the clauses below |
| C9 | Exposure — Stage 3: dependencies and reading the past | can read deployments, exposures and the summary as they stood at the end of an earlier day. | heading: proved by the clauses below |
| C10 | Requirements | A release may carry `"requires"`: a list of up to 10 requirements, each naming another | probes.py requires_record, requires_validation, fuzz3 |
| C11 | Requirements | package of the same ecosystem and a range of its versions: | probes.py requires_record, requires_validation, fuzz3 |
| C12 | Requirements | (example block) | probes.py requires_record, requires_validation, fuzz3 |
| C13 | Requirements | A release without `requires` requires nothing. | probes.py requires_record |
| C14 | Requirements | Ranges are as in §3, in the ecosystem's order | probes.py requires_record, requires_validation, via_random, plan_fleets3 (every ecosystem) |
| C15 | Requirements | ("Versions"). | probes.py requires_record, requires_validation, via_random, plan_fleets3 (every ecosystem) |
| C16 | Requirements | A requirement names a package other than the release's own, at most once per | probes.py requires_validation |
| C17 | Requirements | release. | probes.py requires_validation |
| C18 | Requirements | The package it names need not have a release yet. | probes.py requires_record, via_cases |
| C19 | Requirements | The release record always shows | probes.py requires_record |
| C20 | Requirements | `requires`, `[]` when there is none. | probes.py requires_record |
| C21 | Requirements | A package **requires** another on a deployment when the release of the version the deployment | probes.py via_cases, via_random, rule_3_cases |
| C22 | Requirements | runs lists it. | probes.py via_cases, via_random, rule_3_cases |
| C23 | Requirements | The requirement **holds** when the deployment runs the required package at a | probes.py via_cases, via_random, rule_3_cases |
| C24 | Requirements | version inside the requirement's range. | probes.py via_cases, via_random, rule_3_cases |
| C25 | Top-level packages | A package a deployment runs is **top-level** when no other package the deployment runs | probes.py via_cases, via_random |
| C26 | Top-level packages | requires it. | probes.py via_cases, via_random |
| C27 | Top-level packages | Every exposure gains `via`: the top-level packages from which the exposure's | probes.py via_cases, via_random, fuzz3 |
| C28 | Top-level packages | package can be reached by following requirements between packages the deployment runs, | probes.py via_cases, via_random, fuzz3 |
| C29 | Top-level packages | including the package itself when it is top-level. | probes.py via_cases, via_random, fuzz3 |
| C30 | Top-level packages | Each is named by its package name, in | probes.py via_cases, via_random, fuzz3 |
| C31 | Top-level packages | package order, without repeats; the list is empty when no top-level package reaches it. | probes.py via_cases, via_random, fuzz3 |
| C32 | Top-level packages | (example block) | probes.py via_cases |
| C33 | Plans | Rule 3 of §1 gains a third sentence, and rule 4 is replaced: | probes.py rule_3_cases, plan_fleets3, fuzz3; on the full-volume fleet fullrules.py |
| C34 | Plans | … After a deployment's upgrades in a plan are carried out together, every requirement of | probes.py rule_3_cases, plan_fleets3, fuzz3; on the full-volume fleet fullrules.py |
| C35 | Plans | an upgraded package holds, and so does every requirement on an upgraded package. | probes.py rule_3_cases, plan_fleets3, fuzz3; on the full-volume fleet fullrules.py |
| C36 | Plans | A plan's upgrades take fewer than `slots` slots only when no set of upgrades of one | probes.py example, rule_3_cases, plan_fleets3, tight_sets, no_set, longer_on_taken, tight_few_slots, spent_search, spent_search_twins (exact search in model3.py), warm_plans3; on the full-volume fleet fullrules.py |
| C37 | Plans | deployment, which rule 3 allows to be added to the plan together, would close an open | probes.py example, rule_3_cases, plan_fleets3, tight_sets, no_set, longer_on_taken, tight_few_slots, spent_search, spent_search_twins (exact search in model3.py), warm_plans3; on the full-volume fleet fullrules.py |
| C38 | Plans | exposure. | probes.py example, rule_3_cases, plan_fleets3, tight_sets, no_set, longer_on_taken, tight_few_slots, spent_search, spent_search_twins (exact search in model3.py), warm_plans3; on the full-volume fleet fullrules.py |
| C39 | Plans | A deployment's upgrades on one day are carried out at the same time. | probes.py plan_fleets3 (all upgrades of a day reported by one scan) |
| C40 | Plans | For example, a deployment runs `libz`, `api` and `worker` at `1.0.0`. | probes.py example, in every ecosystem |
| C41 | Plans | Both clients require | probes.py example, in every ecosystem |
| C42 | Plans | `libz` below `1.1.0`, and an advisory covers `libz` below `1.1.0`. | probes.py example, in every ecosystem |
| C43 | Plans | The released `api 2.0.0` | probes.py example, in every ecosystem |
| C44 | Plans | requires `libz` at `1.1.0` or newer. | probes.py example, in every ecosystem |
| C45 | Plans | The released `worker 2.0.0` requires `libz` from | probes.py example, in every ecosystem |
| C46 | Plans | `1.1.0` up to, but excluding, `2.0.0`. | probes.py example, in every ecosystem |
| C47 | Plans | When the deployment has a window and three slots are | probes.py example, in every ecosystem |
| C48 | Plans | available, moving both clients to `2.0.0` and `libz` to `1.1.0` together closes the exposure, | probes.py example, in every ecosystem |
| C49 | Plans | so rule 4 requires a plan that takes fewer than three slots to close it. | probes.py example, in every ecosystem |
| C50 | Plans | Moving to the also | probes.py example, in every ecosystem |
| C51 | Plans | released `libz 2.0.0` would break the worker's requirement. | probes.py example, in every ecosystem |
| C52 | Plans | With two slots no set fits, and | probes.py example, in every ecosystem |
| C53 | Plans | the exposure may stay open. | probes.py example, in every ecosystem |
| C54 | Reading the past | `GET /exposures` and `GET /summary` accept an `as_of` query parameter: a day, an integer from | probes.py past_validation |
| C55 | Reading the past | 0 to the highest accepted `day`. | probes.py past_validation |
| C56 | Reading the past | Anything else is `422 validation_failed`, checked after | probes.py past_validation (order of refusals) |
| C57 | Reading the past | `limit` and `after`. | probes.py past_validation (order of refusals) |
| C58 | Reading the past | With `as_of`, the response shows the fleet as it stood at the end of that day, after every | probes.py past, past_live, past_concurrent, fuzz3 |
| C59 | Reading the past | request whose `day` was at most `as_of`, and nothing later: | probes.py past, past_live, past_concurrent, fuzz3 |
| C60 | Reading the past | The exposures are those open at the end of that day, with the `version` and `via` they had | probes.py past, past_live, past_paging |
| C61 | Reading the past | then. | probes.py past, past_live, past_paging |
| C62 | Reading the past | `exploited` is whether the advisory's `exploited_day` is at most `as_of`, and | probes.py past, past_live |
| C63 | Reading the past | `overdue` whether `as_of` is greater than `fix_by`. | probes.py past, past_live |
| C64 | Reading the past | The summary's `day` is `as_of`, and its counts and `risk` are worked out from those | probes.py past, past_live, fuzz3 |
| C65 | Reading the past | exposures with weights on that day (§11). | probes.py past, past_live, fuzz3 |
| C66 | Reading the past | Every other query parameter of `GET /exposures` applies as without `as_of`. | probes.py past_paging |
| C67 | Reading the past | `GET /deployments/{deployment_id}` accepts `as_of` too, with the same rule, and shows the | probes.py past_validation, past |
| C68 | Reading the past | deployment as it stood at the end of that day: the criticality and windows it had then, what | probes.py past, past_live, fuzz3 |
| C69 | Reading the past | its latest scan up to that day reported, and that scan's `day` as `last_scan_day` (`null` | probes.py past, past_live, fuzz3 |
| C70 | Reading the past | when there was none). | probes.py past, past_live, fuzz3 |
| C71 | Upgrades | `POST /_test/import` also accepts a document exported by the stage-2 service. | probes.py stage2_import, chain_import, stage2_fuzz, stage1_import3 (with --stage2 URL --stage1 URL); restart3 after a kill |
| C72 | Upgrades | Its releases | probes.py stage2_import, chain_import, stage2_fuzz, stage1_import3 (with --stage2 URL --stage1 URL); restart3 after a kill |
| C73 | Upgrades | require nothing, every package keeps its ecosystem, and the quarter continues from where the | probes.py stage2_import, chain_import, stage2_fuzz, stage1_import3 (with --stage2 URL --stage1 URL); restart3 after a kill |
| C74 | Upgrades | export left it. | probes.py stage2_import, chain_import, stage2_fuzz, stage1_import3 (with --stage2 URL --stage1 URL); restart3 after a kill |
| C75 | Upgrades | A response completed before the export is repeated exactly as it was. | probes.py stage2_import, chain_import, transfer3 |
| C76 | Upgrades | After | probes.py stage2_import, stage2_fuzz, restart3, transfer3 |
| C77 | Upgrades | such an import, `as_of` must also be at least the highest `day` the document records; | probes.py stage2_import, stage2_fuzz, restart3, transfer3 |
| C78 | Upgrades | earlier is `422 validation_failed`. | probes.py stage2_import, stage2_fuzz, restart3, transfer3 |
| C79 | A starting policy | The policy of §14 applies, with one change: an upgrade is added only when rule 3 allows it | PLANNER=baseline gives the upgrades of model3.py (any tie between smallest sets accepted): probes.py example, rule_3_cases, plan_fleets3, fuzz3 with --exact-baseline |
| C80 | A starting policy | to be added to the plan; the version it moves to is the oldest that closes the exposure and | PLANNER=baseline gives the upgrades of model3.py (any tie between smallest sets accepted): probes.py example, rule_3_cases, plan_fleets3, fuzz3 with --exact-baseline |
| C81 | A starting policy | that rule 3 allows. | PLANNER=baseline gives the upgrades of model3.py (any tie between smallest sets accepted): probes.py example, rule_3_cases, plan_fleets3, fuzz3 with --exact-baseline |
| C82 | A starting policy | An exposure that no such version closes is passed over. | PLANNER=baseline gives the upgrades of model3.py (any tie between smallest sets accepted): probes.py example, rule_3_cases, plan_fleets3, fuzz3 with --exact-baseline |
| C83 | A starting policy | When a walk adds an | PLANNER=baseline gives the upgrades of model3.py (any tie between smallest sets accepted): probes.py example, rule_3_cases, plan_fleets3, fuzz3 with --exact-baseline |
| C84 | A starting policy | upgrade, walk the list again. | PLANNER=baseline gives the upgrades of model3.py (any tie between smallest sets accepted): probes.py example, rule_3_cases, plan_fleets3, fuzz3 with --exact-baseline |
| C85 | A starting policy | When a walk adds nothing, take the first exposure on the list | PLANNER=baseline gives the upgrades of model3.py (any tie between smallest sets accepted): probes.py example, rule_3_cases, plan_fleets3, fuzz3 with --exact-baseline |
| C86 | A starting policy | that a set of upgrades of its deployment, which rule 3 allows to be added to the plan | PLANNER=baseline gives the upgrades of model3.py (any tie between smallest sets accepted): probes.py example, rule_3_cases, plan_fleets3, fuzz3 with --exact-baseline |
| C87 | A starting policy | together, would close; add such a set with the fewest upgrades and walk again. | PLANNER=baseline gives the upgrades of model3.py (any tie between smallest sets accepted): probes.py example, rule_3_cases, plan_fleets3, fuzz3 with --exact-baseline |
| C88 | A starting policy | Stop when | PLANNER=baseline gives the upgrades of model3.py (any tie between smallest sets accepted): probes.py example, rule_3_cases, plan_fleets3, fuzz3 with --exact-baseline |
| C89 | A starting policy | there is none. | PLANNER=baseline gives the upgrades of model3.py (any tie between smallest sets accepted): probes.py example, rule_3_cases, plan_fleets3, fuzz3 with --exact-baseline |
