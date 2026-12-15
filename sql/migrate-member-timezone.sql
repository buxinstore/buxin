ALTER TABLE members ADD COLUMN IF NOT EXISTS timezone TEXT;

UPDATE members
SET timezone = 'Africa/Banjul'
WHERE role = 'member' AND (timezone IS NULL OR timezone = '');

UPDATE app_settings
SET value = 'Africa/Banjul'
WHERE key = 'timezone' AND value = 'Asia/Kolkata';

INSERT INTO app_settings (key, value) VALUES ('timezone', 'Africa/Banjul')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION app_tz()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT app_setting('timezone', 'Africa/Banjul');
$$;

CREATE OR REPLACE FUNCTION member_tz(p_timezone TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(NULLIF(p_timezone, ''), app_tz());
$$;

CREATE OR REPLACE FUNCTION mark_missed_slots()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cutoff TIME := app_setting('cutoff_time', '23:59')::time;
  d DATE;
  m RECORD;
  s RECORD;
  weekday_name TEXT;
  inserted INTEGER := 0;
  day_count INTEGER;
  member_zone TEXT;
  local_now TIMESTAMP;
  today_local DATE;
BEGIN
  PERFORM set_config('teambuxin.allow_write', '1', true);

  FOR m IN SELECT id, name, phone, timezone FROM members WHERE role = 'member'
  LOOP
    member_zone := member_tz(m.timezone);
    local_now := now() AT TIME ZONE member_zone;
    today_local := local_now::date;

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
  tz TEXT;
  local_now TIMESTAMP;
  today_local DATE;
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

  tz := member_tz(member_row.timezone);
  local_now := now() AT TIME ZONE tz;
  today_local := local_now::date;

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

GRANT EXECUTE ON FUNCTION member_tz(TEXT) TO teampulse_app;
GRANT EXECUTE ON FUNCTION mark_missed_slots() TO teampulse_app;
GRANT EXECUTE ON FUNCTION submit_slot_report(TEXT, TEXT, DATE, TEXT, TEXT, TEXT) TO teampulse_app;
GRANT EXECUTE ON FUNCTION app_tz() TO teampulse_app;
