import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";

const u = readFileSync(new URL("../.env", import.meta.url), "utf8").match(/^APP_DATABASE_URL=(.+)$/m)[1].trim();
const sql = neon(u);
const rows = await sql`select id, name, role from members order by role, name`;
console.log(rows);
const inserted = await sql`
  insert into reports (id, member_id, member_name, title, description, work_date)
  values (${"test-" + Date.now()}, ${"admin"}, ${"Administrator"}, ${"Connectivity test"}, ${"Neon write check"}, ${"2026-12-11"})
  returning id
`;
console.log("inserted", inserted);
await sql`delete from reports where id = ${inserted[0].id}`;
console.log("cleanup ok");
