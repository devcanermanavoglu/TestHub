# TestHub — Architecture

## Components

```
 Browser (React SPA)
   │  HTTPS: REST /api/v1/*, Socket.IO /socket.io, /trace-viewer
   ▼
 frontend (nginx :5173) ──proxy──► backend (NestJS :3000) ──► PostgreSQL (metadata, results, logs)
                                     │   │                   ──► Redis (BullMQ queues + pub/sub)
                                     │   └─► storage volume (test sources, collections, artifacts)
                                     │
                     BullMQ "executions" / "discovery" jobs
                                     ▼
                              worker (Node) ──HTTP+token──► runner-controller ──docker run──► sandbox containers
                                     │                        (only service with           (Playwright / Newman,
                                     │                         the Docker socket)            network: testhub_sandbox)
                                     └─ Redis pub/sub "testhub:execution-events" ──► backend ──► Socket.IO rooms
                                                                                     sandbox ──► egress-proxy ──► allow-listed hosts
```

| Service | Role | Has Docker socket | Runs user code |
|---|---|---|---|
| `frontend` | nginx serving the built SPA, proxies `/api`, `/socket.io`, `/trace-viewer` | no | no |
| `backend` | REST API, auth/RBAC, validation, planning, Socket.IO, schedules (BullMQ job schedulers), reports | no | **never** |
| `worker` | Claims execution jobs, prepares workspaces, calls runner-controller, parses results, stores artifacts | no | no |
| `runner-controller` | Tiny HTTP service: starts/kills sandbox containers with a fixed, hardened `docker run` argument list | yes | no |
| `runner-playwright` / `runner-newman` / `runner-k6` | Images only (built by compose, exit immediately) | — | yes, inside sandboxes |
| `egress-proxy` | HTTP(S) CONNECT proxy; the only way out of the internal `testhub_sandbox` network; host allowlist | no | no |
| `browser-sessions` | Runs disposable Chromium sessions and streams JPEG frames through the authenticated recorder API | no | Browser page scripts |
| `demo` | Small dependency-free web app + REST API used by the sample tests | no | no |

## Monorepo

```
apps/web          React 19 + Vite + Tailwind v4 + TanStack Query/Table + Zustand + Monaco + Recharts
apps/api          NestJS 11 (REST + Socket.IO + Swagger at /api/docs)
apps/worker       BullMQ workers (executions, discovery)
apps/demo         Demo system under test
packages/database Prisma schema, migrations, seed
packages/shared-types  zod schemas (run config, targets), enums, permissions, masking, Postman helpers
packages/shared-config env validation, AES-256-GCM SecretCipher, storage driver
packages/ui       shadcn/ui-style components (Radix primitives)
infrastructure/runners  controller (Docker launcher), Playwright + Newman runner images, egress proxy
```

## Execution flow

1. **Request** — `POST /api/v1/executions` with `{ projectId, target, environmentId, config }`.
   The API checks `executions:run` on the project (and `executions:run-protected` + `confirmProtected: true` for protected environments).
2. **Planning** — the API resolves the target into an *immutable plan*:
   - Playwright: repository id + **repository revision** + test locations (`path:line`), so later edits never change what a queued run executes.
   - Postman: **collection version id** + selected item ids + dependency warnings.
   - Suite / project / multi: a parent execution with one child per leaf step (DAG with `dependsOn`).
3. **Queue** — the execution row is created as `QUEUED` and a BullMQ job is added with `jobId = executionId` (idempotent: the same execution can never be queued twice).
4. **Claim** — a worker sets `QUEUED → PREPARING` with a conditional `updateMany`; if 0 rows change, another worker owns it and the job is dropped.
5. **Workspace** — the worker materialises the exact snapshot (blobs by sha256) into a per-run directory on the `workspaces` volume, writes a generated `testhub.config.ts` (reporter, outputDir, retries, workers, timeouts, browsers, screenshot/video/trace, baseURL, proxy) and a 0600 env file with decrypted variables.
6. **Sandbox** — the worker calls the runner-controller, which runs the runner image with the hardened argument list (see SECURITY.md). stdout/stderr stream back as NDJSON.
7. **Live events** — the runner reporter prints `::testhub::{json}` lines (begin, testBegin, testEnd, end). The worker turns them into progress, items, and masked log lines; each log line is written to `ExecutionLog` (monotonic `seq`) **then** published on Redis.
8. **Relay** — the API subscribes to the Redis channel and emits to Socket.IO rooms `execution:<id>`, `project:<id>`, `admins`, `user:<id>`.
   A client subscribing with `afterSeq` joins the room first, then receives every stored line after `afterSeq`; it de-duplicates by `seq`. Reconnects therefore never lose lines.
9. **Results** — `.testhub/results.json` is read through `safeWorkspaceFile` (no symlink escape), items/attempts/assertions are stored, artifacts are copied into storage, and the status is finalised.
10. **Notifications** — completion / failure / timeout notifications are sent through the provider abstraction (in-app provider implemented).

### Failure classes

| Outcome | Status | Retried by the queue? |
|---|---|---|
| Assertion failure | `FAILED` (`ASSERTION`) | no (Playwright `retries` handles per-test retries) |
| Test code cannot run (syntax error, missing import) | `ERROR` (`TEST_CODE`) | no |
| Timeout | `TIMEOUT` | no |
| Cancelled | `CANCELLED` | no |
| Infrastructure (controller unreachable, image missing, docker exit 125–127, worker crash) | back to `QUEUED`, then `ERROR` (`INFRASTRUCTURE`) after `INFRA_MAX_ATTEMPTS` | **yes**, exponential backoff |

A worker that dies mid-run leaves the job stalled; BullMQ hands it to another worker, which re-claims it from the stale worker id.

### Cancel

`POST /executions/:id/cancel` sets `cancelRequested`, removes a waiting job, and publishes on `testhub:cancel`. The worker owning the run kills the container through the controller and finalises it as `CANCELLED`.

### Schedules

Schedules are BullMQ job schedulers (`upsertJobScheduler` with cron pattern + timezone, default `Europe/Istanbul`). When a schedule fires, the API applies the overlap policy:
- `SKIP` — skip if a previous run of this schedule is still active (audit-logged),
- `QUEUE` — create the execution as `PENDING`; it is enqueued when the previous one finishes,
- `ALLOW` — run in parallel.

## OpenAPI, performance and recorder

OpenAPI preview and import normalize Swagger 2.0 and OpenAPI 3.x into a versioned operation catalog. The project allowlist and egress proxy govern URL import. Approved re-syncs attach a new specification version and preserve authored test cases. OpenAPI test runs compile to an immutable Postman collection version and use the Newman execution flow.

Performance tests pin an immutable builder version and a snapshot of the configured limits. The API sends them to the dedicated `k6-execution` queue. The worker runs k6 in its own sandbox image, stores two-second metric buckets and persists summaries. The Performance page polls buckets and compares completed runs by requests per second, failures and latency percentiles.

The recorder API binds sessions to a user and a project. Browser commands go to `browser-sessions` over REST and CDP screencast frames use an authenticated event stream. The recorder keeps the latest frame for slow clients and polls recorded steps separately. The service isolates each session in a browser process and limits it to 20 minutes. Step capture stays in memory during the session. The API generates Playwright sources and commits them through `RepositoryWriter` so repository revisions and test discovery follow the existing workflow.

## Test discovery

Uploading files commits a new **repository revision** (content-addressed, immutable `TestFileVersion` rows). Then a `discovery` job runs `playwright test --list --reporter=json` *inside a sandbox* (same isolation as runs) and reconciles `TestCase` rows (file, title path, line, tags). The UI shows discovery progress live.

## Data storage

- PostgreSQL: metadata, results, logs (`ExecutionLog`), audit log. **No binary artifacts.**
- Storage driver (`LocalStorage` on a Docker volume; S3 driver can implement the same interface): test file blobs `blobs/xx/<sha256>`, collection versions, data files, artifacts `artifacts/<executionId>/…`.
- Retention jobs delete logs/artifacts after the configured days.

## Real-time channels

| Event | Room | Payload |
|---|---|---|
| `execution:logs` | `execution:<id>` | `{ executionId, lines: LogLine[] }` |
| `execution:progress` | `execution:<id>` | counters + current test |
| `execution:status` | `execution:<id>` (and parent) | status, finished |
| `execution:item` | `execution:<id>` | finished test summary |
| `executions:activity` | `project:<id>`, `admins` | any status/progress change (lists refresh) |
| `discovery` | `project:<id>`, `admins` | discovery status |
| `notification` | `user:<id>` | in-app notification |
