import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, neonConfig } from "@neondatabase/serverless";
import ws from "ws";

neonConfig.webSocketConstructor = ws;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envText = readFileSync(resolve(root, ".env"), "utf8");
const match = envText.match(/^DATABASE_URL=(.+)$/m);
if (!match) {
  console.error("DATABASE_URL missing in .env");
  process.exit(1);
}

let databaseUrl = match[1].trim();
// Node/ws clients can fail with channel_binding=require
databaseUrl = databaseUrl.replace(/([&?])channel_binding=require&?/, "$1").replace(/[?&]$/, "");

const schema = readFileSync(resolve(root, "sql", "schema.sql"), "utf8");
const pool = new Pool({ connectionString: databaseUrl });

try {
  await pool.query(schema);
  const check = await pool.query(
    "SELECT id, name, role FROM members ORDER BY role, name"
  );
  console.log("Schema applied successfully.");
  console.log("Members:", check.rows);
} catch (err) {
  console.error("Schema setup failed:", err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
