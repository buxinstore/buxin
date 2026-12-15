import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, neonConfig } from "@neondatabase/serverless";
import ws from "ws";

neonConfig.webSocketConstructor = ws;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let ownerUrl = readFileSync(resolve(root, ".env"), "utf8").match(/^DATABASE_URL=(.+)$/m)[1].trim();
ownerUrl = ownerUrl.replace(/([&?])channel_binding=require&?/, "$1").replace(/[?&]$/, "");

const sqlText = readFileSync(resolve(root, "sql", "migrate-member-timezone.sql"), "utf8");
const pool = new Pool({ connectionString: ownerUrl });

try {
  await pool.query(sqlText);
  const cols = await pool.query(
    "SELECT column_name FROM information_schema.columns WHERE table_name = 'members' AND column_name = 'timezone'"
  );
  const settings = await pool.query("SELECT value FROM app_settings WHERE key = 'timezone'");
  const members = await pool.query("SELECT name, timezone FROM members WHERE role = 'member' ORDER BY name");
  console.log("Member timezone migration OK.", {
    column: cols.rows.map(r => r.column_name),
    businessTimezone: settings.rows[0]?.value || "",
    members: members.rows
  });
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
