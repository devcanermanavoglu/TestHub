# TestHub — TODO

Legend: `[x]` done and verified as described · `[~]` implemented, not yet verified end-to-end · `[ ]` not done

## Phase 1 – Infrastructure
- [x] Monorepo (pnpm workspace: apps/web, api, worker, demo; packages/database, shared-types, shared-config, ui)
- [x] Docker Compose (postgres, redis, backend, worker, runner-controller, egress-proxy, runner images, demo, frontend) — `docker compose up -d --build` runs, all services healthy
- [x] Prisma schema (all required models)
- [x] Initial migration generated and applied (`20261215084515_init`) on PostgreSQL 16
- [x] Seed: roles/permissions, 5 users, 2 projects, Dev/Staging/protected Production, encrypted secrets, Playwright + Postman samples, Smoke/Regression suites, schedule — ran twice, idempotent
- [x] NestJS API skeleton (config validation, pino logging, correlation id, Swagger, health, exception filter, validation pipe)
- [x] React app + shared UI components + app shell (sidebar, header, breadcrumb, command palette, theme) — typecheck + production build pass

## Phase 2 – Auth & RBAC
- [~] Login / logout / refresh rotation with reuse detection / sessions / change password — login verified via API and browser; rotation/reuse not exercised
- [~] Roles & permissions (DB-backed, editable), project member role override, 404 for non-members — verified: Viewer cannot run (403), Tester gets 403 on workers and on protected Production
- [~] Users admin (create, edit, deactivate, role), roles matrix, audit log page
- [ ] Integration tests against a running API (auth, RBAC matrix)

## Phase 3 – Playwright management
- [x] ZIP extraction safety (unit tests: ZIP Slip, bomb, symlinks, node_modules skipped)
- [~] Single-file and ZIP import, repository revisions, file versions, diff, restore
- [x] Sandbox discovery with `playwright test --list` (10 + 4 tests discovered on first start)
- [~] Test Explorer: tree, search/filters, Monaco editing, rename/move/drag & drop/copy/delete/download, tags, history
- [x] Discovery + run in the real Playwright image (sandbox user/workspace permissions OK)

## Phase 4 – Execution engine
- [x] Execution planner (unit tests), suite DAG validation (unit tests), sandbox `docker run` args (unit tests)
- [~] Worker: claim/idempotency, workspace snapshot, generated config, result parsing, artifacts, retries vs infra errors, cancel, timeouts
- [~] Run configuration modal, protected-environment confirmation
- [x] Real runs verified: pass/fail (intentional failure → ASSERTION, retry 1), cancel (sandbox container removed), rerun-failed (only the failed test)
- [ ] Not yet verified: timeout, flaky detection, firefox/webkit, headed via Xvfb

## Phase 5 – Postman
- [x] Collection helpers (unit tests: flatten, dependency inference, pruning keeps ancestor scripts)
- [~] Import / versions / request detail / data files / environment import / dependency warnings
- [x] Newman collection run verified: 8 passed + intentional failure, request/response stored, secrets masked in logs/details/HTML report (incl. JSON bodies)
- [ ] Not yet verified: iterations with data file, single-request dependency run

## Phase 6 – Suites, live monitor, schedules
- [~] Suite editor (dnd-kit), sequential/parallel, dependencies, stop on failure, retry
- [~] Socket.IO live log (snapshot + afterSeq resume), progress, live executions page
- [x] Cron helpers (unit tests)
- [~] Schedules UI with preview, timezone, overlap policies, run now
- [x] Schedule firing verified (`* * * * *` → SCHEDULE execution), run-now verified
- [x] Suite with UI + API steps verified (Smoke Test passed)
- [ ] Not yet verified: QUEUE overlap, reconnect catch-up in browser

## Phase 7 – Reports, history, analytics
- [x] Report formatters (unit tests: CSV injection guard, JUnit, HTML escaping)
- [~] Report downloads (HTML/PDF/JSON/CSV/JUnit), compare runs, history table (server-side), analytics & dashboard (raw SQL)
- [x] Report exports return 200 for HTML/PDF/JSON/CSV/JUnit; compare 200; dashboard charts render real data in browser

## Phase 8 – Operations & hardening
- [~] Queue monitor, workers heartbeat page, settings (concurrency, retention), notifications (in-app provider)
- [x] Docs: README, ARCHITECTURE, DATABASE, SECURITY
- [x] `pnpm lint` and `pnpm typecheck` clean
- [x] Build all Docker images and run `docker compose up -d --build`
- [ ] Frontend E2E tests (Playwright against the compose stack)
- [ ] Backend integration tests against Postgres + Redis
- [ ] Walk through acceptance criteria 1–28 on the running stack and record results here

## Known follow-ups
- `nestjs-pino` 4.4.1 declares a peer of pino ≤ 9 while pino 10 is installed; works in type checks, confirm at runtime.
- A project created after a user's socket connected is joined only on reconnect (live lists of that project refresh on the next page load).
- Stronger sandbox isolation (gVisor/Kata/Firecracker) recommended for hostile multi-tenant use — see SECURITY.md.

# Advanced modules (Swagger/OpenAPI, k6, Recorder)

## Shared models and OpenAPI backend
- [x] DB migration `20261215092605_advanced_modules` (additive only): OpenApiSource/Version/ApiEndpoint/ApiTestCase/OpenApiSyncHistory, PerformanceTest/Version/MetricBucket/Summary, Recording/RecordingVersion/RecordingSession, `Project.allowedHosts`, `ExecutionKind.K6`
- [x] shared-types `openapi.ts` / `openapi-spec.ts`: Swagger 2.0 + OpenAPI 3.0/3.1 normalization, schema-based data generator (example → default → enum → format → constraints → faker), test generator (positive/negative/boundary/response/business), assertion builder with AND/OR, JSONPath extraction/chaining, compile to Postman v2.1, sync diff — 6 unit tests (the compiled script is executed)
- [x] shared-types `k6.ts`: builder model, limits, templates per test type, script generator, OpenAPI/Postman → k6 step conversion with warnings — unit tested (generated script is syntax-checked)
- [x] shared-types `recording.ts`: step model, locator rendering, code generation (single spec / Page Object Model / reusable steps), parameters (env/manual/faker/csv/json data loop) — unit tested (generated TS is syntax-checked)
- [x] API `openapi` module: preview, import (URL with Swagger UI detection, file/paste as text), endpoints, test case CRUD/reorder, generate drafts, run (compiles into a Postman collection and reuses the Newman executor; mutating requests need explicit confirmation), export (postman/json/openapi), sync with diff + apply/reject (test cases never rewritten)
- [x] Server-side URL fetches go only to project allowlisted hosts, via the egress proxy (`OUTBOUND_PROXY`), with redirect re-checks and size/time limits; `$ref`s to external files/URLs are not followed
- [x] Demo app: products/cart API, `/api/openapi.json`, Swagger UI-style `/api/docs`

## Integration

- [x] Swagger import, API Explorer, request builder, test drafts, sync review, Test Data, project allowed hosts and collapsible navigation. Docker smoke imported from the Swagger page, generated and ran a Newman test, applied specification sync and generated sample data.
- [x] k6 runner, dedicated queue, builder, limits, live metrics, summary, reports and comparison. Docker smoke ran two authenticated demo product scenarios, persisted metric buckets and compared summaries.
- [x] Recorder browser service, authenticated sessions, remote input, locator scoring, visibility assertions, playback and repository export. Docker smoke opened remote Chromium, received frames, picked a visibility assertion and verified the generated spec in the repository tree.
- [x] Docker Compose services and nginx proxy rules, additive default allowlist migration for seeded demo projects, architecture/database/security documentation.
