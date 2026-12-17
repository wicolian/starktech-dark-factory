# Feature map

| What a user can do | Module | Owner |
|---|---|---|
| Compare versions and test ranges in each ecosystem | `src/versions/` (one file per ecosystem, `index.ts`) | designer |
| Know which top-level packages bring a vulnerable one in | `src/via.ts` | designer |
| See the fleet, filter it and refresh it in the browser | `src/dashboard/` | designer |
| Get a clear refusal for a malformed request | `src/wire.ts`, `src/errors.ts` | designer |
| Rely on every answer after a crash | `src/journal.ts` | builder |
| Build and start the service | `Dockerfile`, `RUN.md`, `package.json` | builder |
| Sign in as feed, scanner, team or ops; replace tokens | `src/auth.ts` | builder |
| Publish releases and advisories, amend and withdraw them, flag exploits (also late), yank releases | `src/packages.ts` | builder |
| Know which exposures were open at any moment, also after a late scan | `src/exposures.ts`, `src/history.ts` | builder |
| Accept the risk of an exposure until a day | `src/acceptances.ts` | designer |
| Report scans, change and freeze deployments | `src/state.ts` | builder |
| Read deployments, advisories, exposures and the summary, on an earlier day and as known on an earlier day | `src/state.ts`, `src/views.ts` | builder |
| Have each write checked, recorded and applied as one step | `src/service.ts`, `src/writes.ts` | builder |
| Retry safely | `src/idempotency.ts` | builder |
| Move the state to another instance, or take over a service of stage 1, 2 or 3 | `src/transfer.ts`, `src/replay.ts` | designer |
| Reach all of it over HTTP | `src/http.ts`, `src/server.ts` | builder |
| Get the day's patch plan, with shared slots, yanks, freezes, accepted risk and upgrades that may fail | `src/planner/` | optimizer |
| Get only upgrades that keep every requirement of the deployment working, also as a set | `src/planner/requirements.ts`, `src/planner/sets.ts`, `src/planner/baseline.ts` | designer |

Requests flow: `http` reads the token and path, `wire` validates the body, `idempotency` finds
repeats, `state` applies the change, `journal` makes it durable, then the answer is sent.
`planner-input` turns the state into the plain input of `planner`, and its plan back into ids and versions.

## Dashboard

- **Who opens it:** a person in operations, at the start of the day, often on a phone.
- **The job:** see how exposed the fleet is today, and which exposures are exploited or late.
- **When it worked:** the first lines give the day, how many exposures are exploited, how many are
  overdue, out of how many, and the risk. The list below gives each exposure and when it is due.

`GET /dashboard` is one page without outside files. It reads `GET /summary`, then the first 50 of
`GET /exposures`, as any other caller of the API would.

| State | What the person sees | Named elements |
|---|---|---|
| Not opened yet | The token field and what the page will show; nothing of the fleet | none of the fleet |
| Reading for the first time | "Reading the fleet" | none of the fleet |
| Reading again (refresh or filter) | The last values, dimmed, until new ones replace them all at once | none on the old values |
| Open | Day, counts, risk, and the exposures in the order of the API | `summary-*`, `exposure-*` |
| A package that others bring in | "brought in by api, worker" under its name; nothing when it is there for itself | none; `-package` holds only ecosystem and name |
| An accepted risk | "risk accepted until day 40" under the fix-by day, in place of the days left or late; the state without colour | `-state` stays `exploited` or `open`; `-due` holds only the day |
| More than 50 exposures | "First 50 of 212", and the filter to narrow them | as above |
| Nothing open | Why the list is empty | `exposures` without rows |
| Filter without a match | Which ecosystem has none, and a button to show every ecosystem | `exposures` without rows |
| Changed since the last read | The earlier value under each number that changed | `summary-*` hold only the new value |
| Empty, unknown or replaced token | What to enter; nothing of the fleet | `dashboard-error` |
| Known token of another caller | That only the ops token opens the fleet; nothing of the fleet | `dashboard-error` |
| Service does not answer | That the fleet could not be read and what to do; nothing of the fleet | not `dashboard-error`, which is about tokens |

Rules that shape it:

- The list keeps the order the requirements give (deployment, then advisory), so the page does not
  rank. Words and colour mark what is exploited or late. An accepted risk asks for nothing today, so
  it has the words but no colour.
- The chosen ecosystem is in the address (`?ecosystem=heron`) and survives a reload. The token stays
  in the open page only, so a reload asks for it again.
- A refresh uses the token that opened the fleet, also when the field was edited since.
- Only the newest read may show its answer.
