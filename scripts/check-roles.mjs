import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, neonConfig } from "@neondatabase/serverless";
import ws from "ws";

neonConfig.webSocketConstructor = ws;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let databaseUrl = readFileSync(resolve(root, ".env"), "utf8").match(/^DATABASE_URL=(.+)$/m)[1].trim();
databaseUrl = databaseUrl.replace(/([&?])channel_binding=require&?/, "$1").replace(/[?&]$/, "");
const pool = new Pool({ connectionString: databaseUrl });
const roles = await pool.query(
  "SELECT rolname FROM pg_roles WHERE rolname IN ('authenticated','anonymous','authenticator') ORDER BY 1"
);
console.log(roles.rows);
await pool.end();
