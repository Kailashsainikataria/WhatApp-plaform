// ============================================================
//  lib/auth.js — login security.
//  - hashes passwords (never stored in plain text)
//  - issues a signed token when someone logs in
//  - a guard that protects private routes
// ============================================================
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { config } from "../config.js";

export async function hashPassword(plain) {
  return bcrypt.hash(plain, 10);
}

export async function checkPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

export function makeToken(user) {
  // token carries who the user is; expires in 7 days
  return jwt.sign(
    { uid: user.id, tenant: user.tenant_id, username: user.username, name: user.display_name, role: user.role },
    config.jwtSecret,
    { expiresIn: "7d" }
  );
}

// Express guard: put on any route that needs a logged-in user.
export function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Not logged in" });
  try {
    req.user = jwt.verify(token, config.jwtSecret);
    next();
  } catch {
    return res.status(401).json({ error: "Session expired, please log in again" });
  }
}
