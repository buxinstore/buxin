import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, neonConfig } from "@neondatabase/serverless";
import ws from "ws";

neonConfig.webSocketConstructor = ws;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let ownerUrl = readFileSync(resolve(root, ".env"), "utf8").match(/^DATABASE_URL=(.+)$/m)[1].trim();
ownerUrl = ownerUrl.replace(/([&?])channel_binding=require&?/, "$1").replace(/[?&]$/, "");

const pool = new Pool({ connectionString: ownerUrl });
try {
  // App-role demo access (phone login is enforced in the frontend)
  await pool.query(`
    DROP POLICY IF EXISTS members_app_all ON members;
    DROP POLICY IF EXISTS reports_app_all ON reports;
    CREATE POLICY members_app_all ON members
      FOR ALL TO teampulse_app USING (true) WITH CHECK (true);
    CREATE POLICY reports_app_all ON reports
      FOR ALL TO teampulse_app USING (true) WITH CHECK (true);
  `);

  // Ensure admin seed exists (owner bypasses RLS)
  await pool.query(`
    INSERT INTO members (id, name, phone, role, added_at)
    VALUES ('admin', 'Administrator', '0000', 'admin', now())
    ON CONFLICT (id) DO NOTHING;
  `);

  const members = await pool.query("SELECT id, name, role FROM members");
  console.log("Policies fixed. Members:", members.rows);
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
