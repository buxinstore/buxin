import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";

const u = readFileSync(new URL("../.env", import.meta.url), "utf8").match(/^APP_DATABASE_URL=(.+)$/m)[1].trim();
const sql = neon(u);

await sql`delete from reports where member_id in (select id from members where lower(name) = 'abdou' or phone = '774118')`;
await sql`delete from members where lower(name) = 'abdou' or phone = '774118'`;

const members = await sql`select name, phone, role, team_id from members order by role, name`;
console.log("Members left:", members);
