import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { Pool, neonConfig } from "@neondatabase/serverless";
import ws from "ws";

neonConfig.webSocketConstructor = ws;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = resolve(root, ".env");
let ownerUrl = readFileSync(envPath, "utf8").match(/^DATABASE_URL=(.+)$/m)[1].trim();
ownerUrl = ownerUrl.replace(/([&?])channel_binding=require&?/, "$1").replace(/[?&]$/, "");

const password = randomBytes(18).toString("base64url");
const role = "teampulse_app";
const owner = new URL(ownerUrl);
const host = owner.host;
const dbName = owner.pathname.replace(/^\//, "") || "neondb";

const pool = new Pool({ connectionString: ownerUrl });
try {
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
        CREATE ROLE ${role} LOGIN PASSWORD '${password}';
      ELSE
        ALTER ROLE ${role} WITH LOGIN PASSWORD '${password}';
      END IF;
    END $$;
  `);

  await pool.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE members, reports TO ${role}`);

  const appUrl =
    `postgresql://${role}:${encodeURIComponent(password)}@${host}/${dbName}?sslmode=require`;

  let envText = readFileSync(envPath, "utf8");
  if (/^APP_DATABASE_URL=/m.test(envText)) {
    envText = envText.replace(/^APP_DATABASE_URL=.*$/m, `APP_DATABASE_URL=${appUrl}`);
  } else {
    envText = envText.trimEnd() + `\nAPP_DATABASE_URL=${appUrl}\n`;
  }
  writeFileSync(envPath, envText);

  writeFileSync(
    resolve(root, "js", "config.js"),
    `// Public frontend config for GitHub Pages.
// Uses a restricted Neon role (not the owner account).
// Anyone who can open the site can use these privileges — private team demo only.
window.TEAMPULSE_CONFIG = {
  neonSqlUrl: ${JSON.stringify(appUrl)}
};
`
  );

  console.log("Created/updated role:", role);
  console.log("Host/db OK:", host, dbName);
  console.log("Wrote APP_DATABASE_URL to .env and js/config.js");
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
