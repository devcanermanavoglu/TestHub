-- AlterEnum
ALTER TYPE "ExecutionKind" ADD VALUE 'K6';

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "allowedHosts" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "OpenApiSource" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "url" TEXT,
    "baseUrl" TEXT,
    "currentVersionId" UUID,
    "collectionId" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "OpenApiSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpenApiVersion" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "apiVersion" TEXT NOT NULL,
    "specVersion" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "endpointCount" INTEGER NOT NULL,
    "schemaCount" INTEGER NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OpenApiVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiEndpoint" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "operationId" TEXT,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "summary" TEXT,
    "description" TEXT,
    "tags" TEXT[],
    "deprecated" BOOLEAN NOT NULL DEFAULT false,
    "parameters" JSONB NOT NULL DEFAULT '[]',
    "requestBody" JSONB,
    "responses" JSONB NOT NULL DEFAULT '{}',
    "security" JSONB NOT NULL DEFAULT '[]',
    "order" INTEGER NOT NULL,

    CONSTRAINT "ApiEndpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiTestCase" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "endpointKey" TEXT,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'manual',
    "description" TEXT,
    "order" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "request" JSONB NOT NULL,
    "assertions" JSONB NOT NULL DEFAULT '{"logic":"AND","rules":[]}',
    "extractions" JSONB NOT NULL DEFAULT '[]',
    "preRequestScript" TEXT,
    "testScript" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiTestCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpenApiSyncHistory" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "fromVersion" INTEGER NOT NULL,
    "toVersion" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "candidateStorageKey" TEXT NOT NULL,
    "diff" JSONB NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "OpenApiSyncHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PerformanceTest" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "testType" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "environmentId" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "PerformanceTest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PerformanceTestVersion" (
    "id" UUID NOT NULL,
    "testId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "script" TEXT NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PerformanceTestVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PerformanceMetricBucket" (
    "id" BIGSERIAL NOT NULL,
    "executionId" UUID NOT NULL,
    "ts" TIMESTAMP(3) NOT NULL,
    "bucketMs" INTEGER NOT NULL,
    "vus" INTEGER NOT NULL,
    "requests" INTEGER NOT NULL,
    "failed" INTEGER NOT NULL,
    "avg" DOUBLE PRECISION NOT NULL,
    "p50" DOUBLE PRECISION NOT NULL,
    "p90" DOUBLE PRECISION NOT NULL,
    "p95" DOUBLE PRECISION NOT NULL,
    "p99" DOUBLE PRECISION NOT NULL,
    "min" DOUBLE PRECISION NOT NULL,
    "max" DOUBLE PRECISION NOT NULL,
    "dataSent" BIGINT NOT NULL,
    "dataReceived" BIGINT NOT NULL,
    "iterations" INTEGER NOT NULL,
    "checksPassed" INTEGER NOT NULL,
    "checksFailed" INTEGER NOT NULL,
    "statusCodes" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "PerformanceMetricBucket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PerformanceSummary" (
    "executionId" UUID NOT NULL,
    "testId" UUID,
    "testVersion" INTEGER,
    "configFingerprint" TEXT NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "maxVus" INTEGER NOT NULL,
    "totalRequests" INTEGER NOT NULL,
    "failedRequests" INTEGER NOT NULL,
    "rps" DOUBLE PRECISION NOT NULL,
    "avg" DOUBLE PRECISION NOT NULL,
    "min" DOUBLE PRECISION NOT NULL,
    "med" DOUBLE PRECISION NOT NULL,
    "max" DOUBLE PRECISION NOT NULL,
    "p90" DOUBLE PRECISION NOT NULL,
    "p95" DOUBLE PRECISION NOT NULL,
    "p99" DOUBLE PRECISION NOT NULL,
    "dataSent" BIGINT NOT NULL,
    "dataReceived" BIGINT NOT NULL,
    "iterations" INTEGER NOT NULL,
    "metrics" JSONB NOT NULL,
    "thresholds" JSONB NOT NULL,
    "checks" JSONB NOT NULL,
    "endpoints" JSONB NOT NULL,
    "statusCodes" JSONB NOT NULL,
    "errors" JSONB NOT NULL,
    "limitBreach" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PerformanceSummary_pkey" PRIMARY KEY ("executionId")
);

-- CreateTable
CREATE TABLE "Recording" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "environmentId" UUID,
    "startUrl" TEXT NOT NULL,
    "browser" TEXT NOT NULL DEFAULT 'chromium',
    "viewport" JSONB NOT NULL,
    "device" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'en-US',
    "testFolder" TEXT NOT NULL DEFAULT 'tests/recorded',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "steps" JSONB NOT NULL DEFAULT '[]',
    "parameters" JSONB NOT NULL DEFAULT '[]',
    "outputFormat" TEXT NOT NULL DEFAULT 'spec',
    "outputOptions" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 0,
    "repositoryId" UUID,
    "savedPath" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Recording_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordingVersion" (
    "id" UUID NOT NULL,
    "recordingId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "steps" JSONB NOT NULL,
    "parameters" JSONB NOT NULL,
    "code" TEXT NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecordingVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecordingSession" (
    "id" UUID NOT NULL,
    "recordingId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "endReason" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "RecordingSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OpenApiSource_projectId_deletedAt_idx" ON "OpenApiSource"("projectId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "OpenApiVersion_sourceId_version_key" ON "OpenApiVersion"("sourceId", "version");

-- CreateIndex
CREATE INDEX "ApiEndpoint_sourceId_versionId_idx" ON "ApiEndpoint"("sourceId", "versionId");

-- CreateIndex
CREATE UNIQUE INDEX "ApiEndpoint_versionId_key_key" ON "ApiEndpoint"("versionId", "key");

-- CreateIndex
CREATE INDEX "ApiTestCase_sourceId_order_idx" ON "ApiTestCase"("sourceId", "order");

-- CreateIndex
CREATE INDEX "OpenApiSyncHistory_sourceId_createdAt_idx" ON "OpenApiSyncHistory"("sourceId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "PerformanceTest_projectId_deletedAt_idx" ON "PerformanceTest"("projectId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PerformanceTestVersion_testId_version_key" ON "PerformanceTestVersion"("testId", "version");

-- CreateIndex
CREATE INDEX "PerformanceMetricBucket_executionId_ts_idx" ON "PerformanceMetricBucket"("executionId", "ts");

-- CreateIndex
CREATE INDEX "PerformanceSummary_testId_createdAt_idx" ON "PerformanceSummary"("testId", "createdAt");

-- CreateIndex
CREATE INDEX "Recording_projectId_deletedAt_idx" ON "Recording"("projectId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "RecordingVersion_recordingId_version_key" ON "RecordingVersion"("recordingId", "version");

-- CreateIndex
CREATE INDEX "RecordingSession_status_idx" ON "RecordingSession"("status");

-- CreateIndex
CREATE INDEX "RecordingSession_userId_status_idx" ON "RecordingSession"("userId", "status");

-- AddForeignKey
ALTER TABLE "OpenApiSource" ADD CONSTRAINT "OpenApiSource_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpenApiVersion" ADD CONSTRAINT "OpenApiVersion_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "OpenApiSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiEndpoint" ADD CONSTRAINT "ApiEndpoint_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "OpenApiSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiEndpoint" ADD CONSTRAINT "ApiEndpoint_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "OpenApiVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiTestCase" ADD CONSTRAINT "ApiTestCase_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "OpenApiSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpenApiSyncHistory" ADD CONSTRAINT "OpenApiSyncHistory_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "OpenApiSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PerformanceTest" ADD CONSTRAINT "PerformanceTest_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PerformanceTestVersion" ADD CONSTRAINT "PerformanceTestVersion_testId_fkey" FOREIGN KEY ("testId") REFERENCES "PerformanceTest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recording" ADD CONSTRAINT "Recording_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordingVersion" ADD CONSTRAINT "RecordingVersion_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "Recording"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecordingSession" ADD CONSTRAINT "RecordingSession_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "Recording"("id") ON DELETE CASCADE ON UPDATE CASCADE;
