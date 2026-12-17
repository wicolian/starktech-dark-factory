| # | Section | Clause | Proof |
|---|---|---|---|
| C1 | Exposure — Stage 2: ecosystems and the dashboard | The stage-1 requirements continue to apply, with the changes below. |  |
| C2 | Exposure — Stage 2: ecosystems and the dashboard | Numbered section |  |
| C3 | Exposure — Stage 2: ecosystems and the dashboard | references such as §3 and §9 refer to `stage-1.md`. |  |
| C4 | Exposure — Stage 2: ecosystems and the dashboard | This stage has six parts. |  |
| C5 | Exposure — Stage 2: ecosystems and the dashboard | Packages now come from several ecosystems, each with its own way |  |
| C6 | Exposure — Stage 2: ecosystems and the dashboard | of writing and ordering versions. |  |
| C7 | Exposure — Stage 2: ecosystems and the dashboard | Upgrades of one package to one version share a slot. |  |
| C8 | Exposure — Stage 2: ecosystems and the dashboard | feed can yank a release, and a deployment can be frozen. |  |
| C9 | Exposure — Stage 2: ecosystems and the dashboard | The service can take over the state |  |
| C10 | Exposure — Stage 2: ecosystems and the dashboard | of a stage-1 service. |  |
| C11 | Exposure — Stage 2: ecosystems and the dashboard | And operations gets a dashboard in the browser. |  |
| C12 | Ecosystems | Every package belongs to an **ecosystem**: |  |
| C13 | Ecosystems | `plain`, `wren`, `heron` or `crane`. |  |
| C14 | Ecosystems | A package is |  |
| C15 | Ecosystems | its ecosystem and its name together: |  |
| C16 | Ecosystems | `libz` in `wren` and `libz` in `crane` are two packages, |  |
| C17 | Ecosystems | each with its own releases and advisories. |  |
| C18 | Ecosystems | A deployment may run both. |  |
| C19 | Ecosystems | A release, an advisory and each entry of a scan's `packages` may carry `"ecosystem"`. |  |
| C20 | Ecosystems | Without |  |
| C21 | Ecosystems | it, the package is in `plain`. |  |
| C22 | Ecosystems | Any other value is `422 validation_failed`. |  |
| C23 | Ecosystems | Wherever §1-§14 |  |
| C24 | Ecosystems | speak of a package, they mean a package in its ecosystem. |  |
| C25 | Ecosystems | Every record that names a package carries its ecosystem beside it: |  |
| C26 | Ecosystems | (example block) |  |
| C27 | Ecosystems | A deployment's `packages` are in order of ecosystem name, then package name, each compared |  |
| C28 | Ecosystems | as a string (§3). |  |
| C29 | Ecosystems | `GET /exposures` takes one more optional query parameter, `ecosystem`: only the exposures of |  |
| C30 | Ecosystems | packages in that ecosystem. |  |
| C31 | Ecosystems | Any other value is `422 validation_failed`. |  |
| C32 | Versions | Each ecosystem has its own version text and its own order, below. |  |
| C33 | Versions | Where a version is |  |
| C34 | Versions | expected (a release, a range, a scan), text that is not a version of the package's |  |
| C35 | Versions | ecosystem, or is longer than 64 characters, is `422 validation_failed`. |  |
| C36 | Versions | A range's bounds are |  |
| C37 | Versions | in its advisory's ecosystem. |  |
| C38 | Versions | Two versions are **the same version** when neither is older than the other, even when they |  |
| C39 | Versions | are written differently. |  |
| C40 | Versions | Every rule that compares versions uses this order, and every rule |  |
| C41 | Versions | about a released version means the same version, not the same text. |  |
| C42 | Versions | Records keep a version as the request that gave it wrote it: a release as released, ranges |  |
| C43 | Versions | as published, a deployment's `packages` and an exposure's `version` as the latest scan wrote |  |
| C44 | Versions | them, and an upgrade as the plan wrote it. |  |
| C45 | Versions | Below, a **number** is a non-negative integer written in decimal with at most 9 digits and no |  |
| C46 | Versions | leading zero (`0` itself is allowed). |  |
| C47 | Versions | Strings compare character by character as in §3. |  |
| C48 | plain | As §3: |  |
| C49 | plain | `MAJOR.MINOR.PATCH`, three numbers separated by dots, compared component by |  |
| C50 | plain | component. |  |
| C51 | wren | `MAJOR.MINOR.PATCH`, optionally followed by `-` and a pre-release, optionally followed by `+` |  |
| C52 | wren | and build metadata: |  |
| C53 | wren | `1.4.0`, `1.4.0-rc.2`, `1.4.0+exp.7`, `1.4.0-rc.2+exp.7`. |  |
| C54 | wren | `MAJOR`, `MINOR` and `PATCH` are numbers. |  |
| C55 | wren | A pre-release and build metadata are each one or more identifiers separated by dots. |  |
| C56 | wren | identifier is one or more of the characters `0-9`, `A-Z`, `a-z` and `-`. |  |
| C57 | wren | A pre-release identifier made only of digits is numeric and must be a number. |  |
| C58 | wren | Any other |  |
| C59 | wren | identifier is alphanumeric. |  |
| C60 | wren | Two `wren` versions compare by these rules, in order: |  |
| C61 | wren | `MAJOR.MINOR.PATCH`, as in `plain`. |  |
| C62 | wren | A version without a pre-release is newer than one with a pre-release. |  |
| C63 | wren | Two pre-releases compare identifier by identifier from the left, at the first pair that |  |
| C64 | wren | differs: two numeric identifiers as numbers, two alphanumeric identifiers as strings, and |  |
| C65 | wren | a numeric identifier is newer than an alphanumeric one. |  |
| C66 | wren | A pre-release whose identifiers |  |
| C67 | wren | are all equal to the first identifiers of a longer one is older than it. |  |
| C68 | wren | Build metadata is ignored. |  |
| C69 | heron | An optional epoch and `!`, then a release, then at most one suffix: |  |
| C70 | heron | `2.0`, `1.4.2`, `1!0.3`, |  |
| C71 | heron | `2.0rc1`, `2.0.post3`, `3.1.dev0`. |  |
| C72 | heron | The epoch is a number. |  |
| C73 | heron | A version without one has epoch 0. |  |
| C74 | heron | The release is one to five numbers separated by dots. |  |
| C75 | heron | The suffix is one of `a`, `b` or `rc` followed by a number, or `.post` or `.dev` followed |  |
| C76 | heron | by a number. |  |
| C77 | heron | Nothing else may follow the release. |  |
| C78 | heron | Two `heron` versions compare by these rules, in order: |  |
| C79 | heron | The epoch, as a number. |  |
| C80 | heron | The release, component by component as numbers, the shorter one taken as followed by |  |
| C81 | heron | zeros. |  |
| C82 | heron | The suffix: |  |
| C83 | heron | `.dev` is older than `a`, which is older than `b`, then `rc`, then no suffix, |  |
| C84 | heron | then `.post`. |  |
| C85 | heron | Two suffixes of the same kind, by their number. |  |
| C86 | crane | An optional epoch and `:`, then an upstream part, then optionally `-` and a revision: |  |
| C87 | crane | `1.2`, `1.2-3`, `2:0.9~rc1-1`, `1.10+dfsg.1`. |  |
| C88 | crane | The epoch is a number. |  |
| C89 | crane | A version without one has epoch 0. |  |
| C90 | crane | The upstream part starts with a digit. |  |
| C91 | crane | The upstream part and the revision are each one or |  |
| C92 | crane | more of the characters `0-9`, `A-Z`, `a-z`, `.`, `+` and `~`. |  |
| C93 | crane | A run of digits in either is |  |
| C94 | crane | at most 9 digits long and may have leading zeros. |  |
| C95 | crane | A version without a revision has revision `0`. |  |
| C96 | crane | Two `crane` versions compare by the epoch, as a number, then the upstream parts, then the |  |
| C97 | crane | revisions. |  |
| C98 | crane | Two parts compare by splitting each, from the left, into alternating runs: a run |  |
| C99 | crane | of characters that are not digits (perhaps empty), then a run of digits (perhaps empty), and |  |
| C100 | crane | so on to the end. |  |
| C101 | crane | Runs compare in turn, at the first pair that differs: |  |
| C102 | crane | Two digit runs compare as numbers; an empty run is 0. |  |
| C103 | crane | Two non-digit runs compare character by character. |  |
| C104 | crane | In this order, `~` is older than the |  |
| C105 | crane | end of a run, which is older than any letter; letters are older than `.`, which is older |  |
| C106 | crane | than `+`. |  |
| C107 | crane | Letters compare as strings. |  |
| C108 | Plans | In a plan, the upgrades of one `wren`, `heron` or `crane` package to the same version take |  |
| C109 | Plans | one slot together, on however many deployments. |  |
| C110 | Plans | Each upgrade of a `plain` package takes a |  |
| C111 | Plans | slot of its own. |  |
| C112 | Plans | Rules 3 and 4 of §1 count slots, not upgrades: |  |
| C113 | Plans | … A plan's upgrades take at most `slots` slots, with at most one upgrade per deployment |  |
| C114 | Plans | and package. |  |
| C115 | Plans | A plan's upgrades take fewer than `slots` slots only when no further upgrade allowed by 3 |  |
| C116 | Plans | would close an open exposure. |  |
| C117 | Plans | Upgrades of `heron libz` to `2.0` on `d1`, `d2` and `d3` take one slot; an upgrade of |  |
| C118 | Plans | `heron libz` to `2.1` on `d4` takes a second, and one of `crane libz` to `2.0` a third. |  |
| C119 | Yanked releases | (example block) |  |
| C120 | Yanked releases | The feed yanks a release that should no longer be installed. |  |
| C121 | Yanked releases | `ecosystem` is optional, as |  |
| C122 | Yanked releases | for a release; |  |
| C123 | Yanked releases | `version` names a released version, and the answer names that release as it |  |
| C124 | Yanked releases | was released. |  |
| C125 | Yanked releases | A version that has not been released is `409 unknown_release`; a release |  |
| C126 | Yanked releases | already yanked is `409 already_yanked`. |  |
| C127 | Yanked releases | A yank takes an `Idempotency-Key` as in §12. |  |
| C128 | Yanked releases | From the yank on, no plan upgrades to the yanked release: rule 3 of §1 allows only released |  |
| C129 | Yanked releases | versions that are not yanked. |  |
| C130 | Yanked releases | A scan may still report a yanked release. |  |
| C131 | Freezes | (example block) |  |
| C132 | Freezes | `from` is a day, at least `day`; |  |
| C133 | Freezes | `until` is a day, at least `from`. |  |
| C134 | Freezes | An unknown deployment, or |  |
| C135 | Freezes | another team's to a team, is `404 not_found`. |  |
| C136 | Freezes | A freeze takes an `Idempotency-Key` as in §12. |  |
| C137 | Freezes | A deployment is frozen on every day from `from` to `until` of each of its freezes. |  |
| C138 | Freezes | On a day |  |
| C139 | Freezes | it is frozen, a plan has no upgrade of it, whatever its windows (rule 3 of §1). |  |
| C140 | Upgrades | `POST /_test/import` also accepts a document exported by the stage-1 service. |  |
| C141 | Upgrades | Every package |  |
| C142 | Upgrades | in it is in `plain`, and the quarter continues from where the export left it. |  |
| C143 | Upgrades | A response |  |
| C144 | Upgrades | completed before the export is repeated exactly as it was. |  |
| C145 | Dashboard | `GET /dashboard` serves a page for the operations team and needs no token. |  |
| C146 | Dashboard | It is served by |  |
| C147 | Dashboard | the service itself and loads nothing from any other host. |  |
| C148 | Dashboard | Server-side and client-side rendering are both |  |
| C149 | Dashboard | permitted. |  |
| C150 | Dashboard | The page must expose the `data-testid` attributes below. |  |
| C151 | Dashboard | Additional elements are permitted |  |
| C152 | Dashboard | and the visual design is the team's choice. |  |
| C153 | Dashboard | / `data-testid` / Element / |  |
| C154 | Dashboard | / `dashboard-token` / Text input for the ops token / |  |
| C155 | Dashboard | / `dashboard-open` / Button. Reads the fleet with the token in `dashboard-token` and shows it / |  |
| C156 | Dashboard | / `dashboard-refresh` / Button. Reads the fleet again, keeping the token and the ecosystem filter / |  |
| C157 | Dashboard | / `dashboard-error` / Visible, with a message, when the token is not the ops token. No part of the fleet is shown with it. Absent or hidden otherwise / |  |
| C158 | Dashboard | / `summary-day`, `summary-open-exposures`, `summary-overdue`, `summary-exploited-open`, `summary-risk` / The five fields of `GET /summary`, each as a plain decimal integer / |  |
| C159 | Dashboard | / `exposures-ecosystem` / `select` with five options, whose values are the empty string (every ecosystem) and the four ecosystems. Choosing one shows the matching exposures / |  |
| C160 | Dashboard | / `exposures` / Container. Its children are the exposure rows: the first 50 exposures of `GET /exposures` in the chosen ecosystem, in that order / |  |
| C161 | Dashboard | / `exposure-{deployment_id}/{advisory_id}` / One exposure's row / |  |
| C162 | Dashboard | / `exposure-{deployment_id}/{advisory_id}-package` / The ecosystem and the package, as `heron libz` / |  |
| C163 | Dashboard | / `exposure-{deployment_id}/{advisory_id}-version` / The exposure's `version` / |  |
| C164 | Dashboard | / `exposure-{deployment_id}/{advisory_id}-due` / The exposure's `fix_by`, as a plain decimal integer / |  |
| C165 | Dashboard | / `exposure-{deployment_id}/{advisory_id}-state` / `exploited` when the exposure is exploited, else `overdue` when it is overdue, else `open` / |  |
| C166 | Dashboard | Before `dashboard-open` succeeds, no `summary-*` or `exposure-*` element is visible. |  |
| C167 | A starting policy | The policy of §14 applies, with every package in its ecosystem, every version compared in |  |
| C168 | A starting policy | that ecosystem's order, slots counted as in "Plans", no deployment frozen on the plan's day |  |
| C169 | A starting policy | and no yanked release. |  |
| C170 | A starting policy | The version an upgrade moves to is the oldest that closes the |  |
| C171 | A starting policy | exposure and leaves the plan's upgrades taking at most `slots` slots; an exposure that no such version closes is passed over, and the walk goes on to the |  |
| C172 | A starting policy | end of the list. |  |
| C173 | A starting policy | The upgrade it adds names the release as it was released. |  |
