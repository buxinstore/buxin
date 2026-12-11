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

export async function fetchAllData() {
  const sql = getSql();
  const [companies, teams, members, reports] = await Promise.all([
    safeQuery("companies", () => sql`select id, name, created_at from companies order by name asc`),
    safeQuery("teams", () => sql`select id, company_id, name, created_at from teams order by name asc`),
    safeQuery("members", () => sql`select id, name, phone, role, team_id, added_at from members order by added_at asc`),
    safeQuery("reports", () => sql`select id, member_id, member_name, title, description, work_date::text as work_date, created_at from reports order by created_at desc`)
  ]);

  if (!members.length) {
    throw new Error("Could not load members");
  }

  return {
    companies: companies.map(mapCompany),
    teams: teams.map(mapTeam),
    members: members.map(mapMember),
    reports: reports.map(mapReport)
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
    insert into members (id, name, phone, role, team_id, added_at)
    values (${member.id}, ${member.name}, ${member.phone}, ${member.role}, ${member.teamId}, ${member.addedAt})
  `;
}

export async function insertReport(report) {
  const sql = getSql();
  await sql`
    insert into reports (id, member_id, member_name, title, description, work_date, created_at)
    values (
      ${report.id},
      ${report.memberId},
      ${report.memberName},
      ${report.title},
      ${report.description},
      ${report.workDate},
      ${report.createdAt}
    )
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
