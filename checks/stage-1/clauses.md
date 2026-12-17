| # | Section | Clause | Proof |
|---|---|---|---|
| C1 | Exposure — Stage 1: what runs, what is exposed, what to patch | This stage defines the initial service and its API. || n/a: scope and background text |
| C2 | Exposure — Stage 1: what runs, what is exposed, what to patch | Work from the requirements in this document. || n/a: scope and background text |
| C3 | Exposure — Stage 1: what runs, what is exposed, what to patch | Source code, API documentation and schemas from || review: diff read, zero runtime dependencies |
| C4 | Exposure — Stage 1: what runs, what is exposed, what to patch | existing products in this domain must not be used. || review: diff read, zero runtime dependencies |
| C5 | 1. Scope | Exposure is the backend that tracks which software an organization's deployments run, which || n/a: scope and background text |
| C6 | 1. Scope | published advisories that software is exposed to, and which upgrades to make each day with || n/a: scope and background text |
| C7 | 1. Scope | the maintenance time available. || n/a: scope and background text |
| C8 | 1. Scope | Only the HTTP API is required. || n/a: scope and background text |
| C9 | 1. Scope | The service does not run the fleet. || n/a: scope and background text |
| C10 | 1. Scope | A security feed publishes releases and advisories, a || n/a: scope and background text |
| C11 | 1. Scope | scanner reports what each deployment runs, and operations asks each day for a patch plan. || n/a: scope and background text |
| C12 | 1. Scope | Which upgrades go on the plan is the service's decision. || n/a: scope and background text |
| C13 | 1. Scope | The following apply to all operations, including concurrent requests and retries: || probe concurrent, retries |
| C14 | 1. Scope | What a deployment runs is what its latest scan reported. || probe lifecycle, changes, fuzz |
| C15 | 1. Scope | Nothing else changes it. || probe lifecycle, changes, fuzz |
| C16 | 1. Scope | A deployment is exposed to an advisory exactly while it runs the advisory's package at a || probe lifecycle, concurrent, fuzz |
| C17 | 1. Scope | version inside one of the advisory's ranges. || probe lifecycle, concurrent, fuzz |
| C18 | 1. Scope | A plan upgrades only deployments whose windows include the plan's day, only packages the || probe plan_fleets, plans, fuzz |
| C19 | 1. Scope | deployment runs, and only to a released version newer than the one it runs. || probe plan_fleets, plans, fuzz |
| C20 | 1. Scope | It makes at || probe plan_fleets, plans, fuzz |
| C21 | 1. Scope | most `slots` upgrades and at most one per deployment and package. || probe plan_fleets, plans, fuzz |
| C22 | 1. Scope | A plan makes fewer than `slots` upgrades only when no further upgrade allowed by 3 would || probe plan_fleets, plans, fuzz |
| C23 | 1. Scope | close an open exposure. || probe plan_fleets, plans, fuzz |
| C24 | 1. Scope | An exposure's fix-by day is set when the exposure opens and never changes. || probe changes, lifecycle, fuzz |
| C25 | 1. Scope | Days are integers and all arithmetic is exact. || probe paging, fuzz (the oracle uses exact integers) |
| C26 | 1. Scope | Vulnerability scanning, exploit detection, || n/a: out of scope statement |
| C27 | 1. Scope | installing software and notifying people are out of scope. || n/a: out of scope statement |
| C28 | 1. Scope | Teams and deployments all exist || n/a: out of scope statement |
| C29 | 1. Scope | before they can be referenced. || n/a: out of scope statement |
| C30 | 2. Delivery and deployment | Deliver an HTTP service, a `Dockerfile` and a `RUN.md` with a command that builds and || gate container_check build; review: RUN.md command run as written |
| C31 | 2. Delivery and deployment | starts the service without manual setup. || gate container_check build; review: RUN.md command run as written |
| C32 | 2. Delivery and deployment | Language, framework and storage are unrestricted. || n/a: freedom of choice |
| C33 | 2. Delivery and deployment | The submitted `Dockerfile` is built, the resulting image is started with `-e PORT=<port>` || gate container_check (internal network, -e PORT); probes over a port mapping |
| C34 | 2. Delivery and deployment | and a port mapping, and only its HTTP behaviour is exercised. || gate container_check (internal network, -e PORT); probes over a port mapping |
| C35 | 2. Delivery and deployment | Runtime networking has no || gate container_check (internal network, -e PORT); probes over a port mapping |
| C36 | 2. Delivery and deployment | outbound access. || gate container_check (internal network, -e PORT); probes over a port mapping |
| C37 | Resource limits | / Limit / Value / || gate container_check --cpus 2 --memory 3g |
| C38 | Resource limits | / CPU / 2 vCPU / || gate container_check --cpus 2 --memory 3g |
| C39 | Resource limits | / Memory / 3 GiB / || gate container_check --cpus 2 --memory 3g |
| C40 | Resource limits | / Start to first healthy response / 60 s / || gate start and restart within 60 s at full volume |
| C41 | Resource limits | / Concurrent requests / up to 50 in flight / || gate load.jsonl; probe concurrent; volume.py |
| C42 | Resource limits | / Data volume / up to 20 teams, 300 deployments, 100 packages, 3,000 releases, 600 advisories, 30 packages per deployment and 180 days / || volume.py request files at the maxima |
| C43 | Resource limits | / Per-request timeout / 1 s (10 s for `POST /_test/reset` and `POST /_test/import`) / || gate load.jsonl limit 1.0; replay_latency p99 under 0.2 s on one CPU; volume.py timing of export, reset, import |
| C44 | Resource limits | / Outbound network / available during `docker build`, **none at run time** / || gate container_check (internal network, hard stop and start) |
| C45 | Resource limits | / Disk / kept across a restart of the container / || gate container_check (internal network, hard stop and start) |
| C46 | Resource limits | State survives a restart of the container, including one that gives the process no chance to || probe restart, kill_under_writes, kill_during_import, fuzz_restart; gate durable |
| C47 | Resource limits | shut down: every response the service has sent stays true after it. || probe restart, kill_under_writes, kill_during_import, fuzz_restart; gate durable |
| C48 | 3. Days and versions | **Days.** Every request that changes state carries `day`, an integer 0 or more. || probe day_rises, order, validation |
| C49 | 3. Days and versions | The service || probe day_rises, order, validation |
| C50 | 3. Days and versions | takes the day from the request and never from its own clock. || probe day_rises, order, validation |
| C51 | 3. Days and versions | A request whose `day` is lower || probe day_rises, order, validation |
| C52 | 3. Days and versions | than the highest `day` the service has accepted is refused with `409 stale_time`, changing || probe day_rises, order, validation |
| C53 | 3. Days and versions | nothing. || probe day_rises, order, validation |
| C54 | 3. Days and versions | The highest accepted `day` rises only with a `200` or `201` response. || probe day_rises, order, validation |
| C55 | 3. Days and versions | A day `d` is || probe plans, plan_fleets, changes |
| C56 | 3. Days and versions | in a deployment's windows when `d mod 7` is one of its `windows`. || probe plans, plan_fleets, changes |
| C57 | 3. Days and versions | **Versions.** A version is `MAJOR.MINOR.PATCH`: three non-negative integers of at most 9 || probe validation, accepted_edges, lifecycle |
| C58 | 3. Days and versions | digits each, separated by dots, with no leading zero (`0` itself is allowed) and nothing || probe validation, accepted_edges, lifecycle |
| C59 | 3. Days and versions | else. || probe validation, accepted_edges, lifecycle |
| C60 | 3. Days and versions | Versions compare component by component, as numbers: || probe validation, accepted_edges, lifecycle |
| C61 | 3. Days and versions | `1.10.0` is newer than `1.9.0`. || probe validation, accepted_edges, lifecycle |
| C62 | 3. Days and versions | Any other text where a version is expected is `422 validation_failed`. || probe validation, accepted_edges, lifecycle |
| C63 | 3. Days and versions | **Ranges.** A range is `{"introduced": <version or null>, "fixed": <version or null>}`. || probe validation, lifecycle, fuzz |
| C64 | 3. Days and versions | version `v` is inside it when `introduced` is null or `v` is at least `introduced`, and || probe validation, lifecycle, fuzz |
| C65 | 3. Days and versions | `fixed` is null or `v` is older than `fixed`. || probe validation, lifecycle, fuzz |
| C66 | 3. Days and versions | When both are versions, `introduced` is older || probe validation, lifecycle, fuzz |
| C67 | 3. Days and versions | than `fixed`. || probe validation, lifecycle, fuzz |
| C68 | 3. Days and versions | **Names.** A package name matches `^[a-z0-9][a-z0-9-]{0,63}$`. || probe validation, accepted_edges, reset_validation |
| C69 | 3. Days and versions | Ids (`team_id`, || probe validation, accepted_edges, reset_validation |
| C70 | 3. Days and versions | `deployment_id`, `advisory_id`) match `^[A-Za-z0-9_.:-]{1,64}$`. || probe validation, accepted_edges, reset_validation |
| C71 | 3. Days and versions | Wherever names or ids || probe paging, scans, team_view |
| C72 | 3. Days and versions | give an order, they compare as strings, character by character. || probe paging, scans, team_view |
| C73 | 4. Runtime contract | `GET /health` returns `200` once the service is ready. || probe health |
| C74 | 4. Runtime contract | Errors are `{"error": {"code": "<code>", "message": "<text>"}}` with the status given in || every probe (strip checks the error shape) |
| C75 | 4. Runtime contract | this document. || every probe (strip checks the error shape) |
| C76 | 4. Runtime contract | A malformed body, a missing field, a wrong type or a value out of range is || probe validation, reset_validation |
| C77 | 4. Runtime contract | `422 validation_failed`. || probe validation, reset_validation |
| C78 | 4. Runtime contract | A request body, or an object inside it, with a field that is not || probe validation, reset_validation |
| C79 | 4. Runtime contract | named for it is `422 validation_failed`. || probe validation, reset_validation |
| C80 | 4. Runtime contract | An unknown id in a path is `404 not_found`. || probe order |
| C81 | 4. Runtime contract | A request is checked in this order, and the first failure is the response: the token, what || probe order |
| C82 | 4. Runtime contract | the caller may do, the ids in the path, the body, a repeated key (§12), `stale_time` (§3), || probe order |
| C83 | 4. Runtime contract | then the state the request needs. || probe order |
| C84 | 4. Runtime contract | `POST /_test/reset` replaces all state with the body below and returns `204`. || probe reset_replaces, reset_validation |
| C85 | 4. Runtime contract | An invalid || probe reset_replaces, reset_validation |
| C86 | 4. Runtime contract | body is `422 validation_failed` and changes nothing. || probe reset_replaces, reset_validation |
| C87 | 4. Runtime contract | (example block) || probe reset_replaces, reset_validation |
| C88 | 4. Runtime contract | Ids and tokens are unique non-empty strings. || probe reset_replaces, reset_validation |
| C89 | 4. Runtime contract | `criticality` is an integer from 1 to 5. || probe reset_replaces, reset_validation |
| C90 | 4. Runtime contract | `windows` is a non-empty list of distinct integers from 0 to 6. || probe reset_replaces, reset_validation |
| C91 | 4. Runtime contract | Every deployment's `team_id` || probe reset_replaces, reset_validation |
| C92 | 4. Runtime contract | is a listed team. || probe reset_replaces, reset_validation |
| C93 | 4. Runtime contract | After a reset the highest accepted `day` is 0 and there are no releases, || probe reset_replaces, reset_validation |
| C94 | 4. Runtime contract | advisories, scans or plans. || probe reset_replaces, reset_validation |
| C95 | 5. Callers | Every endpoint except `/health` and the `/_test/` endpoints requires || probe order, team_view |
| C96 | 5. Callers | `Authorization: || probe order, team_view |
| C97 | 5. Callers | Bearer <token>`. || probe order, team_view |
| C98 | 5. Callers | A missing or unknown token is `401 unauthenticated`. || probe order, team_view |
| C99 | 5. Callers | A token || probe order, team_view |
| C100 | 5. Callers | that is known but not allowed to make the call is `403 forbidden`. || probe order, team_view |
| C101 | 5. Callers | / Caller / May / || probe order, team_view |
| C102 | 5. Callers | / feed / publish releases and advisories; flag an advisory exploited / || probe order, team_view |
| C103 | 5. Callers | / scanner / report scans / || probe order, team_view |
| C104 | 5. Callers | / team / read its own deployments and their exposures / || probe order, team_view |
| C105 | 5. Callers | / ops / ask for plans; change deployments; give new tokens; read every deployment, exposure and advisory, and the summary / || probe order, team_view |
| C106 | 5. Callers | Another team's deployment is `404 not_found` to a team, not `403`. || probe order, team_view |
| C107 | 5. Callers | (example block) || probe tokens, validation |
| C108 | 5. Callers | Ops gives the feed, the scanner or a team a new token. || probe tokens, validation |
| C109 | 5. Callers | The body names exactly one of `role`, || probe tokens, validation |
| C110 | 5. Callers | `feed` or `scanner`, and `team_id`; anything else is `422 validation_failed`. || probe tokens, validation |
| C111 | 5. Callers | An unknown || probe tokens, validation |
| C112 | 5. Callers | team is `404 not_found`. || probe tokens, validation |
| C113 | 5. Callers | A token that any caller holds or has held is `409 token_taken`. || probe tokens, validation |
| C114 | 5. Callers | From then on the caller's old token is unknown and the new one acts as that caller. || probe tokens, validation |
| C115 | 5. Callers | answer does not repeat the token. || probe tokens, validation |
| C116 | 6. Releases | (example block) || probe accepted_edges, day_rises, fuzz |
| C117 | 6. Releases | A package exists once it has a release. || probe accepted_edges, day_rises, fuzz |
| C118 | 6. Releases | Releasing a package and version that are already || probe accepted_edges, day_rises, fuzz |
| C119 | 6. Releases | released is `409 already_released`. || probe accepted_edges, day_rises, fuzz |
| C120 | 7. Advisories | (example block) || probe accepted_edges, validation, day_rises, fuzz |
| C121 | 7. Advisories | `ranges` holds 1 to 10 ranges. || probe accepted_edges, validation, day_rises, fuzz |
| C122 | 7. Advisories | `severity` is an integer from 0 to 100 and `likelihood` an || probe accepted_edges, validation, day_rises, fuzz |
| C123 | 7. Advisories | integer from 0 to 1,000 (per mille). || probe accepted_edges, validation, day_rises, fuzz |
| C124 | 7. Advisories | The package need not have a release yet. || probe accepted_edges, validation, day_rises, fuzz |
| C125 | 7. Advisories | A known || probe accepted_edges, validation, day_rises, fuzz |
| C126 | 7. Advisories | `advisory_id` is `409 already_exists`. || probe accepted_edges, validation, day_rises, fuzz |
| C127 | 7. Advisories | Accepted: || probe accepted_edges, validation, day_rises, fuzz |
| C128 | 7. Advisories | `201` with || probe accepted_edges, validation, day_rises, fuzz |
| C129 | 7. Advisories | (example block) || probe accepted_edges, validation, day_rises, fuzz |
| C130 | 7. Advisories | (example block) || probe accepted_edges, validation, day_rises, fuzz |
| C131 | 7. Advisories | An advisory already flagged is `409 already_exploited`. || probe accepted_edges, validation, day_rises, fuzz |
| C132 | 7. Advisories | `GET /advisories/{advisory_id}` || probe accepted_edges, validation, day_rises, fuzz |
| C133 | 7. Advisories | (ops) returns `{"advisory": {...}}`. || probe accepted_edges, validation, day_rises, fuzz |
| C134 | 8. Deployments and scans | (example block) || probe scans, reset_replaces, validation |
| C135 | 8. Deployments and scans | The list replaces everything the deployment runs; an empty list means it runs nothing. || probe scans, reset_replaces, validation |
| C136 | 8. Deployments and scans | package listed twice is `422 validation_failed`. || probe scans, reset_replaces, validation |
| C137 | 8. Deployments and scans | A package and version that have not been || probe scans, reset_replaces, validation |
| C138 | 8. Deployments and scans | released is `409 unknown_release`. || probe scans, reset_replaces, validation |
| C139 | 8. Deployments and scans | (example block) || probe scans, reset_replaces, validation |
| C140 | 8. Deployments and scans | `packages` is in package order. || probe scans, reset_replaces, validation |
| C141 | 8. Deployments and scans | `last_scan_day` is `null` before the first scan. || probe scans, reset_replaces, validation |
| C142 | 8. Deployments and scans | (example block) || probe changes, lifecycle, fuzz |
| C143 | 8. Deployments and scans | A change carries `day` and at least one of `criticality` and `windows`, each as in §4. || probe changes, lifecycle, fuzz |
| C144 | 8. Deployments and scans | From || probe changes, lifecycle, fuzz |
| C145 | 8. Deployments and scans | the change's `day` on, the deployment has the new values: its record, its weights (§11) and || probe changes, lifecycle, fuzz |
| C146 | 8. Deployments and scans | the plans asked for after the change (§10) use them. || probe changes, lifecycle, fuzz |
| C147 | 8. Deployments and scans | A change does not move the fix-by day || probe changes, lifecycle, fuzz |
| C148 | 8. Deployments and scans | of an exposure already open. || probe changes, lifecycle, fuzz |
| C149 | 8. Deployments and scans | The scanner reports a deployment on the first day it sees a change in what it runs. || n/a: describes the scanner, not the service |
| C150 | 8. Deployments and scans | What || n/a: describes the scanner, not the service |
| C151 | 8. Deployments and scans | runs changes when a team carries out an upgrade from a plan, and when a team deploys on its || n/a: describes the scanner, not the service |
| C152 | 8. Deployments and scans | own. || n/a: describes the scanner, not the service |
| C153 | 9. Exposures | An exposure is one deployment exposed to one advisory (§1, rule 2). || probe lifecycle, fuzz |
| C154 | 9. Exposures | It opens on the day || probe lifecycle, fuzz |
| C155 | 9. Exposures | rule 2 starts to hold, through a scan or through the advisory's publication, and closes on || probe lifecycle, fuzz |
| C156 | 9. Exposures | the day it stops holding. || probe lifecycle, fuzz |
| C157 | 9. Exposures | An exposure that closes and later holds again is a new exposure. || probe lifecycle, fuzz |
| C158 | 9. Exposures | (example block) || probe lifecycle, fuzz |
| C159 | 9. Exposures | `version` is the version the deployment runs. || probe lifecycle, fuzz |
| C160 | 9. Exposures | `fix_by = opened_day + 7` for `severity` 90 or more, `+ 30` for 70 to 89, `+ 90` for 40 to || probe lifecycle, fuzz |
| C161 | 9. Exposures | 69 and `+ 180` below 40. || probe lifecycle, fuzz |
| C162 | 9. Exposures | `exploited` is true once the advisory has an `exploited_day`. || probe lifecycle, fuzz |
| C163 | 9. Exposures | `overdue` is true when the highest accepted `day` is greater than `fix_by`. || probe lifecycle, fuzz |
| C164 | 9. Exposures | `GET /exposures` returns `{"exposures": [...], "has_more": bool}`: the open exposures in || probe paging, team_view, fuzz |
| C165 | 9. Exposures | `deployment_id` order, then `advisory_id`. || probe paging, team_view, fuzz |
| C166 | 9. Exposures | A team sees only its own deployments' exposures; || probe paging, team_view, fuzz |
| C167 | 9. Exposures | ops sees all. || probe paging, team_view, fuzz |
| C168 | 9. Exposures | Optional query parameters: || probe paging, team_view, fuzz |
| C169 | 9. Exposures | `deployment_id` (only that deployment's), `limit` || probe paging, team_view, fuzz |
| C170 | 9. Exposures | (1 to 500, default 100) and `after` (`<deployment_id>/<advisory_id>`: the list continues || probe paging, team_view, fuzz |
| C171 | 9. Exposures | with the exposures that sort after it). || probe paging, team_view, fuzz |
| C172 | 9. Exposures | A `deployment_id` that is unknown, or is another || probe paging, team_view, fuzz |
| C173 | 9. Exposures | team's to a team, is `404 not_found`. || probe paging, team_view, fuzz |
| C174 | 9. Exposures | A `limit` outside its range or an `after` that is not || probe paging, team_view, fuzz |
| C175 | 9. Exposures | two ids joined by `/` is `422 validation_failed`. || probe paging, team_view, fuzz |
| C176 | 10. Plans | (example block) || probe plans, plan_fleets, concurrent, changes |
| C177 | 10. Plans | `slots` is an integer from 0 to 1,000. || probe plans, plan_fleets, concurrent, changes |
| C178 | 10. Plans | The plan follows rules 3 and 4 of §1. || probe plans, plan_fleets, concurrent, changes |
| C179 | 10. Plans | There is one || probe plans, plan_fleets, concurrent, changes |
| C180 | 10. Plans | plan per day: asking for a plan for a day that already has one is `409 already_planned`. || probe plans, plan_fleets, concurrent, changes |
| C181 | 10. Plans | An upgrade closes an exposure when the advisory's ranges do not contain the upgrade's || probe plans, plan_fleets, concurrent, changes |
| C182 | 10. Plans | version. || probe plans, plan_fleets, concurrent, changes |
| C183 | 10. Plans | A plan changes nothing a deployment runs (§1, rule 1). || probe plans, plan_fleets, concurrent, changes |
| C184 | 10. Plans | Each deployment's team || n/a: describes the teams; plan_fleets plays it |
| C185 | 10. Plans | carries out the plan's upgrades for it on the plan's day, and the scanner reports the || n/a: describes the teams; plan_fleets plays it |
| C186 | 10. Plans | result (§8). || n/a: describes the teams; plan_fleets plays it |
| C187 | 11. Risk and the quarter's loss | An open exposure's **weight** on day `d` is || probe lifecycle, changes, fuzz |
| C188 | 11. Risk and the quarter's loss | (example block) || probe lifecycle, changes, fuzz |
| C189 | 11. Risk and the quarter's loss | with the criticality the deployment has on day `d` (§8). || probe lifecycle, changes, fuzz |
| C190 | 11. Risk and the quarter's loss | `GET /summary` (ops) returns the fleet as of the highest accepted `day`: || probe lifecycle, changes, fuzz |
| C191 | 11. Risk and the quarter's loss | (example block) || probe lifecycle, changes, fuzz |
| C192 | 11. Risk and the quarter's loss | `exploited_open` counts open exposures whose `exploited` is true. || probe lifecycle, changes, fuzz |
| C193 | 11. Risk and the quarter's loss | `risk` is the sum of the || probe lifecycle, changes, fuzz |
| C194 | 11. Risk and the quarter's loss | weights of the open exposures on that day. || probe lifecycle, changes, fuzz |
| C195 | 11. Risk and the quarter's loss | A quarter's **loss** is the sum, over its days, of the weights of the exposures that hold || estimator: factory/checks/estimate.py |
| C196 | 11. Risk and the quarter's loss | once that day's plan has been carried out. || estimator: factory/checks/estimate.py |
| C197 | 12. Retries | `POST /releases`, `POST /advisories`, `POST /advisories/{id}/exploited`, || probe retries, validation, tokens, restart, concurrent |
| C198 | 12. Retries | `POST /deployments/{id}/scans`, `POST /deployments/{id}/changes`, `POST /tokens` and || probe retries, validation, tokens, restart, concurrent |
| C199 | 12. Retries | `POST /plans` require an `Idempotency-Key` header of 1 to 200 characters; a missing or || probe retries, validation, tokens, restart, concurrent |
| C200 | 12. Retries | invalid one is `422 validation_failed`. || probe retries, validation, tokens, restart, concurrent |
| C201 | 12. Retries | Keys are scoped to the caller, not to its token: a caller keeps its keys when it gets a new || probe retries, validation, tokens, restart, concurrent |
| C202 | 12. Retries | token. || probe retries, validation, tokens, restart, concurrent |
| C203 | 12. Retries | Repeating a request with the same key and the same body returns the first response || probe retries, validation, tokens, restart, concurrent |
| C204 | 12. Retries | again, status and body, and changes nothing: no second release, advisory, scan, change or || probe retries, validation, tokens, restart, concurrent |
| C205 | 12. Retries | plan. || probe retries, validation, tokens, restart, concurrent |
| C206 | 12. Retries | That includes a first response that was a refusal. || probe retries, validation, tokens, restart, concurrent |
| C207 | 12. Retries | The same key with a different body || probe retries, validation, tokens, restart, concurrent |
| C208 | 12. Retries | or on a different path is `409 idempotency_key_reuse`. || probe retries, validation, tokens, restart, concurrent |
| C209 | 12. Retries | A repeat is recognised before the || probe retries, validation, tokens, restart, concurrent |
| C210 | 12. Retries | `stale_time` check, so a retry of an earlier request still returns its response. || probe retries, validation, tokens, restart, concurrent |
| C211 | 12. Retries | A repeat is recognised after a restart of the container (§2). || probe retries, validation, tokens, restart, concurrent |
| C212 | 13. State transfer | `GET /_test/export` returns a JSON document from which `POST /_test/import` restores the || probe transfer, restart, fuzz |
| C213 | 13. State transfer | service: the teams, deployments and tokens of the reset, every release, advisory, scan, || probe transfer, restart, fuzz |
| C214 | 13. State transfer | change, new token, exposure and plan, the highest accepted `day`, and the completed || probe transfer, restart, fuzz |
| C215 | 13. State transfer | responses of §12. || probe transfer, restart, fuzz |
| C216 | 13. State transfer | A successful import returns `204`. || probe transfer, restart, fuzz |
| C217 | 13. State transfer | After an import, the service behaves as || probe transfer, restart, fuzz |
| C218 | 13. State transfer | the exporting one would have. || probe transfer, restart, fuzz |
| C219 | 13. State transfer | The format of the document is the service's own. || probe transfer, restart, fuzz |
| C220 | 13. State transfer | An import of || probe transfer, restart, fuzz |
| C221 | 13. State transfer | a document the service did not produce is `422 validation_failed` and changes nothing. || probe transfer, restart, fuzz |
| C222 | 14. A starting policy | The following policy satisfies this document. || n/a: a starting point, not a requirement |
| C223 | 14. A starting policy | It is a starting point, not a requirement. || n/a: a starting point, not a requirement |
| C224 | 14. A starting policy | For a plan, list each open exposure on a deployment whose windows include the plan's day || n/a: a starting point, not a requirement |
| C225 | 14. A starting policy | and which some released version newer than the one the deployment runs would close. || n/a: a starting point, not a requirement |
| C226 | 14. A starting policy | Rank || n/a: a starting point, not a requirement |
| C227 | 14. A starting policy | them by weight on that day, highest first; on a tie, the lower `deployment_id`, then the || n/a: a starting point, not a requirement |
| C228 | 14. A starting policy | lower `advisory_id`. || n/a: a starting point, not a requirement |
| C229 | 14. A starting policy | Take them in order: if the plan has no upgrade yet for that || n/a: a starting point, not a requirement |
| C230 | 14. A starting policy | deployment and package, add one to the oldest released version newer than the one the || n/a: a starting point, not a requirement |
| C231 | 14. A starting policy | deployment runs that lies outside every range of that advisory. || n/a: a starting point, not a requirement |
| C232 | 14. A starting policy | Stop when the plan has || n/a: a starting point, not a requirement |
| C233 | 14. A starting policy | `slots` upgrades or the list ends. || n/a: a starting point, not a requirement |
| C234 | 14. A starting policy | How well a quarter went is its loss (§11). || estimator: factory/checks/estimate.py |
| C235 | 14. A starting policy | A service that plans better than this policy ends || estimator: factory/checks/estimate.py |
| C236 | 14. A starting policy | the same quarter with a lower one. || estimator: factory/checks/estimate.py |
