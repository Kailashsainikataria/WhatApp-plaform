// ============================================================
//  seed-users.js — run ONCE to create your team logins.
//  Usage on the server:  node src/seed-users.js
//  Edit the USERS list below first (set real passwords).
//  Passwords are hashed before saving — never stored in plain.
// ============================================================
import { db, getTenantId } from "./db.js";
import { hashPassword } from "./lib/auth.js";

const USERS = [
  { username: "owner", name: "Owner", pass: "change-this-password", role: "owner" },
  // add more teammates here as { username, name, pass, role: "agent" }
];

const tenantId = await getTenantId();
if (!tenantId) {
  console.error("No tenant found — make sure you've created a tenant row (see CLAUDE.md Step 4).");
  process.exit(1);
}

for (const u of USERS) {
  const pass_hash = await hashPassword(u.pass);
  const { error } = await db.from("cx_users").upsert(
    {
      tenant_id: tenantId,
      username: u.username.toLowerCase(),
      display_name: u.name,
      pass_hash,
      role: u.role,
    },
    { onConflict: "username" }
  );
  console.log(error ? `❌ ${u.username}: ${error.message}` : `✅ created/updated ${u.username}`);
}
console.log("Done. Edit the USERS list above with real values before running this again; passwords are already hashed in the DB.");
process.exit(0);
