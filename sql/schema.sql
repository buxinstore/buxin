-- TeamBuXin schema: Company → Team → Member → Reports

CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, name)
);

CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  team_id TEXT REFERENCES teams(id) ON DELETE SET NULL,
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

CREATE INDEX IF NOT EXISTS teams_company_id_idx ON teams (company_id);
CREATE INDEX IF NOT EXISTS members_team_id_idx ON members (team_id);
CREATE INDEX IF NOT EXISTS reports_work_date_idx ON reports (work_date DESC);
CREATE INDEX IF NOT EXISTS reports_member_id_idx ON reports (member_id);

INSERT INTO members (id, name, phone, role, added_at)
VALUES ('admin', 'Administrator', '0000', 'admin', now())
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'teampulse_app') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO teampulse_app';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO teampulse_app';
  END IF;
END $$;

ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE members ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS companies_app_all ON companies;
DROP POLICY IF EXISTS teams_app_all ON teams;
DROP POLICY IF EXISTS members_app_all ON members;
DROP POLICY IF EXISTS reports_app_all ON reports;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'teampulse_app') THEN
    CREATE POLICY companies_app_all ON companies
      FOR ALL TO teampulse_app USING (true) WITH CHECK (true);
    CREATE POLICY teams_app_all ON teams
      FOR ALL TO teampulse_app USING (true) WITH CHECK (true);
    CREATE POLICY members_app_all ON members
      FOR ALL TO teampulse_app USING (true) WITH CHECK (true);
    CREATE POLICY reports_app_all ON reports
      FOR ALL TO teampulse_app USING (true) WITH CHECK (true);
  END IF;
END $$;
