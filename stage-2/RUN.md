# Exposure

Tracks what each deployment runs, which advisories it is exposed to, and which upgrades to make
each day. HTTP API only. Needs Docker; nothing else.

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

## Tests

With Node 24 or later, from this folder, without installing anything:

```sh
npm test                                        # unit tests
node test/stress.ts http://localhost:8080       # full data volume, 50 requests in flight; resets the service
```
