import { neon } from "https://esm.sh/@neondatabase/serverless@1.2.2";

function getSql() {
  const url = window.TEAMPULSE_CONFIG?.neonSqlUrl;
  if (!url) throw new Error("Missing Neon config. Check js/config.js");
  return neon(url);
}

function mapCompany(row) {
  return { id: row.id, name: row.name, createdAt: row.created_at };
}

function mapTeam(row) {
  return {
    id: row.id,
    companyId: row.company_id,
    name: row.name,
    createdAt: row.created_at
  };
}

function mapMember(row) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    role: row.role,
    teamId: row.team_id || null,
    timezone: row.timezone || "",
    addedAt: row.added_at
  };
}

function mapReport(row) {
  return {
    id: row.id,
    memberId: row.member_id,
    memberName: row.member_name,
    title: row.title,
    description: row.description,
    workDate: row.work_date,
    createdAt: row.created_at,
    phone: row.phone || "",
    weekday: row.weekday || "",
    timeSlot: row.time_slot || "",
    status: row.status || "",
    notes: row.notes || row.description || "",
    slotId: row.slot_id || "",
    isExtra: !!row.is_extra,
    updatedAt: row.updated_at || row.created_at,
    submittedAt: row.submitted_at || "",
    slotEnd: row.slot_end || "",
    minutesLate: row.minutes_late == null ? "" : row.minutes_late,
    flag: row.flag || "",
    unlocked: !!row.unlocked
  };
}

function mapSlot(row) {
  return {
    id: row.id,
    employeeKey: row.employee_key,
    day: row.day,
    start: row.start_time,
    end: row.end_time,
    task: row.task,
    details: row.details || "",
    createdAt: row.created_at
  };
}

async function safeQuery(label, runner) {
  try {
    return await runner();
  } catch (err) {
    console.error("Failed loading", label, err);
    return [];
  }
}

export async function fetchServerClock() {
  const sql = getSql();
  const rows = await sql`select server_now, local_date::text as local_date, local_time::text as local_time, weekday_name from server_clock()`;
  return rows[0] || null;
}

export async function markMissedSlots() {
  const sql = getSql();
  await sql`select mark_missed_slots()`;
}

export async function submitSlotReport(payload) {
  const sql = getSql();
  const rows = await sql`select submit_slot_report(${payload.id}, ${payload.memberId}, ${payload.workDate}, ${payload.slotId}, ${payload.action}, ${payload.notes}) as status`;
  return rows[0]?.status || "";
}

export async function saveMissedExplanation(memberId, reportId, notes) {
  const sql = getSql();
  await sql`select save_missed_explanation(${memberId}, ${reportId}, ${notes})`;
}

export async function adminChangeReport(reportId, action, status, notes, adminName) {
  const sql = getSql();
  await sql`select admin_change_report(${reportId}, ${action}, ${status || ""}, ${notes || ""}, ${adminName || "Administrator"})`;
}

export async function adminSetSlotStatus(payload) {
  const sql = getSql();
  await sql`select admin_set_slot_status(${payload.id}, ${payload.memberId}, ${payload.workDate}, ${payload.slotId}, ${payload.status}, ${payload.notes || ""}, ${payload.adminName || "Administrator"})`;
}

export async function fetchAllData() {
  const sql = getSql();
  const [companies, teams, members, reports, slots, settings, audit] = await Promise.all([
    safeQuery("companies", () => sql`select id, name, created_at from companies order by name asc`),
    safeQuery("teams", () => sql`select id, company_id, name, created_at from teams order by name asc`),
    safeQuery("members", () => sql`select id, name, phone, role, team_id, timezone, added_at from members order by added_at asc`),
    safeQuery("reports", () => sql`select id, member_id, member_name, title, description, work_date::text as work_date, created_at, phone, weekday, time_slot, status, notes, slot_id, is_extra, updated_at, submitted_at, slot_end, minutes_late, flag, unlocked from reports order by created_at desc`),
    safeQuery("timetable", () => sql`select id, employee_key, day, start_time, end_time, task, details, created_at from timetable_slots order by start_time asc, task asc`),
    safeQuery("settings", () => sql`select key, value from app_settings`),
    safeQuery("audit", () => sql`select id, report_id, changed_by, changed_at, field, old_value, new_value from report_audit order by changed_at desc limit 80`)
  ]);

  if (!members.length) {
    throw new Error("Could not load members");
  }

  const settingsMap = {};
  for (const row of settings) settingsMap[row.key] = row.value;

  return {
    companies: companies.map(mapCompany),
    teams: teams.map(mapTeam),
    members: members.map(mapMember),
    reports: reports.map(mapReport),
    slots: slots.map(mapSlot),
    settings: settingsMap,
    audit: audit.map(row => ({
      id: row.id,
      reportId: row.report_id,
      changedBy: row.changed_by,
      changedAt: row.changed_at,
      field: row.field,
      oldValue: row.old_value || "",
      newValue: row.new_value || ""
    }))
  };
}

export async function insertCompany(company) {
  const sql = getSql();
  await sql`
    insert into companies (id, name, created_at)
    values (${company.id}, ${company.name}, ${company.createdAt})
  `;
}

export async function insertTeam(team) {
  const sql = getSql();
  await sql`
    insert into teams (id, company_id, name, created_at)
    values (${team.id}, ${team.companyId}, ${team.name}, ${team.createdAt})
  `;
}

export async function insertMember(member) {
  const sql = getSql();
  await sql`
    insert into members (id, name, phone, role, team_id, timezone, added_at)
    values (${member.id}, ${member.name}, ${member.phone}, ${member.role}, ${member.teamId}, ${member.timezone || "Africa/Banjul"}, ${member.addedAt})
  `;
}

export async function updateMemberTimezone(memberId, timezone) {
  const sql = getSql();
  await sql`update members set timezone = ${timezone || "Africa/Banjul"} where id = ${memberId} and role = ${"member"}`;
}

export async function insertReport(report) {
  const sql = getSql();
  await sql`
    insert into reports (
      id, member_id, member_name, title, description, work_date, created_at,
      phone, weekday, time_slot, status, notes, slot_id, is_extra, updated_at
    )
    values (
      ${report.id},
      ${report.memberId},
      ${report.memberName},
      ${report.title},
      ${report.description},
      ${report.workDate},
      ${report.createdAt},
      ${report.phone || null},
      ${report.weekday || null},
      ${report.timeSlot || null},
      ${report.status || "Done"},
      ${report.notes || report.description || null},
      ${report.slotId || null},
      ${!!report.isExtra},
      ${report.updatedAt || report.createdAt}
    )
  `;
}

export async function upsertSlotReport(report) {
  const sql = getSql();
  const existing = await sql`
    select id from reports
    where member_id = ${report.memberId}
      and work_date = ${report.workDate}
      and time_slot = ${report.timeSlot}
      and coalesce(is_extra, false) = false
    limit 1
  `;
  if (existing.length) {
    await sql`
      update reports set
        title = ${report.title},
        description = ${report.description},
        notes = ${report.notes},
        status = ${report.status},
        phone = ${report.phone},
        weekday = ${report.weekday},
        slot_id = ${report.slotId},
        member_name = ${report.memberName},
        updated_at = ${report.updatedAt}
      where id = ${existing[0].id}
    `;
    return existing[0].id;
  }
  await insertReport({ ...report, isExtra: false });
  return report.id;
}

export async function insertTimetableSlot(slot) {
  const sql = getSql();
  await sql`
    insert into timetable_slots (id, employee_key, day, start_time, end_time, task, details, created_at)
    values (${slot.id}, ${slot.employeeKey}, ${slot.day}, ${slot.start}, ${slot.end}, ${slot.task}, ${slot.details || ""}, ${slot.createdAt})
  `;
}

export async function updateTimetableSlot(slot) {
  const sql = getSql();
  await sql`
    update timetable_slots set
      employee_key = ${slot.employeeKey},
      day = ${slot.day},
      start_time = ${slot.start},
      end_time = ${slot.end},
      task = ${slot.task},
      details = ${slot.details || ""}
    where id = ${slot.id}
  `;
}

export async function deleteTimetableSlot(id) {
  const sql = getSql();
  await sql`delete from timetable_slots where id = ${id}`;
}

export async function deleteTimetableForEmployees(keys) {
  const sql = getSql();
  for (const key of keys) {
    await sql`delete from timetable_slots where employee_key = ${key}`;
  }
}

export async function deleteAllTimetableSlots() {
  const sql = getSql();
  await sql`delete from timetable_slots`;
}

export async function saveSetting(key, value) {
  const sql = getSql();
  await sql`
    insert into app_settings (key, value) values (${key}, ${value})
    on conflict (key) do update set value = excluded.value
  `;
}

export async function saveTimezone(tz) {
  const sql = getSql();
  await sql`
    insert into app_settings (key, value) values (${"timezone"}, ${tz})
    on conflict (key) do update set value = excluded.value
  `;
}

export async function deleteMember(memberId) {
  const sql = getSql();
  await sql`delete from members where id = ${memberId} and role = ${"member"}`;
}

export async function deleteTeam(teamId) {
  const sql = getSql();
  await sql`delete from members where team_id = ${teamId} and role = ${"member"}`;
  await sql`delete from teams where id = ${teamId}`;
}

export async function deleteCompany(companyId) {
  const sql = getSql();
  await sql`
    delete from members
    where role = ${"member"}
      and team_id in (select id from teams where company_id = ${companyId})
  `;
  await sql`delete from companies where id = ${companyId}`;
}
