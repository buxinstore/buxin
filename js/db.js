import { neon } from "https://esm.sh/@neondatabase/serverless@1.2.2";

function getSql() {
  const url = window.TEAMPULSE_CONFIG?.neonSqlUrl;
  if (!url) throw new Error("Missing Neon config. Check js/config.js");
  return neon(url);
}

function mapMember(row) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    role: row.role,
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

export async function fetchAllData() {
  const sql = getSql();
  const [members, reports] = await Promise.all([
    sql`select id, name, phone, role, added_at from members order by added_at asc`,
    sql`select id, member_id, member_name, title, description, work_date::text as work_date, created_at from reports order by created_at desc`
  ]);
  return {
    members: members.map(mapMember),
    reports: reports.map(mapReport)
  };
}

export async function insertMember(member) {
  const sql = getSql();
  await sql`
    insert into members (id, name, phone, role, added_at)
    values (${member.id}, ${member.name}, ${member.phone}, ${member.role}, ${member.addedAt})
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
