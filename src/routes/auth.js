// ============================================================
//  routes/auth.js — login endpoints.
//    POST /api/auth/login   { username, password } -> token
//    GET  /api/auth/me      (with token) -> current user
// ============================================================
import express from "express";
import { db } from "../db.js";
import { checkPassword, makeToken, requireAuth } from "../lib/auth.js";

export const authRoutes = express.Router();

authRoutes.post("/login", async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: "Username and password required" });
  }
  const { data: user, error } = await db
    .from("cx_users")
    .select("*")
    .eq("username", String(username).trim().toLowerCase())
    .maybeSingle();

  if (error || !user) return res.status(401).json({ error: "Wrong username or password" });

  const ok = await checkPassword(password, user.pass_hash);
  if (!ok) return res.status(401).json({ error: "Wrong username or password" });

  const token = makeToken(user);
  res.json({
    token,
    user: { username: user.username, name: user.display_name, role: user.role },
  });
});

authRoutes.get("/me", requireAuth, (req, res) => {
  res.json({ user: { username: req.user.username, name: req.user.name, role: req.user.role } });
});
