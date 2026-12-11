-- TeamPulse schema for Neon Data API
-- Run after enabling Data API (so authenticated/anonymous roles exist).

CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  added_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  member_name TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  work_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reports_work_date_idx ON reports (work_date DESC);
CREATE INDEX IF NOT EXISTS reports_member_id_idx ON reports (member_id);

-- Seed built-in admin (phone login stays app-side for this demo)
INSERT INTO members (id, name, phone, role, added_at)
VALUES ('admin', 'Administrator', '0000', 'admin', now())
ON CONFLICT (id) DO NOTHING;

-- Permissions for Neon Data API roles (created when Data API is enabled)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO authenticated';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated';
    EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anonymous') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO anonymous';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anonymous';
    EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anonymous';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anonymous';
  END IF;
END $$;

-- Demo mode: allow full row access for Data API roles.
-- (Phone login is enforced in the app; tighten RLS later if you add real auth.)
ALTER TABLE members ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS members_all_authenticated ON members;
DROP POLICY IF EXISTS members_all_anonymous ON members;
DROP POLICY IF EXISTS members_app_all ON members;
DROP POLICY IF EXISTS reports_all_authenticated ON reports;
DROP POLICY IF EXISTS reports_all_anonymous ON reports;
DROP POLICY IF EXISTS reports_app_all ON reports;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE POLICY members_all_authenticated ON members
      FOR ALL TO authenticated USING (true) WITH CHECK (true);
    CREATE POLICY reports_all_authenticated ON reports
      FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anonymous') THEN
    CREATE POLICY members_all_anonymous ON members
      FOR ALL TO anonymous USING (true) WITH CHECK (true);
    CREATE POLICY reports_all_anonymous ON reports
      FOR ALL TO anonymous USING (true) WITH CHECK (true);
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'teampulse_app') THEN
    CREATE POLICY members_app_all ON members
      FOR ALL TO teampulse_app USING (true) WITH CHECK (true);
    CREATE POLICY reports_app_all ON reports
      FOR ALL TO teampulse_app USING (true) WITH CHECK (true);
  END IF;
END $$;
