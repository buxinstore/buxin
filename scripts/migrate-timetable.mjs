import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, neonConfig } from "@neondatabase/serverless";
import ws from "ws";

neonConfig.webSocketConstructor = ws;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let ownerUrl = readFileSync(resolve(root, ".env"), "utf8").match(/^DATABASE_URL=(.+)$/m)[1].trim();
ownerUrl = ownerUrl.replace(/([&?])channel_binding=require&?/, "$1").replace(/[?&]$/, "");

const sqlText = readFileSync(resolve(root, "sql", "migrate-timetable.sql"), "utf8");
const pool = new Pool({ connectionString: ownerUrl });

try {
  await pool.query(sqlText);
  const count = await pool.query("SELECT count(*)::int AS c FROM timetable_slots");
  console.log("Timetable migration OK. Slots:", count.rows[0].c);
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
