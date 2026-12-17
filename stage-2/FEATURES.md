# Feature map

| What a user can do | Module | Owner |
|---|---|---|
| Compare versions, test ranges | `src/version.ts` | designer |
| Get a clear refusal for a malformed request | `src/wire.ts`, `src/errors.ts` | designer |
| Rely on every answer after a crash | `src/journal.ts` | designer |
| Build and start the service | `Dockerfile`, `RUN.md`, `package.json` | designer |
| Sign in as feed, scanner, team or ops; replace tokens | `src/auth.ts` | builder |
| Publish releases and advisories, flag exploits, report scans, change deployments | `src/state.ts` | builder |
| Read deployments, advisories, exposures and the summary | `src/state.ts` | builder |
| Have each write checked, recorded and applied as one step | `src/service.ts` | builder |
| Retry safely | `src/idempotency.ts` | builder |
| Move the state to another instance | `src/transfer.ts` | builder |
| Reach all of it over HTTP | `src/http.ts`, `src/server.ts` | builder |
| Get the day's patch plan | `src/planner/` | optimizer |

Requests flow: `http` reads the token and path, `wire` validates the body, `idempotency` finds
repeats, `state` applies the change, `journal` makes it durable, then the answer is sent.
`state` calls `planner` with a plain input and stores the plan it returns.
