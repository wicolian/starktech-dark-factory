| # | Section | Clause | Proof |
|---|---|---|---|
| C1 | Exposure — Stage 2: ecosystems and the dashboard | The stage-1 requirements continue to apply, with the changes below. | probes.py s1_*: every stage 1 probe, through a view that also requires the ecosystem on each record |
| C2 | Exposure — Stage 2: ecosystems and the dashboard | Numbered section | heading: proved by the clauses below |
| C3 | Exposure — Stage 2: ecosystems and the dashboard | references such as §3 and §9 refer to `stage-1.md`. | heading: proved by the clauses below |
| C4 | Exposure — Stage 2: ecosystems and the dashboard | This stage has six parts. | heading: proved by the clauses below |
| C5 | Exposure — Stage 2: ecosystems and the dashboard | Packages now come from several ecosystems, each with its own way | heading: proved by the clauses below |
| C6 | Exposure — Stage 2: ecosystems and the dashboard | of writing and ordering versions. | heading: proved by the clauses below |
| C7 | Exposure — Stage 2: ecosystems and the dashboard | Upgrades of one package to one version share a slot. | probes.py slots |
| C8 | Exposure — Stage 2: ecosystems and the dashboard | feed can yank a release, and a deployment can be frozen. | probes.py yanks, freezes |
| C9 | Exposure — Stage 2: ecosystems and the dashboard | The service can take over the state | probes.py stage1_import |
| C10 | Exposure — Stage 2: ecosystems and the dashboard | of a stage-1 service. | probes.py stage1_import |
| C11 | Exposure — Stage 2: ecosystems and the dashboard | And operations gets a dashboard in the browser. | dashboard.py opens |
| C12 | Ecosystems | Every package belongs to an **ecosystem**: | probes.py ecosystems |
| C13 | Ecosystems | `plain`, `wren`, `heron` or `crane`. | probes.py ecosystems |
| C14 | Ecosystems | A package is | probes.py ecosystems |
| C15 | Ecosystems | its ecosystem and its name together: | probes.py ecosystems |
| C16 | Ecosystems | `libz` in `wren` and `libz` in `crane` are two packages, | probes.py ecosystems |
| C17 | Ecosystems | each with its own releases and advisories. | probes.py ecosystems |
| C18 | Ecosystems | A deployment may run both. | probes.py ecosystems |
| C19 | Ecosystems | A release, an advisory and each entry of a scan's `packages` may carry `"ecosystem"`. | probes.py ecosystems |
| C20 | Ecosystems | Without | probes.py ecosystems |
| C21 | Ecosystems | it, the package is in `plain`. | probes.py ecosystems |
| C22 | Ecosystems | Any other value is `422 validation_failed`. | probes.py ecosystems |
| C23 | Ecosystems | Wherever §1-§14 | probes.py ecosystems, fuzz2 |
| C24 | Ecosystems | speak of a package, they mean a package in its ecosystem. | probes.py ecosystems, fuzz2 |
| C25 | Ecosystems | Every record that names a package carries its ecosystem beside it: | probes.py ecosystems |
| C26 | Ecosystems | (example block) | probes.py ecosystems |
| C27 | Ecosystems | A deployment's `packages` are in order of ecosystem name, then package name, each compared | probes.py ecosystems |
| C28 | Ecosystems | as a string (§3). | probes.py ecosystems |
| C29 | Ecosystems | `GET /exposures` takes one more optional query parameter, `ecosystem`: only the exposures of | probes.py eco_filter |
| C30 | Ecosystems | packages in that ecosystem. | probes.py eco_filter |
| C31 | Ecosystems | Any other value is `422 validation_failed`. | probes.py eco_filter |
| C32 | Versions | Each ecosystem has its own version text and its own order, below. | probes.py grammar, order_chains |
| C33 | Versions | Where a version is | probes.py grammar, order_chains |
| C34 | Versions | expected (a release, a range, a scan), text that is not a version of the package's | probes.py grammar, order_chains |
| C35 | Versions | ecosystem, or is longer than 64 characters, is `422 validation_failed`. | probes.py grammar, order_chains |
| C36 | Versions | A range's bounds are | probes.py grammar, order_chains (range ends) |
| C37 | Versions | in its advisory's ecosystem. | probes.py grammar, order_chains (range ends) |
| C38 | Versions | Two versions are **the same version** when neither is older than the other, even when they | probes.py same_version, order_chains, order_random |
| C39 | Versions | are written differently. | probes.py same_version, order_chains, order_random |
| C40 | Versions | Every rule that compares versions uses this order, and every rule | probes.py same_version, order_chains, order_random |
| C41 | Versions | about a released version means the same version, not the same text. | probes.py same_version, order_chains, order_random |
| C42 | Versions | Records keep a version as the request that gave it wrote it: a release as released, ranges | probes.py same_version, grammar, yanks |
| C43 | Versions | as published, a deployment's `packages` and an exposure's `version` as the latest scan wrote | probes.py same_version, grammar, yanks |
| C44 | Versions | them, and an upgrade as the plan wrote it. | probes.py same_version, grammar, yanks |
| C45 | Versions | Below, a **number** is a non-negative integer written in decimal with at most 9 digits and no | probes.py grammar, order_chains |
| C46 | Versions | leading zero (`0` itself is allowed). | probes.py grammar, order_chains |
| C47 | Versions | Strings compare character by character as in §3. | probes.py grammar, order_chains |
| C48 | plain | As §3: | probes.py grammar, order_chains, s1_validation |
| C49 | plain | `MAJOR.MINOR.PATCH`, three numbers separated by dots, compared component by | probes.py grammar, order_chains, s1_validation |
| C50 | plain | component. | probes.py grammar, order_chains, s1_validation |
| C51 | wren | `MAJOR.MINOR.PATCH`, optionally followed by `-` and a pre-release, optionally followed by `+` | probes.py grammar |
| C52 | wren | and build metadata: | probes.py grammar |
| C53 | wren | `1.4.0`, `1.4.0-rc.2`, `1.4.0+exp.7`, `1.4.0-rc.2+exp.7`. | probes.py grammar |
| C54 | wren | `MAJOR`, `MINOR` and `PATCH` are numbers. | probes.py grammar |
| C55 | wren | A pre-release and build metadata are each one or more identifiers separated by dots. | probes.py grammar |
| C56 | wren | identifier is one or more of the characters `0-9`, `A-Z`, `a-z` and `-`. | probes.py grammar |
| C57 | wren | A pre-release identifier made only of digits is numeric and must be a number. | probes.py grammar |
| C58 | wren | Any other | probes.py grammar |
| C59 | wren | identifier is alphanumeric. | probes.py grammar |
| C60 | wren | Two `wren` versions compare by these rules, in order: | probes.py order_chains, order_random |
| C61 | wren | `MAJOR.MINOR.PATCH`, as in `plain`. | probes.py order_chains, order_random |
| C62 | wren | A version without a pre-release is newer than one with a pre-release. | probes.py order_chains, order_random |
| C63 | wren | Two pre-releases compare identifier by identifier from the left, at the first pair that | probes.py order_chains, order_random |
| C64 | wren | differs: two numeric identifiers as numbers, two alphanumeric identifiers as strings, and | probes.py order_chains, order_random |
| C65 | wren | a numeric identifier is newer than an alphanumeric one. | probes.py order_chains, order_random |
| C66 | wren | A pre-release whose identifiers | probes.py order_chains, order_random |
| C67 | wren | are all equal to the first identifiers of a longer one is older than it. | probes.py order_chains, order_random |
| C68 | wren | Build metadata is ignored. | probes.py order_chains, order_random |
| C69 | heron | An optional epoch and `!`, then a release, then at most one suffix: | probes.py grammar |
| C70 | heron | `2.0`, `1.4.2`, `1!0.3`, | probes.py grammar |
| C71 | heron | `2.0rc1`, `2.0.post3`, `3.1.dev0`. | probes.py grammar |
| C72 | heron | The epoch is a number. | probes.py grammar |
| C73 | heron | A version without one has epoch 0. | probes.py order_chains |
| C74 | heron | The release is one to five numbers separated by dots. | probes.py grammar |
| C75 | heron | The suffix is one of `a`, `b` or `rc` followed by a number, or `.post` or `.dev` followed | probes.py grammar |
| C76 | heron | by a number. | probes.py grammar |
| C77 | heron | Nothing else may follow the release. | probes.py grammar |
| C78 | heron | Two `heron` versions compare by these rules, in order: | probes.py order_chains, order_random |
| C79 | heron | The epoch, as a number. | probes.py order_chains, order_random |
| C80 | heron | The release, component by component as numbers, the shorter one taken as followed by | probes.py order_chains, order_random |
| C81 | heron | zeros. | probes.py order_chains, order_random |
| C82 | heron | The suffix: | probes.py order_chains, order_random |
| C83 | heron | `.dev` is older than `a`, which is older than `b`, then `rc`, then no suffix, | probes.py order_chains, order_random |
| C84 | heron | then `.post`. | probes.py order_chains, order_random |
| C85 | heron | Two suffixes of the same kind, by their number. | probes.py order_chains, order_random |
| C86 | crane | An optional epoch and `:`, then an upstream part, then optionally `-` and a revision: | probes.py grammar |
| C87 | crane | `1.2`, `1.2-3`, `2:0.9~rc1-1`, `1.10+dfsg.1`. | probes.py grammar |
| C88 | crane | The epoch is a number. | probes.py grammar |
| C89 | crane | A version without one has epoch 0. | probes.py order_chains |
| C90 | crane | The upstream part starts with a digit. | probes.py grammar |
| C91 | crane | The upstream part and the revision are each one or | probes.py grammar |
| C92 | crane | more of the characters `0-9`, `A-Z`, `a-z`, `.`, `+` and `~`. | probes.py grammar |
| C93 | crane | A run of digits in either is | probes.py grammar |
| C94 | crane | at most 9 digits long and may have leading zeros. | probes.py grammar |
| C95 | crane | A version without a revision has revision `0`. | probes.py order_chains, order_random |
| C96 | crane | Two `crane` versions compare by the epoch, as a number, then the upstream parts, then the | probes.py order_chains, order_random |
| C97 | crane | revisions. | probes.py order_chains, order_random |
| C98 | crane | Two parts compare by splitting each, from the left, into alternating runs: a run | probes.py order_chains, order_random |
| C99 | crane | of characters that are not digits (perhaps empty), then a run of digits (perhaps empty), and | probes.py order_chains, order_random |
| C100 | crane | so on to the end. | probes.py order_chains, order_random |
| C101 | crane | Runs compare in turn, at the first pair that differs: | probes.py order_chains, order_random |
| C102 | crane | Two digit runs compare as numbers; an empty run is 0. | probes.py order_chains, order_random |
| C103 | crane | Two non-digit runs compare character by character. | probes.py order_chains, order_random |
| C104 | crane | In this order, `~` is older than the | probes.py order_chains, order_random |
| C105 | crane | end of a run, which is older than any letter; letters are older than `.`, which is older | probes.py order_chains, order_random |
| C106 | crane | than `+`. | probes.py order_chains, order_random |
| C107 | crane | Letters compare as strings. | probes.py order_chains, order_random |
| C108 | Plans | In a plan, the upgrades of one `wren`, `heron` or `crane` package to the same version take | probes.py slots, plan_fleets2, plans_follow |
| C109 | Plans | one slot together, on however many deployments. | probes.py slots, plan_fleets2, plans_follow |
| C110 | Plans | Each upgrade of a `plain` package takes a | probes.py slots, plan_fleets2, plans_follow |
| C111 | Plans | slot of its own. | probes.py slots, plan_fleets2, plans_follow |
| C112 | Plans | Rules 3 and 4 of §1 count slots, not upgrades: | probes.py slots, plan_fleets2, plans_follow |
| C113 | Plans | … A plan's upgrades take at most `slots` slots, with at most one upgrade per deployment | probes.py slots, plan_fleets2, plans_follow |
| C114 | Plans | and package. | probes.py slots, plan_fleets2, plans_follow |
| C115 | Plans | A plan's upgrades take fewer than `slots` slots only when no further upgrade allowed by 3 | probes.py slots, plan_fleets2, plans_follow |
| C116 | Plans | would close an open exposure. | probes.py slots, plan_fleets2, plans_follow |
| C117 | Plans | Upgrades of `heron libz` to `2.0` on `d1`, `d2` and `d3` take one slot; an upgrade of | probes.py slots, plan_fleets2, plans_follow |
| C118 | Plans | `heron libz` to `2.1` on `d4` takes a second, and one of `crane libz` to `2.0` a third. | probes.py slots, plan_fleets2, plans_follow |
| C119 | Yanked releases | (example block) | probes.py yanks, same_version |
| C120 | Yanked releases | The feed yanks a release that should no longer be installed. | probes.py yanks, same_version |
| C121 | Yanked releases | `ecosystem` is optional, as | probes.py yanks, same_version |
| C122 | Yanked releases | for a release; | probes.py yanks, same_version |
| C123 | Yanked releases | `version` names a released version, and the answer names that release as it | probes.py yanks, same_version |
| C124 | Yanked releases | was released. | probes.py yanks, same_version |
| C125 | Yanked releases | A version that has not been released is `409 unknown_release`; a release | probes.py yanks, new_endpoints |
| C126 | Yanked releases | already yanked is `409 already_yanked`. | probes.py yanks, new_endpoints |
| C127 | Yanked releases | A yank takes an `Idempotency-Key` as in §12. | probes.py yanks, retries_transfer, new_endpoints |
| C128 | Yanked releases | From the yank on, no plan upgrades to the yanked release: rule 3 of §1 allows only released | probes.py yanks, plan_fleets2, plans_follow, after a transfer retries_transfer |
| C129 | Yanked releases | versions that are not yanked. | probes.py yanks, plan_fleets2, plans_follow, after a transfer retries_transfer |
| C130 | Yanked releases | A scan may still report a yanked release. | probes.py yanks, same_version |
| C131 | Freezes | (example block) | probes.py freezes |
| C132 | Freezes | `from` is a day, at least `day`; | probes.py freezes |
| C133 | Freezes | `until` is a day, at least `from`. | probes.py freezes |
| C134 | Freezes | An unknown deployment, or | probes.py freezes |
| C135 | Freezes | another team's to a team, is `404 not_found`. | probes.py freezes |
| C136 | Freezes | A freeze takes an `Idempotency-Key` as in §12. | probes.py freezes, retries_transfer, new_endpoints |
| C137 | Freezes | A deployment is frozen on every day from `from` to `until` of each of its freezes. | probes.py freezes, plan_fleets2, plans_follow, freeze_transfer |
| C138 | Freezes | On a day | probes.py freezes, plan_fleets2, plans_follow, freeze_transfer |
| C139 | Freezes | it is frozen, a plan has no upgrade of it, whatever its windows (rule 3 of §1). | probes.py freezes, plan_fleets2, plans_follow, freeze_transfer |
| C140 | Upgrades | `POST /_test/import` also accepts a document exported by the stage-1 service. | probes.py stage1_import, stage1_fuzz (with --stage1 URL) |
| C141 | Upgrades | Every package | probes.py stage1_import, stage1_fuzz (with --stage1 URL) |
| C142 | Upgrades | in it is in `plain`, and the quarter continues from where the export left it. | probes.py stage1_import, stage1_fuzz (with --stage1 URL) |
| C143 | Upgrades | A response | probes.py stage1_import, stage1_fuzz (with --stage1 URL) |
| C144 | Upgrades | completed before the export is repeated exactly as it was. | probes.py stage1_import, stage1_fuzz (with --stage1 URL) |
| C145 | Dashboard | `GET /dashboard` serves a page for the operations team and needs no token. | dashboard.py before_open (no token, no other host), every probe's list of requests |
| C146 | Dashboard | It is served by | dashboard.py before_open (no token, no other host), every probe's list of requests |
| C147 | Dashboard | the service itself and loads nothing from any other host. | dashboard.py before_open (no token, no other host), every probe's list of requests |
| C148 | Dashboard | Server-side and client-side rendering are both | dashboard.py before_open (no token, no other host), every probe's list of requests |
| C149 | Dashboard | permitted. | dashboard.py before_open (no token, no other host), every probe's list of requests |
| C150 | Dashboard | The page must expose the `data-testid` attributes below. | dashboard.py opens, before_open |
| C151 | Dashboard | Additional elements are permitted | dashboard.py opens, before_open |
| C152 | Dashboard | and the visual design is the team's choice. | dashboard.py opens, before_open |
| C153 | Dashboard | / `data-testid` / Element / | dashboard.py opens |
| C154 | Dashboard | / `dashboard-token` / Text input for the ops token / | dashboard.py opens |
| C155 | Dashboard | / `dashboard-open` / Button. Reads the fleet with the token in `dashboard-token` and shows it / | dashboard.py opens |
| C156 | Dashboard | / `dashboard-refresh` / Button. Reads the fleet again, keeping the token and the ecosystem filter / | dashboard.py filter_and_refresh |
| C157 | Dashboard | / `dashboard-error` / Visible, with a message, when the token is not the ops token. No part of the fleet is shown with it. Absent or hidden otherwise / | dashboard.py refusals, late_answers |
| C158 | Dashboard | / `summary-day`, `summary-open-exposures`, `summary-overdue`, `summary-exploited-open`, `summary-risk` / The five fields of `GET /summary`, each as a plain decimal integer / | dashboard.py opens, filter_and_refresh |
| C159 | Dashboard | / `exposures-ecosystem` / `select` with five options, whose values are the empty string (every ecosystem) and the four ecosystems. Choosing one shows the matching exposures / | dashboard.py filter_and_refresh, opens (options) |
| C160 | Dashboard | / `exposures` / Container. Its children are the exposure rows: the first 50 exposures of `GET /exposures` in the chosen ecosystem, in that order / | dashboard.py fifty |
| C161 | Dashboard | / `exposure-{deployment_id}/{advisory_id}` / One exposure's row / | dashboard.py opens, narrow |
| C162 | Dashboard | / `exposure-{deployment_id}/{advisory_id}-package` / The ecosystem and the package, as `heron libz` / | dashboard.py opens, narrow |
| C163 | Dashboard | / `exposure-{deployment_id}/{advisory_id}-version` / The exposure's `version` / | dashboard.py opens, narrow |
| C164 | Dashboard | / `exposure-{deployment_id}/{advisory_id}-due` / The exposure's `fix_by`, as a plain decimal integer / | dashboard.py opens, narrow |
| C165 | Dashboard | / `exposure-{deployment_id}/{advisory_id}-state` / `exploited` when the exposure is exploited, else `overdue` when it is overdue, else `open` / | dashboard.py opens |
| C166 | Dashboard | Before `dashboard-open` succeeds, no `summary-*` or `exposure-*` element is visible. | dashboard.py before_open, refusals |
| C167 | A starting policy | The policy of §14 applies, with every package in its ecosystem, every version compared in | PLANNER=baseline gives the upgrades of model.py on random fleets: probes.py plan_fleets2 with --exact-baseline |
| C168 | A starting policy | that ecosystem's order, slots counted as in "Plans", no deployment frozen on the plan's day | PLANNER=baseline gives the upgrades of model.py on random fleets: probes.py plan_fleets2 with --exact-baseline |
| C169 | A starting policy | and no yanked release. | PLANNER=baseline gives the upgrades of model.py on random fleets: probes.py plan_fleets2 with --exact-baseline |
| C170 | A starting policy | The version an upgrade moves to is the oldest that closes the | PLANNER=baseline gives the upgrades of model.py on random fleets: probes.py plan_fleets2 with --exact-baseline |
| C171 | A starting policy | exposure and leaves the plan's upgrades taking at most `slots` slots; an exposure that no such version closes is passed over, and the walk goes on to the | PLANNER=baseline gives the upgrades of model.py on random fleets: probes.py plan_fleets2 with --exact-baseline |
| C172 | A starting policy | end of the list. | PLANNER=baseline gives the upgrades of model.py on random fleets: probes.py plan_fleets2 with --exact-baseline |
| C173 | A starting policy | The upgrade it adds names the release as it was released. | PLANNER=baseline gives the upgrades of model.py on random fleets: probes.py plan_fleets2 with --exact-baseline |
