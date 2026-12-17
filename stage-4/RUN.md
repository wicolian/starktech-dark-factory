# Exposure

Tracks what each deployment runs, which advisories it is exposed to, and which upgrades to make
each day. An HTTP API, and a dashboard for operations at `/dashboard`. Needs Docker; nothing else.

## Build and start

From this folder:

```sh
docker build -t exposure . && docker run -d --name exposure -e PORT=8080 -p 8080:8080 exposure
```

`PORT` is the port the service listens on inside the container. It is ready when this answers 200:

```sh
curl -i http://localhost:8080/health
```

Then load teams, deployments and tokens with `POST /_test/reset`.

## State

The service keeps its state in a journal in `/data` (set `DATA_DIR` to move it). It survives
stopping, killing and restarting the container. Removing the container deletes it; add
`-v exposure-data:/data` to `docker run` to keep it longer than the container.

## Take over from a stage 1, 2 or 3 service

With the old service on port 8081 and this one on 8080:

```sh
curl -s http://localhost:8081/_test/export | curl -i --data-binary @- http://localhost:8080/_test/import
```

It answers 204. The import replaces everything this service held. From the last day in the old
service's records on, everything works as before. For earlier days:

- Scans are refused, and `known` cannot name them.
- `as_of` reads as far back as a stage 3 service did, and none of them after taking over stage 1 or 2.

## Tests

With Node 24 or later, from this folder, without installing anything:

```sh
npm test                                        # unit tests
node test/stress.ts http://localhost:8080       # full data volume, 50 requests in flight; resets the service
```
