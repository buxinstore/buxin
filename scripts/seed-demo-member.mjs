import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";

const u = readFileSync(new URL("../.env", import.meta.url), "utf8").match(/^APP_DATABASE_URL=(.+)$/m)[1].trim();
const sql = neon(u);

await sql`
  insert into members (id, name, phone, role, added_at)
  values (${"demo-member-1"}, ${"Demo Worker"}, ${"1111"}, ${"member"}, ${new Date().toISOString()})
  on conflict (id) do update set name = excluded.name, phone = excluded.phone
`;

await sql`
  insert into reports (id, member_id, member_name, title, description, work_date, created_at)
  values (
    ${"demo-report-1"},
    ${"demo-member-1"},
    ${"Demo Worker"},
    ${"First Neon-saved report"},
    ${"This report is stored in Neon and should still be here after refresh."},
    ${new Date().toISOString().slice(0, 10)},
    ${new Date().toISOString()}
  )
  on conflict (id) do nothing
`;

const members = await sql`select id, name, phone, role from members order by role, name`;
const reports = await sql`select id, title, member_name from reports order by created_at desc`;
console.log("Members:", members);
console.log("Reports:", reports);
