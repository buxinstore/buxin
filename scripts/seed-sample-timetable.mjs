import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";

const csv = readFileSync(new URL("../assets/timetable-template.csv", import.meta.url), "utf8");
const lines = csv.trim().split(/\r?\n/).slice(1);
const u = readFileSync(new URL("../.env", import.meta.url), "utf8").match(/^APP_DATABASE_URL=(.+)$/m)[1].trim();
const sql = neon(u);
const existing = await sql`select employee_key, day, start_time, end_time, task from timetable_slots`;
const have = new Set(existing.map(s => [s.employee_key, s.day, s.start_time, s.end_time, s.task].join("|")));

let added = 0;
for (const line of lines) {
  const [employee, day, start, end, task, details] = line.split(",");
  const key = [employee, day, start, end, task].join("|");
  if (have.has(key)) continue;
  await sql`
    insert into timetable_slots (id, employee_key, day, start_time, end_time, task, details, created_at)
    values (${randomUUID()}, ${employee}, ${day}, ${start}, ${end}, ${task}, ${details || ""}, ${new Date().toISOString()})
  `;
  added++;
}
const count = await sql`select count(*)::int as c from timetable_slots`;
console.log("added", added, "total", count[0].c);
