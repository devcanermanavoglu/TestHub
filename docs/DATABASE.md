# TestHub — Database

PostgreSQL 16, schema in `packages/database/prisma/schema.prisma`, migrations in `packages/database/prisma/migrations` (initial migration `…_init`).
Binary content (test files, collections, data files, screenshots, videos, traces) is **not** stored in PostgreSQL; rows hold a `storageKey` into the storage driver.

## ER diagram

```mermaid
erDiagram
  Role ||--o{ User : has
  Role }o--o{ Permission : grants
  User ||--o{ Session : owns
  User ||--o{ ProjectMember : "is member"
  Project ||--o{ ProjectMember : has
  Role |o--o{ ProjectMember : "project role override"
  User ||--o{ Project : owns

  Project ||--o{ TestRepository : has
  TestRepository ||--o{ TestFile : contains
  TestFile ||--o{ TestFileVersion : "immutable versions"
  TestRepository ||--o{ TestCase : "discovered tests"
  TestFile ||--o{ TestCase : declares
  TestCase ||--o{ TestCaseVersion : history
  Tag }o--o{ TestFile : tags

  Project ||--o{ PostmanCollection : has
  PostmanCollection ||--o{ PostmanCollectionVersion : versions
  PostmanCollectionVersion ||--o{ PostmanRequest : "flattened items"
  PostmanCollection ||--o{ PostmanDataFile : "iteration data"

  Project ||--o{ Environment : has
  Environment ||--o{ EnvironmentVariable : has

  Project ||--o{ TestSuite : has
  TestSuite ||--o{ TestSuiteItem : steps
  TestSuiteItem |o--o{ TestSuiteItem : "dependsOn"
  TestSuite ||--o{ TestSuiteVersion : snapshots

  Project ||--o{ Execution : has
  Execution |o--o{ Execution : "parent / children (suite steps)"
  Execution ||--o{ ExecutionItem : results
  ExecutionItem ||--o{ ExecutionAttempt : retries
  ExecutionItem ||--o{ AssertionResult : assertions
  Execution ||--o{ ExecutionLog : "log lines (seq)"
  Execution ||--o{ Artifact : files
  ExecutionItem |o--o{ Artifact : files
  Schedule |o--o{ Execution : triggers
  TestSuite |o--o{ Execution : runs
  Environment |o--o{ Execution : "used by"

  Project ||--o{ Schedule : has
  User ||--o{ Notification : receives
  User |o--o{ AuditLog : performed
  Worker |o--o{ Execution : runs
```

## Tables

| Model | Purpose | Notes |
|---|---|---|
| `User` | Accounts | `passwordHash` (Argon2id), `isActive`, `notificationPrefs` JSON |
| `Session` | Refresh-token sessions | `refreshTokenHash`, rotation, `revokedAt` + `revokedReason`, IP, user agent |
| `Role`, `Permission` | RBAC | 4 seeded roles; permissions editable per role |
| `Project`, `ProjectMember` | Projects and membership | member can carry a project-level `roleId` override; soft delete `deletedAt` |
| `Tag` | Project tags on test files | unique per project |
| `TestRepository` | A versioned file tree | `revision` (monotonic), `discoveryStatus/Revision/Error`, `dependencyWarnings` |
| `TestFile` | Current path of a file/folder | `currentVersion`, `deletedAtRevision` (deletes are revisions, not row removals) |
| `TestFileVersion` | Immutable content version | `repoRevision`, `path` at that version, `sha256`, `storageKey` (`blobs/xx/<sha256>`) |
| `TestCase`, `TestCaseVersion` | Discovered tests | `titlePath`, `line`, `tags`, `lastStatus`, `lastRunAt` |
| `PostmanCollection`, `…Version`, `PostmanRequest` | Imported collections | every upload is a new version; requests flattened with `setsVariables`, `usesVariables`, `dependsOn` |
| `PostmanDataFile` | CSV/JSON iteration data | stored in storage |
| `Environment`, `EnvironmentVariable` | Variables per project | `isProtected`; secret values only in `encryptedValue` (AES-256-GCM) |
| `TestSuite`, `TestSuiteItem`, `TestSuiteVersion` | Suites | `mode` SEQUENTIAL/PARALLEL, `stopOnFailure`, `retryFailed`, items with JSON `target` and `dependsOnId`; each save snapshots a version |
| `Execution` | One run (or a parent of step runs) | `runNumber` (autoincrement), `kind`, `status`, `plan` + `config` JSON (immutable), `repoRevision` / `collectionVersionId`, counters, `failureCategory`, `cancelRequested`, `infraAttempts`, `workerId`, timestamps |
| `ExecutionItem` | One test / request result | `titlePath`, `file`, `line`, `projectName` (browser), `status`, `retries`, `isFlaky`, error + location, `details` JSON (request/response, stdout) |
| `ExecutionAttempt` | Each retry | `steps` JSON tree, error, stdout/stderr |
| `ExecutionLog` | Live/persisted log lines | `BigInt id`, unique `(executionId, seq)`; masked before insert |
| `AssertionResult` | Postman assertions | per iteration |
| `Artifact` | Screenshot/video/trace/other | `storageKey`, `contentType`, `size`, `attempt` |
| `Schedule` | Cron schedule | `cron`, `timezone`, `overlapPolicy` SKIP/QUEUE/ALLOW, `nextRunAt`, `lastExecutionId`, notifications |
| `Worker` | Worker heartbeat | CPU/memory, `runningJobs`, `lastHeartbeatAt` |
| `Notification` | In-app notifications | `readAt` |
| `AuditLog` | Audit trail | action, entity, project, metadata (no secrets), IP, user agent |
| `SystemSetting` | Key/value settings | concurrency, retention, default timeout, `performance.limits` |
| `OpenApiSource`, `OpenApiVersion`, `ApiEndpoint` | Versioned Swagger/OpenAPI catalog | specification documents are stored by content hash |
| `ApiTestCase`, `OpenApiSyncHistory` | Request definitions and synchronization decisions | assertions and extractions are JSON, approved sync preserves test cases |
| `PerformanceTest`, `PerformanceTestVersion` | k6 builder definitions | immutable config and generated script per version |
| `PerformanceMetricBucket`, `PerformanceSummary` | Time series and run aggregates | two-second buckets indexed by execution, one summary per run |
| `Recording`, `RecordingVersion`, `RecordingSession` | Recorder drafts, generated versions and session history | structured steps and parameters, file exports go through repository revisions |

The advanced-modules migration adds `Project.allowedHosts`. The follow-up migration enables the existing `demo` host for the two seeded demo projects when their allowlist is empty.

## Enums

- `ExecutionStatus`: PENDING, QUEUED, PREPARING, RUNNING, PASSED, FAILED, SKIPPED, CANCELLED, TIMEOUT, ERROR
- `ExecutionKind`: PLAYWRIGHT, POSTMAN, SUITE, K6
- `TriggerType`: MANUAL, SCHEDULE, RERUN, SUITE
- `SuiteMode`: SEQUENTIAL, PARALLEL
- `OverlapPolicy`: SKIP, QUEUE, ALLOW
- `DiscoveryStatus`: IDLE, PENDING, RUNNING, DONE, FAILED

## Reproducibility

A run of repository revision *R* materialises, for every file whose `deletedAtRevision` is null or > *R*, its latest version with `repoRevision ≤ R`. Because versions are immutable and blobs are content-addressed, re-running an old execution executes exactly the same code, and the execution detail page shows the file list and hashes (`GET /executions/:id/source`).

## Commands

```bash
pnpm db:migrate           # prisma migrate deploy (containers run this on start)
pnpm db:migrate:dev       # create a new migration during development
pnpm db:seed              # roles/permissions always; demo data only if there are no users
```
