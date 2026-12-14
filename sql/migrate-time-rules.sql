ALTER TABLE reports ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS slot_end TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS minutes_late INTEGER;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS flag TEXT NOT NULL DEFAULT '';
ALTER TABLE reports ADD COLUMN IF NOT EXISTS unlocked BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS report_audit (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT
);

INSERT INTO app_settings (key, value) VALUES
  ('timezone', 'Asia/Kolkata'),
  ('grace_minutes', '15'),
  ('cutoff_time', '23:59'),
  ('min_reason_length', '10'),
  ('bulk_threshold', '4'),
  ('bulk_window_minutes', '3')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION app_setting(p_key TEXT, p_default TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE((SELECT value FROM app_settings WHERE key = p_key), p_default);
$$;

CREATE OR REPLACE FUNCTION app_tz()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT app_setting('timezone', 'Asia/Kolkata');
$$;

CREATE OR REPLACE FUNCTION guard_slot_report_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF COALESCE(NEW.is_extra, false) THEN
    RETURN NEW;
  END IF;
  IF COALESCE(current_setting('teambuxin.allow_write', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Slot reports must be saved through the timetable rules.';
END;
$$;

DROP TRIGGER IF EXISTS reports_slot_guard ON reports;
CREATE TRIGGER reports_slot_guard
BEFORE INSERT OR UPDATE ON reports
FOR EACH ROW
EXECUTE FUNCTION guard_slot_report_write();

CREATE OR REPLACE FUNCTION mark_missed_slots()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  tz TEXT := app_tz();
  local_now TIMESTAMP := now() AT TIME ZONE tz;
  today_local DATE := local_now::date;
  cutoff TIME := app_setting('cutoff_time', '23:59')::time;
  d DATE;
  m RECORD;
  s RECORD;
  weekday_name TEXT;
  inserted INTEGER := 0;
  day_count INTEGER;
BEGIN
  PERFORM set_config('teambuxin.allow_write', '1', true);

  FOR d IN
    SELECT generate_series(today_local - 30, today_local, interval '1 day')::date
  LOOP
    IF d > today_local THEN
      CONTINUE;
    END IF;
    IF d = today_local AND local_now::time < cutoff THEN
      CONTINUE;
    END IF;

    weekday_name := CASE EXTRACT(DOW FROM d)::int
      WHEN 0 THEN 'Sunday'
      WHEN 1 THEN 'Monday'
      WHEN 2 THEN 'Tuesday'
      WHEN 3 THEN 'Wednesday'
      WHEN 4 THEN 'Thursday'
      WHEN 5 THEN 'Friday'
      ELSE 'Saturday'
    END;

    FOR m IN SELECT id, name, phone FROM members WHERE role = 'member'
    LOOP
      FOR s IN
        SELECT slot.*
        FROM timetable_slots slot
        WHERE (slot.day = 'Daily' OR slot.day = weekday_name)
          AND (
            slot.employee_key = m.name
            OR (
              slot.employee_key = 'ALL'
              AND NOT EXISTS (
                SELECT 1 FROM timetable_slots own
                WHERE own.employee_key = m.name
                  AND (own.day = 'Daily' OR own.day = weekday_name)
                  AND own.start_time = slot.start_time
                  AND own.end_time = slot.end_time
              )
            )
          )
      LOOP
        INSERT INTO reports (
          id, member_id, member_name, title, description, work_date, created_at,
          phone, weekday, time_slot, status, notes, slot_id, is_extra, updated_at,
          submitted_at, slot_end, minutes_late, flag, unlocked
        )
        SELECT
          md5(random()::text || clock_timestamp()::text || m.id || s.id || d::text),
          m.id,
          m.name,
          s.task,
          '',
          d,
          now(),
          m.phone,
          weekday_name,
          s.start_time || '-' || s.end_time,
          'Missed',
          '',
          s.id,
          false,
          now(),
          NULL,
          s.end_time,
          NULL,
          '',
          false
        WHERE NOT EXISTS (
          SELECT 1 FROM reports r
          WHERE r.member_id = m.id
            AND r.work_date = d
            AND r.time_slot = s.start_time || '-' || s.end_time
            AND COALESCE(r.is_extra, false) = false
        );
        GET DIAGNOSTICS day_count = ROW_COUNT;
        inserted := inserted + day_count;
      END LOOP;
    END LOOP;
  END LOOP;

  RETURN inserted;
END;
$$;

CREATE OR REPLACE FUNCTION submit_slot_report(
  p_id TEXT,
  p_member_id TEXT,
  p_work_date DATE,
  p_slot_id TEXT,
  p_action TEXT,
  p_notes TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  tz TEXT := app_tz();
  local_now TIMESTAMP := now() AT TIME ZONE tz;
  today_local DATE := local_now::date;
  cutoff TIME := app_setting('cutoff_time', '23:59')::time;
  grace INTEGER := GREATEST(0, app_setting('grace_minutes', '15')::int);
  min_reason INTEGER := GREATEST(1, app_setting('min_reason_length', '10')::int);
  bulk_threshold INTEGER := GREATEST(2, app_setting('bulk_threshold', '4')::int);
  bulk_window INTEGER := GREATEST(1, app_setting('bulk_window_minutes', '3')::int);
  member_row members%ROWTYPE;
  slot_row timetable_slots%ROWTYPE;
  existing reports%ROWTYPE;
  weekday_name TEXT;
  start_min INTEGER;
  end_min INTEGER;
  now_min NUMERIC;
  notes TEXT := COALESCE(p_notes, '');
  final_status TEXT;
  late_minutes INTEGER;
  slot_key TEXT;
  bulk_count INTEGER;
  title_to_keep TEXT;
BEGIN
  PERFORM set_config('teambuxin.allow_write', '1', true);
  PERFORM mark_missed_slots();

  SELECT * INTO member_row FROM members WHERE id = p_member_id AND role = 'member';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only employees can submit timetable tasks.';
  END IF;

  SELECT * INTO slot_row FROM timetable_slots WHERE id = p_slot_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This timetable task is no longer available.';
  END IF;

  IF slot_row.employee_key <> 'ALL' AND slot_row.employee_key <> member_row.name THEN
    RAISE EXCEPTION 'This task is not assigned to you.';
  END IF;

  IF p_work_date <> today_local THEN
    RAISE EXCEPTION 'Only today can be submitted.';
  END IF;

  weekday_name := CASE EXTRACT(DOW FROM p_work_date)::int
    WHEN 0 THEN 'Sunday'
    WHEN 1 THEN 'Monday'
    WHEN 2 THEN 'Tuesday'
    WHEN 3 THEN 'Wednesday'
    WHEN 4 THEN 'Thursday'
    WHEN 5 THEN 'Friday'
    ELSE 'Saturday'
  END;
  IF slot_row.day <> 'Daily' AND slot_row.day <> weekday_name THEN
    RAISE EXCEPTION 'This task is not on today''s timetable.';
  END IF;

  IF p_action NOT IN ('Done', 'Not Done') THEN
    RAISE EXCEPTION 'Choose Done or Not Done.';
  END IF;

  slot_key := slot_row.start_time || '-' || slot_row.end_time;
  SELECT * INTO existing
  FROM reports
  WHERE member_id = p_member_id
    AND work_date = p_work_date
    AND time_slot = slot_key
    AND COALESCE(is_extra, false) = false
  LIMIT 1;

  IF FOUND AND existing.status = 'Missed' AND NOT existing.unlocked THEN
    RAISE EXCEPTION 'This task was missed and is locked.';
  END IF;

  IF FOUND AND existing.status <> 'Missed' AND NOT existing.unlocked AND existing.status IS NOT NULL AND existing.submitted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This task is already submitted and locked.';
  END IF;

  IF FOUND AND existing.status IN ('Done', 'Not Done', 'Done (On Time)', 'Done (Late)') AND NOT existing.unlocked AND existing.submitted_at IS NULL THEN
    RAISE EXCEPTION 'This task is already submitted and locked.';
  END IF;

  IF local_now::time >= cutoff AND NOT (FOUND AND existing.unlocked) THEN
    RAISE EXCEPTION 'The end-of-day cutoff has passed. This task is locked.';
  END IF;

  start_min := split_part(slot_row.start_time, ':', 1)::int * 60 + split_part(slot_row.start_time, ':', 2)::int;
  end_min := split_part(slot_row.end_time, ':', 1)::int * 60 + split_part(slot_row.end_time, ':', 2)::int;
  now_min := EXTRACT(HOUR FROM local_now) * 60 + EXTRACT(MINUTE FROM local_now) + EXTRACT(SECOND FROM local_now) / 60.0;

  IF now_min < start_min THEN
    RAISE EXCEPTION 'This slot has not started yet.';
  END IF;

  IF now_min >= end_min + grace THEN
    IF length(trim(notes)) < min_reason THEN
      RAISE EXCEPTION 'This task is overdue. Write why it was not done on time, then submit.';
    END IF;
    final_status := CASE WHEN p_action = 'Done' THEN 'Done (Late)' ELSE 'Not Done' END;
  ELSE
    IF p_action = 'Not Done' AND length(trim(notes)) < min_reason THEN
      RAISE EXCEPTION 'Write a reason of at least % characters when marking Not Done.', min_reason;
    END IF;
    final_status := CASE WHEN p_action = 'Done' THEN 'Done (On Time)' ELSE 'Not Done' END;
  END IF;

  late_minutes := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (local_now - (p_work_date + slot_row.end_time::time))) / 60.0));
  title_to_keep := CASE WHEN FOUND AND existing.title IS NOT NULL AND existing.title <> '' THEN existing.title ELSE slot_row.task END;
  IF FOUND AND existing.unlocked THEN
    title_to_keep := existing.title;
  ELSIF FOUND THEN
    title_to_keep := COALESCE(NULLIF(existing.title, ''), slot_row.task);
  ELSE
    title_to_keep := slot_row.task;
  END IF;

  BEGIN
    IF FOUND THEN
      UPDATE reports SET
        title = title_to_keep,
        description = COALESCE(NULLIF(trim(notes), ''), final_status),
        notes = trim(notes),
        status = final_status,
        phone = member_row.phone,
        weekday = weekday_name,
        slot_id = slot_row.id,
        member_name = member_row.name,
        updated_at = now(),
        submitted_at = now(),
        slot_end = slot_row.end_time,
        minutes_late = late_minutes,
        unlocked = false,
        flag = COALESCE(flag, '')
      WHERE id = existing.id;
    ELSE
      INSERT INTO reports (
        id, member_id, member_name, title, description, work_date, created_at,
        phone, weekday, time_slot, status, notes, slot_id, is_extra, updated_at,
        submitted_at, slot_end, minutes_late, flag, unlocked
      ) VALUES (
        p_id, p_member_id, member_row.name, slot_row.task,
        COALESCE(NULLIF(trim(notes), ''), final_status),
        p_work_date, now(), member_row.phone, weekday_name, slot_key, final_status,
        trim(notes), slot_row.id, false, now(), now(), slot_row.end_time, late_minutes, '', false
      );
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This task is already submitted and locked.';
  END;

  SELECT count(*) INTO bulk_count
  FROM reports
  WHERE member_id = p_member_id
    AND COALESCE(is_extra, false) = false
    AND submitted_at IS NOT NULL
    AND submitted_at >= now() - make_interval(mins => bulk_window)
    AND status <> 'Missed';

  IF bulk_count >= bulk_threshold THEN
    UPDATE reports
    SET flag = CASE
      WHEN COALESCE(flag, '') = '' THEN 'Bulk submitted'
      WHEN flag LIKE '%Bulk submitted%' THEN flag
      ELSE flag || ', Bulk submitted'
    END
    WHERE member_id = p_member_id
      AND COALESCE(is_extra, false) = false
      AND submitted_at IS NOT NULL
      AND submitted_at >= now() - make_interval(mins => bulk_window)
      AND status <> 'Missed';
  END IF;

  RETURN final_status;
END;
$$;

CREATE OR REPLACE FUNCTION save_missed_explanation(
  p_member_id TEXT,
  p_report_id TEXT,
  p_notes TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  existing reports%ROWTYPE;
BEGIN
  PERFORM set_config('teambuxin.allow_write', '1', true);
  SELECT * INTO existing FROM reports WHERE id = p_report_id AND member_id = p_member_id;
  IF NOT FOUND OR existing.status <> 'Missed' THEN
    RAISE EXCEPTION 'Only a missed task can take an explanation.';
  END IF;
  UPDATE reports SET notes = COALESCE(p_notes, ''), updated_at = now() WHERE id = existing.id;
  RETURN 'saved';
END;
$$;

CREATE OR REPLACE FUNCTION admin_change_report(
  p_report_id TEXT,
  p_action TEXT,
  p_status TEXT,
  p_notes TEXT,
  p_admin_name TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  existing reports%ROWTYPE;
  new_status TEXT;
  new_notes TEXT;
  new_flag TEXT;
BEGIN
  PERFORM set_config('teambuxin.allow_write', '1', true);
  SELECT * INTO existing FROM reports WHERE id = p_report_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That report was not found.';
  END IF;

  IF p_action = 'unlock' THEN
    UPDATE reports SET unlocked = true, updated_at = now() WHERE id = existing.id;
    INSERT INTO report_audit (id, report_id, changed_by, changed_at, field, old_value, new_value)
    VALUES (md5(random()::text || clock_timestamp()::text), existing.id, COALESCE(p_admin_name, 'Administrator'), now(), 'unlocked', COALESCE(existing.unlocked::text, 'false'), 'true');
    RETURN 'unlocked';
  END IF;

  IF p_action = 'excuse' THEN
    IF existing.status <> 'Missed' THEN
      RAISE EXCEPTION 'Only a missed slot can be excused.';
    END IF;
    new_flag := CASE
      WHEN COALESCE(existing.flag, '') = '' THEN 'Excused'
      WHEN existing.flag LIKE '%Excused%' THEN existing.flag
      ELSE existing.flag || ', Excused'
    END;
    UPDATE reports SET flag = new_flag, updated_at = now() WHERE id = existing.id;
    INSERT INTO report_audit (id, report_id, changed_by, changed_at, field, old_value, new_value)
    VALUES (md5(random()::text || clock_timestamp()::text), existing.id, COALESCE(p_admin_name, 'Administrator'), now(), 'flag', existing.flag, new_flag);
    RETURN 'excused';
  END IF;

  IF p_action = 'edit' THEN
    new_status := COALESCE(NULLIF(p_status, ''), existing.status);
    new_notes := CASE WHEN COALESCE(p_notes, '') = '' THEN existing.notes ELSE p_notes END;
    UPDATE reports SET status = new_status, notes = new_notes, updated_at = now() WHERE id = existing.id;
    INSERT INTO report_audit (id, report_id, changed_by, changed_at, field, old_value, new_value)
    VALUES (md5(random()::text || clock_timestamp()::text), existing.id, COALESCE(p_admin_name, 'Administrator'), now(), 'status', existing.status, new_status);
    IF COALESCE(existing.notes, '') <> COALESCE(new_notes, '') THEN
      INSERT INTO report_audit (id, report_id, changed_by, changed_at, field, old_value, new_value)
      VALUES (md5(random()::text || clock_timestamp()::text), existing.id, COALESCE(p_admin_name, 'Administrator'), now(), 'notes', existing.notes, new_notes);
    END IF;
    RETURN 'edited';
  END IF;

  RAISE EXCEPTION 'Unknown admin action.';
END;
$$;

CREATE OR REPLACE FUNCTION admin_set_slot_status(
  p_id TEXT,
  p_member_id TEXT,
  p_work_date DATE,
  p_slot_id TEXT,
  p_status TEXT,
  p_notes TEXT,
  p_admin_name TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  member_row members%ROWTYPE;
  slot_row timetable_slots%ROWTYPE;
  existing reports%ROWTYPE;
  slot_key TEXT;
  weekday_name TEXT;
BEGIN
  PERFORM set_config('teambuxin.allow_write', '1', true);
  IF p_status NOT IN ('Done (On Time)', 'Done (Late)', 'Not Done', 'Missed', 'Pending') THEN
    RAISE EXCEPTION 'Choose a valid status.';
  END IF;
  SELECT * INTO member_row FROM members WHERE id = p_member_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Employee not found.';
  END IF;
  SELECT * INTO slot_row FROM timetable_slots WHERE id = p_slot_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Timetable task not found.';
  END IF;
  slot_key := slot_row.start_time || '-' || slot_row.end_time;
  weekday_name := CASE EXTRACT(DOW FROM p_work_date)::int
    WHEN 0 THEN 'Sunday'
    WHEN 1 THEN 'Monday'
    WHEN 2 THEN 'Tuesday'
    WHEN 3 THEN 'Wednesday'
    WHEN 4 THEN 'Thursday'
    WHEN 5 THEN 'Friday'
    ELSE 'Saturday'
  END;
  SELECT * INTO existing FROM reports
  WHERE member_id = p_member_id AND work_date = p_work_date AND time_slot = slot_key AND COALESCE(is_extra, false) = false
  LIMIT 1;
  IF FOUND THEN
    UPDATE reports SET status = p_status, notes = COALESCE(p_notes, notes), updated_at = now() WHERE id = existing.id;
    INSERT INTO report_audit (id, report_id, changed_by, changed_at, field, old_value, new_value)
    VALUES (md5(random()::text || clock_timestamp()::text), existing.id, COALESCE(p_admin_name, 'Administrator'), now(), 'status', existing.status, p_status);
  ELSE
    INSERT INTO reports (
      id, member_id, member_name, title, description, work_date, created_at,
      phone, weekday, time_slot, status, notes, slot_id, is_extra, updated_at,
      submitted_at, slot_end, minutes_late, flag, unlocked
    ) VALUES (
      p_id, p_member_id, member_row.name, slot_row.task, COALESCE(p_notes, p_status), p_work_date, now(),
      member_row.phone, weekday_name, slot_key, p_status, COALESCE(p_notes, ''), slot_row.id, false, now(),
      now(), slot_row.end_time, 0, '', false
    );
    INSERT INTO report_audit (id, report_id, changed_by, changed_at, field, old_value, new_value)
    VALUES (md5(random()::text || clock_timestamp()::text), p_id, COALESCE(p_admin_name, 'Administrator'), now(), 'status', 'Pending', p_status);
  END IF;
  RETURN 'edited';
END;
$$;

CREATE OR REPLACE FUNCTION server_clock()
RETURNS TABLE (server_now TIMESTAMPTZ, local_date DATE, local_time TIME, weekday_name TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  tz TEXT := app_tz();
  local_now TIMESTAMP := now() AT TIME ZONE tz;
BEGIN
  server_now := now();
  local_date := local_now::date;
  local_time := local_now::time;
  weekday_name := CASE EXTRACT(DOW FROM local_now)::int
    WHEN 0 THEN 'Sunday'
    WHEN 1 THEN 'Monday'
    WHEN 2 THEN 'Tuesday'
    WHEN 3 THEN 'Wednesday'
    WHEN 4 THEN 'Thursday'
    WHEN 5 THEN 'Friday'
    ELSE 'Saturday'
  END;
  RETURN NEXT;
END;
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE report_audit TO teampulse_app;
GRANT EXECUTE ON FUNCTION admin_set_slot_status(TEXT, TEXT, DATE, TEXT, TEXT, TEXT, TEXT) TO teampulse_app;
GRANT EXECUTE ON FUNCTION server_clock() TO teampulse_app;
GRANT EXECUTE ON FUNCTION mark_missed_slots() TO teampulse_app;
GRANT EXECUTE ON FUNCTION submit_slot_report(TEXT, TEXT, DATE, TEXT, TEXT, TEXT) TO teampulse_app;
GRANT EXECUTE ON FUNCTION save_missed_explanation(TEXT, TEXT, TEXT) TO teampulse_app;
GRANT EXECUTE ON FUNCTION admin_change_report(TEXT, TEXT, TEXT, TEXT, TEXT) TO teampulse_app;
GRANT EXECUTE ON FUNCTION app_setting(TEXT, TEXT) TO teampulse_app;
GRANT EXECUTE ON FUNCTION app_tz() TO teampulse_app;

ALTER TABLE report_audit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS report_audit_app_all ON report_audit;
CREATE POLICY report_audit_app_all ON report_audit
  FOR ALL TO teampulse_app USING (true) WITH CHECK (true);
