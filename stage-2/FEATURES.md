# Feature map

| What a user can do | Module | Owner |
|---|---|---|
| Compare versions and test ranges in each ecosystem | `src/versions/` (one file per ecosystem, `index.ts`) | designer |
| See the fleet, filter it and refresh it in the browser | `src/dashboard/` | designer |
| Get a clear refusal for a malformed request | `src/wire.ts`, `src/errors.ts` | builder |
| Rely on every answer after a crash | `src/journal.ts` | builder |
| Build and start the service | `Dockerfile`, `RUN.md`, `package.json` | builder |
| Sign in as feed, scanner, team or ops; replace tokens | `src/auth.ts` | builder |
| Publish releases and advisories, flag exploits, yank releases, report scans, change and freeze deployments | `src/state.ts` | builder |
| Read deployments, advisories, exposures (also by ecosystem) and the summary | `src/state.ts` | builder |
| Have each write checked, recorded and applied as one step | `src/service.ts` | builder |
| Retry safely | `src/idempotency.ts` | builder |
| Move the state to another instance, or take over a stage 1 service | `src/transfer.ts` | builder |
| Reach all of it over HTTP | `src/http.ts`, `src/server.ts` | builder |
| Get the day's patch plan, with shared slots, yanks and freezes | `src/planner/` | optimizer |

Requests flow: `http` reads the token and path, `wire` validates the body, `idempotency` finds
repeats, `state` applies the change, `journal` makes it durable, then the answer is sent.
`state` calls `planner` with a plain input and stores the plan it returns.

## Dashboard

Designer fills this in before building: who opens it, the job they came to do, what they see
when it worked, and every state the screen can be in.
