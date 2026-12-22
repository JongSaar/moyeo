#!/bin/sh
set -eu
export LC_ALL=C

for file in /db/migrations/*.sql; do
  test -f "$file"
  checksum=$(sha256sum "$file")
  psql -X -v ON_ERROR_STOP=1 -v file="$file" -v version="${file##*/}" -v checksum="${checksum%% *}" <<'SQL'
BEGIN;
SELECT pg_advisory_xact_lock(20261221);
CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  checksum text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
SELECT EXISTS (SELECT FROM schema_migrations WHERE version = :'version') AS applied,
       EXISTS (SELECT FROM schema_migrations WHERE version = :'version' AND checksum <> :'checksum') AS changed
\gset
\if :changed
  DO $$ BEGIN RAISE EXCEPTION 'Applied migration changed. Restore it and create a new migration.'; END $$;
\elif :applied
  \echo Already applied :version
\else
  \echo Applying :version
  \i :file
  INSERT INTO schema_migrations(version, checksum) VALUES (:'version', :'checksum');
\endif
COMMIT;
SQL
done
