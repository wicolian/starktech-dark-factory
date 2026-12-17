# Exposure

Tracks what each deployment runs, which advisories it is exposed to, and which upgrades to make
each day. An HTTP API, and a dashboard for operations at `/dashboard`. Needs Docker; nothing else.

## Build and start

From this folder, `stage-4/`:

```sh
docker build -t exposure . && docker run -d --name exposure -e PORT=8080 -p 8080:8080 exposure
```

`PORT` is the port the service listens on inside the container. It is ready when this answers 200:

```sh
curl -i http://localhost:8080/health
```

Then load teams, deployments and tokens with `POST /_test/reset`. Or load sample data to look at; this
replaces everything the service holds, and the token for the dashboard is then `ops`:

```sh
python3 test/dashboard/seed.py http://localhost:8080
```

If Docker says that the name or the port is in use, an older container is still there.
`docker rm -f exposure` removes it, and its state with it unless that is in a volume.

## State

The service keeps its state in a journal in `/data` (set `DATA_DIR` to move it). It survives
stopping, killing and restarting the container. Removing the container deletes it; add
`-v exposure-data:/data` to `docker run` to keep it longer than the container.

## Take over from a stage 1, 2 or 3 service

With the old service still running on port 8080, start this one beside it on 8081 and hand the state over:

```sh
docker build -t exposure-4 .
docker run -d --name exposure-4 -e PORT=8080 -p 8081:8080 exposure-4
curl -sS --fail http://localhost:8080/_test/export | curl -i --data-binary @- http://localhost:8081/_test/import
```

The last command answers 204. The import replaces everything this service held; a document it refuses changes
nothing. From the last day in the old service's records on, everything works as before. For earlier days:

- Scans are refused, and `known` cannot name them.
- `as_of` reads as far back as the stage 3 service did. After a stage 1 or 2 service it cannot name them.

## Tests

With Node 24 or later, from this folder, without installing anything:

```sh
npm test                                        # unit tests
node test/stress.ts http://localhost:8080       # full data volume, 50 requests in flight; resets the service
```
