# TestHub — Centralized Test Automation Platform

TestHub lets QA teams manage, run, schedule and analyse **Playwright** UI tests and **Postman/Newman** API tests from one web application: upload a spec file or a whole project ZIP, import Postman collections, combine both into suites, run them in isolated sandboxes, watch logs live, and get reports and analytics from real results.

- Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Database / ER diagram: [docs/DATABASE.md](docs/DATABASE.md)
- Security & sandbox: [docs/SECURITY.md](docs/SECURITY.md)
- Progress: [TODO.md](TODO.md)

## Quick start (Docker)

Requirements: Docker Desktop / Docker Engine 24+ with Compose v2, ~8 GB free disk (the Playwright image is large).

```bash
cp .env.example .env            # change the secrets for anything but local use
docker compose up -d --build    # builds api/worker/web/demo + runner images, migrates and seeds the DB
```

| URL | What |
|---|---|
| http://localhost:5173 | TestHub web app |
| http://localhost:3000/api/docs | Swagger / OpenAPI |
| http://localhost:3000/api/v1/health | API health |
| http://localhost:4000 | Demo app used by the sample tests (`admin@demo.local` / `demo123`) |

The backend container runs `prisma migrate deploy` and the seed on start. The seed always syncs roles/permissions and creates demo data only when the database has no users.

### Demo accounts

Password for all: `Passw0rd!` (`SEED_PASSWORD`).

| Email | Role |
|---|---|
| admin@testhub.local | Admin |
| pm@testhub.local | Project Manager |
| tester1@testhub.local, tester2@testhub.local | Tester |
| viewer@testhub.local | Viewer |

### Seed data

- Projects **CRM** and **HR Management**, each with Development, Staging and a protected **Production** environment (`BASE_URL=http://demo:4000`, `PASSWORD` stored as an encrypted secret).
- CRM repository `e2e` imported from `samples/playwright-project` (page objects, fixtures, helpers, test data). It contains an **intentionally failing test** (`tests/forms/validation.spec.ts › Intentionally failed test`). Tests are discovered by the worker in a sandbox on first start.
- HR repository with the single-file example `samples/login.spec.ts`.
- Postman collection **User API** (folders, pre-request/test scripts, variable chaining; *Health* has an intentionally failing assertion) plus `users.csv` iteration data.
- Suites **Smoke Test** and **Regression Test** mixing UI and API steps.
- Schedule **Daily Health Check** `0 9 * * *` Europe/Istanbul.

## Local development

Start Docker and install dependencies with `pnpm install` on the first checkout. Then run:

```bash
pnpm run dev
```

This creates `.env` from `.env.example` if needed, starts the Docker infrastructure, applies pending migrations, seeds the database, and launches the API, worker, and web app in watch mode. Open http://localhost:5173 for the web app or http://localhost:3000/api/docs for the API.

Local development uses a separate PostgreSQL database on `127.0.0.1:15432` (`DEV_POSTGRES_PORT`). If the Docker quick-start stack is running, stop it with `docker compose stop` before switching to free the shared app and infrastructure ports. `Ctrl+C` stops the local app processes. To stop the development containers, run `docker compose -f docker-compose.yml -f docker-compose.dev.yml stop`.

## OpenAPI, performance and recorder

Use **Swagger / OpenAPI** to import a URL or document and build an API test case. **Performance** creates a load test from HTTP requests, OpenAPI operations or Postman collections. **Recorder** opens a remote Chromium session and saves generated Playwright files to a project repository.

For Recorder and Playwright browser runs, add the target to the project's **Allowed hosts** field. This field accepts individual hostnames, HTTP(S) URLs and patterns such as `*.example.org`. URL imports and other execution sandboxes use `EGRESS_ALLOWLIST` for their outbound traffic. The seeded projects already allow the `demo` service. Set `RECORDER_SERVICE_TOKEN` and `RECORDER_TOKEN_SECRET` in an existing `.env` before starting Recorder. New local setups inherit development values from `.env.example`.

## Commands

| Command | Description |
|---|---|
| `pnpm build` | Build all packages and apps |
| `pnpm typecheck` | TypeScript in every workspace package |
| `pnpm lint` | ESLint (typescript-eslint, react-hooks) |
| `pnpm test` | Unit tests (node:test for packages/controller, Jest for the API) |
| `pnpm db:migrate` | Apply migrations (`prisma migrate deploy`) |
| `pnpm db:migrate:dev` | Create a new migration |
| `pnpm db:seed` | Seed roles/permissions (+ demo data on an empty DB) |

## Main features

- **Auth & RBAC** — JWT in HttpOnly cookies, refresh-token rotation with reuse detection, session list/revoke, Admin / Project Manager / Tester / Viewer, per-project role override, permissions editable by admins, all enforced by the API; audit log.
- **Playwright** — single-file or ZIP upload (structure, page objects, fixtures, helpers preserved; ZIP Slip/bomb protection); test discovery with `playwright test --list` in a sandbox; 3-panel Test Explorer (tree with folders/files/tests, Monaco editor, details); file versions, diff, restore; rename/move (drag & drop)/copy/delete/download; tags and descriptions; per-test history.
- **Run configuration** — environment, browser (Chromium/Firefox/WebKit/all), headless/headed (Xvfb), parallel/sequential, workers, retries, timeouts, screenshot/video/trace policy, base URL; protected environments require typed confirmation.
- **Postman** — collection v2.1 import and re-import as new versions, request tree with method colours, request detail (URL, headers, body, scripts), run collection / folder / single request(s) keeping collection- and folder-level scripts and variables, dependency warnings, iteration data, environment import.
- **Suites** — UI + API steps, drag-and-drop ordering, dependencies, sequential/parallel, stop on failure, retry failed steps, versioned.
- **Live monitor** — Socket.IO live log terminal (virtualised, filter, download), progress, current test, counters; reconnect resumes from the last log sequence number; cancel.
- **Results & reports** — per-test steps, errors with code snippet, retries/attempts, screenshots, video, Playwright trace viewer, Postman request/response and assertions; HTML/PDF/JSON/CSV/JUnit export; failed-only report; run comparison; rerun and rerun-failed.
- **History & scheduling** — server-side paginated/sorted/filtered history; cron schedules with timezone, next-run preview, overlap policy (skip/queue/allow), notifications.
- **Operations** — queue monitor, workers with heartbeat/CPU/memory, global concurrency and per-worker concurrency settings, retention; in-app notifications; analytics (trends, flaky tests, failing/slow tests, browser/environment comparison, API response times).
- **UX** — dark theme by default with light theme, command palette (⌘K / Ctrl+K), keyboard shortcuts (`g d/p/t/a/s/e/l/h/r`, `r` quick run, `[` sidebar), accessible status icons + labels, skeleton/empty/error states.

## Verification status

Be aware of what has and has not been verified. See [TODO.md](TODO.md) for the per-item list.

Verified on the development machine:
- `pnpm typecheck` and `pnpm lint` pass for all packages; `apps/web` production build (`vite build`) succeeds.
- Unit tests: shared-types, shared-config, runner-controller (node:test) and API Jest suites (ZIP safety, execution planner, suite DAG validation, cron, report formatters) pass.
- The initial Prisma migration was generated and applied to PostgreSQL 16, and the seed ran successfully twice (idempotent), producing the users, projects, protected environments, encrypted secrets, repositories, collection and suites listed above.
- The demo app answers health, login and users requests.

Verified on the running compose stack (Docker 28.5):
- Migration + seed on container start; sandbox discovery found 10 + 4 tests.
- Playwright run in the sandbox: 9 passed, intentional failure reported as ASSERTION with retry, screenshot/video/trace artifacts served, trace viewer reachable; cancel and rerun-failed work.
- Newman collection run: request/response and assertions stored; secrets masked in logs, details and reports.
- Smoke suite (UI + API steps) passed; a cron schedule fired; report downloads in every format; RBAC denials (Viewer run, Tester on Production/workers).
- Dashboard and execution detail checked in a browser.

**Not yet verified:** timeout handling, flaky detection, Firefox/WebKit and headed runs, Postman iterations, QUEUE overlap policy, browser reconnect catch-up, frontend E2E suite, backend integration tests. See TODO.md.
