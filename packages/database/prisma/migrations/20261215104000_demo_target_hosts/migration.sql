-- Opt the built-in demo projects into their existing demo target.
UPDATE "Project"
SET "allowedHosts" = ARRAY['demo']::text[]
WHERE "slug" IN ('crm', 'hr-management')
  AND "baseUrl" = 'http://demo:4000'
  AND cardinality("allowedHosts") = 0
  AND "deletedAt" IS NULL;
