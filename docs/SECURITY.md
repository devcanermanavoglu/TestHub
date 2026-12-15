# TestHub — Security

## Threat model

Uploaded Playwright projects, `playwright.config.*` files and Postman pre-request/test scripts are **untrusted code**. A malicious user with `tests:write` must not be able to read other projects' data, reach the database/Redis/API internals, steal secrets of other environments, or take over the host.

## Rules enforced

1. **User code never runs in the API or worker process.** The API only stores and parses files (ZIP extraction, Postman JSON parsing). Discovery and execution happen only in sandbox containers.
2. **No uploaded dependency is installed, and no package script is run.** `node_modules` from uploads is dropped. Sandboxes link `/work/node_modules` to the runner image's fixed allowlist (`@playwright/test`, `@faker-js/faker`, `dotenv`). Other imports produce a dependency warning at upload time and fail at run time as `TEST_CODE` errors.
3. **Only `runner-controller` has the Docker socket.** It accepts a small JSON spec (image name from a fixed set, run id matching `^[a-z0-9][a-z0-9-]{7,63}$`, mode) over HTTP with a bearer token, and builds the `docker run` arguments itself (`infrastructure/runners/controller/src/sandbox.ts`, unit-tested). The worker cannot pass arbitrary Docker flags.

## Sandbox container

```
docker run --rm --user=1000:1000 --read-only --cap-drop=ALL --security-opt=no-new-privileges
  --pids-limit=$SANDBOX_PIDS --memory=$SANDBOX_MEMORY_MB --memory-swap=<same> --cpus=$SANDBOX_CPUS
  --shm-size=… --tmpfs=/tmp:rw,nosuid,nodev,size=512m
  --network=testhub_sandbox --env=HOME=/tmp --env-file=<0600 file>
  --mount type=volume,src=testhub_workspaces,dst=/work,volume-subpath=<runId>
```

- Non-root user, all capabilities dropped, no privilege escalation, read-only root filesystem, writable `/tmp` (tmpfs) and the run's own workspace only.
- CPU, memory (no swap), PID and execution-time limits. The worker kills the container at the execution timeout.
- **Network**: `testhub_sandbox` is an `internal: true` Docker network: no route to the internet and no access to postgres/redis/backend (those are on `testhub_default`). Outbound HTTP(S) goes through `egress-proxy`. The standard listener uses `EGRESS_ALLOWLIST`. Playwright browser runs can also use public destinations from their project's allowlist with a signed, expiring credential. The demo app is attached to the sandbox network for the samples.
- **Workspace isolation**: each run mounts only its own volume subpath. Results and artifacts are read by the worker through `safeWorkspaceFile` (lstat + realpath containment), so a test cannot make the worker read `/etc/passwd` via a symlink.
- No Docker socket, no host mounts, no access to other runs.

## Uploads

- ZIP Slip: absolute paths, `..`, drive letters, backslashes and symlink entries are rejected; paths are normalised.
- ZIP bomb: entry count, per-file and total uncompressed size, compression ratio and actually streamed bytes are capped.
- File-type allowlist; upload size limit (`MAX_UPLOAD_MB`); `node_modules`, `.git`, build output and OS junk are skipped.

## Secrets

- Values of variables marked *secret* are stored only as AES-256-GCM ciphertext (`v1:iv:tag:data`, key `ENCRYPTION_KEY`) in `EnvironmentVariable.encryptedValue`; `value` is NULL.
- The API never returns them (`value: null, hasValue: true`). Editing a secret without a new value keeps the stored ciphertext. Converting secret → plain requires a new value.
- They are decrypted only by the worker, written to a 0600 env file for one run, and deleted afterwards.
- Every log line, error message, request/response body and report field is passed through `maskSecrets` (exact values + sensitive keys like `password`, `token`, `authorization`) before it is stored or sent.
- Pino logs redact cookies/authorization headers/password fields.

## Authentication & sessions

- Argon2id password hashes. Login is rate-limited (throttler).
- Short-lived JWT access token in an HttpOnly `th_access` cookie; refresh token in an HttpOnly, `SameSite=Strict` `th_refresh` cookie scoped to `/api/v1/auth`.
- Refresh tokens are `sessionId.secret`; only a hash of the secret is stored. Every refresh **rotates** the secret; presenting an old secret revokes the whole session (reuse detection).
- Every authenticated request re-checks that the session is live and the user active, so deactivating a user or revoking a session takes effect immediately.
- Changing a password revokes all other sessions.

## Authorization

- Permissions are stored per role (`Role` ↔ `Permission`) and can be edited by admins. A `ProjectMember` may have a different role inside one project.
- A global guard enforces `@RequirePermissions`; project-scoped services call `AccessService.assertProject(user, projectId, permission)`.
- Non-members get **404** (not 403) for project resources, so IDs cannot be probed.
- Protected environments additionally need `executions:run-protected` and an explicit `confirmProtected: true` (the UI asks the user to type the environment name).

## Advanced modules

- OpenAPI URL imports verify every redirect against the project allowlist and the configured egress proxy. Specification references resolve within the document. Runs that include requests which modify data require explicit confirmation.
- k6 accepts the structured builder model. Each step has a fixed HTTP(S) authority from the project allowlist. The generated script disables redirects. The API checks peak users, duration and concurrency. The sandbox sets CPU, memory, request rate and runtime limits.
- Recorder sessions require project write permission and are bound to their owner. The backend authenticates to the browser service with a service token and an HMAC scoped to the session and its expiry. The per-session proxy checks the project's allowed hosts before signing a short-lived grant for the destination hostname and port. For destinations outside the infrastructure allowlist, `egress-proxy` verifies the grant and connects to a public address from its DNS lookup.
- Recorder capture parameterizes password fields and discards their literal values. The browser service keeps frames in memory and the API serves them to the session owner. Set both recorder secrets independently for deployment.

## Web

- `helmet` security headers; CORS restricted to `CORS_ORIGIN` with credentials.
- Artifacts are served inline only for safe types (PNG/JPEG/GIF/WebP, WebM, text/plain) with `nosniff`; everything else (HTML, SVG, ZIP) is a download, so test output can never run script in the TestHub origin.
- The HTML report is a download and carries a restrictive CSP.
- CSV exports neutralise formula injection (`=`, `+`, `-`, `@` prefixes).
- Global `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`) and zod schemas for complex bodies.

## Audit log

Logins (success and failure), session revocations, user/role/permission changes, project/environment/variable changes (never values), uploads, edits, deletes, execution start/cancel/rerun, schedule changes and setting changes are written to `AuditLog` with user, IP and user agent.

## Hardening further (recommended for multi-tenant production)

Docker containers share the host kernel. For hostile multi-tenant use, run sandboxes with a stronger isolation runtime:
- **gVisor** (`--runtime=runsc`) — user-space kernel, easiest drop-in for the controller,
- **Kata Containers** or **Firecracker** microVMs — hardware virtualisation per run,
- or dedicated, disposable runner hosts/VMs per tenant.

Also: rootless Docker for the controller host, seccomp/AppArmor profiles, image signing, a secrets manager (Vault/KMS) for `ENCRYPTION_KEY`, TLS between services, and `COOKIE_SECURE=true` behind HTTPS.
