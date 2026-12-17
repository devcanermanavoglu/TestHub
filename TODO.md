# TestHub — TODO

Legend: `[~]` implemented, not yet verified end-to-end · `[ ]` not done. Finished items are removed (see git history).

## Phase 2 – Auth & RBAC
- [~] Login / logout / refresh rotation with reuse detection / sessions / change password — login verified via API and browser; rotation/reuse not exercised
- [~] Roles & permissions (DB-backed, editable), project member role override, 404 for non-members — verified: Viewer cannot run (403), Tester gets 403 on workers and on protected Production
- [~] Users admin (create, edit, deactivate, role), roles matrix, audit log page
- [ ] Integration tests against a running API (auth, RBAC matrix)

## Phase 3 – Playwright management
- [~] Single-file and ZIP import, repository revisions, file versions, diff, restore
- [~] Test Explorer: tree, search/filters, Monaco editing, rename/move/drag & drop/copy/delete/download, tags, history

## Phase 4 – Execution engine
- [~] Worker: claim/idempotency, workspace snapshot, generated config, result parsing, artifacts, retries vs infra errors, cancel, timeouts
- [~] Run configuration modal, protected-environment confirmation
- [ ] Not yet verified: timeout, flaky detection, firefox/webkit, headed via Xvfb

## Phase 5 – Postman
- [~] Import / versions / request detail / data files / environment import / dependency warnings
- [ ] Not yet verified: iterations with data file, single-request dependency run

## Phase 6 – Suites, live monitor, schedules
- [~] Suite editor (dnd-kit), sequential/parallel, dependencies, stop on failure, retry
- [~] Socket.IO live log (snapshot + afterSeq resume), progress, live executions page
- [~] Schedules UI with preview, timezone, overlap policies, run now
- [ ] Not yet verified: QUEUE overlap, reconnect catch-up in browser

## Phase 7 – Reports, history, analytics
- [~] Report downloads (HTML/PDF/JSON/CSV/JUnit), compare runs, history table (server-side), analytics & dashboard (raw SQL)

## Phase 8 – Operations & hardening
- [~] Queue monitor, workers heartbeat page, settings (concurrency, retention), notifications (in-app provider)
- [ ] Frontend E2E tests (Playwright against the compose stack)
- [ ] Backend integration tests against Postgres + Redis
- [ ] Walk through acceptance criteria 1–28 on the running stack and record results here

## Known follow-ups
- `nestjs-pino` 4.4.1 declares a peer of pino ≤ 9 while pino 10 is installed; works in type checks, confirm at runtime.
- A project created after a user's socket connected is joined only on reconnect (live lists of that project refresh on the next page load).
- Stronger sandbox isolation (gVisor/Kata/Firecracker) recommended for hostile multi-tenant use — see SECURITY.md.


# AI Test Studio (branch `feat/ai-testing`)

Done: AI Test Studio page (`/ai-tests`): pick test types (smoke, positive, negative, boundary, security, business, contract)
and up to 20 endpoints of an OpenAPI source; generation runs on the API as a Redis job (7 days), sends an
"AI tests ready" notification, drafts are reviewed and saved as OpenAPI test cases. GLM-5.3 primary,
DeepSeek-v4.1-flash fallback (busy / error / no answer in 60 s; a failing model is skipped for 5 min).

## Next: AI smoke automation (flow tests)
Goal: the AI builds a runnable smoke flow per resource, not only single requests.
- [ ] Flow planner: send the AI the endpoints of a tag/resource; it returns an ordered chain, e.g.
      `POST /pet` → extract `$.id` as `petId` → `GET /pet/{{petId}}` → `PUT /pet` → `DELETE /pet/{{petId}}`
- [ ] Map each step to an ApiTestCaseInput with `extractions` (JSONPath → variable) and assertions
      (status, key fields, response time); later steps use `{{var}}` from earlier ones
- [ ] Auth step first when the spec is secured: login endpoint → extract token → `Authorization: Bearer {{accessToken}}`;
      credentials come from the selected environment, never from the AI
- [ ] Review UI in AI Test Studio: the flow as numbered steps with arrows and the variables each step passes on;
      destructive steps (DELETE, state changes) marked and only allowed on records the flow created itself
- [ ] Save into the Postman collection as ordered requests (keeps the drag-drop order and run-order numbers)
- [ ] Optional: attach the saved flow to a Test Suite / Scheduled Test so smoke runs on a schedule
- [ ] Safety stays: nothing runs without approval; requests only to project Allowed hosts; protected environments need confirmation

## Open questions / follow-ups
- [ ] Jobs run inside the API process: an API restart drops a running job (shown as "Interrupted" after 20 min).
      Move to the worker queue (BullMQ) if this matters.
- [ ] `reasoning_effort: low` not yet confirmed on GLM-5.3 (was busy); fallback covers it if GLM rejects it
- [ ] Saving AI tests and running them from Swagger/OpenAPI recompiles the Postman collection and can overwrite manual Postman edits
- [ ] Rotate the Evren API keys that were pasted into chat
