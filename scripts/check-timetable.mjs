import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";

const u = readFileSync(new URL("../.env", import.meta.url), "utf8").match(/^APP_DATABASE_URL=(.+)$/m)[1].trim();
const sql = neon(u);
const slots = await sql`select employee_key, day, start_time, end_time, task from timetable_slots order by start_time, task`;
console.log("slots", slots.length);
console.log(slots);
const reports = await sql`select member_name, title, status, time_slot, work_date::text as work_date, is_extra from reports order by created_at desc`;
console.log("reports", reports);
