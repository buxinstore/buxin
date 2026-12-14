import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, neonConfig } from "@neondatabase/serverless";
import ws from "ws";

neonConfig.webSocketConstructor = ws;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let ownerUrl = readFileSync(resolve(root, ".env"), "utf8").match(/^DATABASE_URL=(.+)$/m)[1].trim();
ownerUrl = ownerUrl.replace(/([&?])channel_binding=require&?/, "$1").replace(/[?&]$/, "");

const sqlText = readFileSync(resolve(root, "sql", "migrate-time-rules.sql"), "utf8");
const pool = new Pool({ connectionString: ownerUrl });

try {
  await pool.query(sqlText);
  try {
    await pool.query("CREATE EXTENSION IF NOT EXISTS pg_cron");
    await pool.query("SELECT cron.schedule('mark-missed-slots', '* * * * *', 'SELECT mark_missed_slots()')");
    console.log("Scheduled missed-slot job.");
  } catch (err) {
    console.log("Scheduled job unavailable; missed slots will be marked when a page loads.");
  }
  const cols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'reports' AND column_name IN ('submitted_at', 'minutes_late', 'flag', 'unlocked') ORDER BY column_name");
  console.log("Time rules migration OK.", cols.rows.map(r => r.column_name).join(", "));
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
