CREATE TABLE IF NOT EXISTS timetable_slots (
  id TEXT PRIMARY KEY,
  employee_key TEXT NOT NULL,
  day TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  task TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS timetable_employee_day_idx ON timetable_slots (employee_key, day);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT INTO app_settings (key, value)
VALUES ('timezone', 'Asia/Kolkata')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE reports ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS weekday TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS time_slot TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS status TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS slot_id TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS is_extra BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS reports_slot_unique_idx
  ON reports (member_id, work_date, time_slot)
  WHERE time_slot IS NOT NULL AND COALESCE(is_extra, false) = false;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE timetable_slots, app_settings TO teampulse_app;

ALTER TABLE timetable_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS timetable_app_all ON timetable_slots;
DROP POLICY IF EXISTS settings_app_all ON app_settings;
CREATE POLICY timetable_app_all ON timetable_slots
  FOR ALL TO teampulse_app USING (true) WITH CHECK (true);
CREATE POLICY settings_app_all ON app_settings
  FOR ALL TO teampulse_app USING (true) WITH CHECK (true);
