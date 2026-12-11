import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";

const u = readFileSync(new URL("../.env", import.meta.url), "utf8").match(/^APP_DATABASE_URL=(.+)$/m)[1].trim();
const sql = neon(u);

await sql`delete from reports where member_id = ${"demo-member-1"} or member_name = ${"Demo Worker"}`;
await sql`delete from members where id = ${"demo-member-1"} or name = ${"Demo Worker"}`;

const members = await sql`select id, name, phone, role from members order by role, name`;
const reports = await sql`select count(*)::int as count from reports`;
console.log("Members left:", members);
console.log("Reports count:", reports[0].count);
