-- Company → Team → Member hierarchy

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

ALTER TABLE members ADD COLUMN IF NOT EXISTS team_id TEXT REFERENCES teams(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS teams_company_id_idx ON teams (company_id);
CREATE INDEX IF NOT EXISTS members_team_id_idx ON members (team_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE companies, teams TO teampulse_app;

ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE teams ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS companies_app_all ON companies;
DROP POLICY IF EXISTS teams_app_all ON teams;
CREATE POLICY companies_app_all ON companies
  FOR ALL TO teampulse_app USING (true) WITH CHECK (true);
CREATE POLICY teams_app_all ON teams
  FOR ALL TO teampulse_app USING (true) WITH CHECK (true);
