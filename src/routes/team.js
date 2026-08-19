// ============================================================
//  routes/team.js — team members for human handover.
//    GET    /api/team          list members
//    POST   /api/team          add member  { name, wa_id, role? }
//    PUT    /api/team/:id       edit
//    DELETE /api/team/:id       remove
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";

export const teamRoutes = express.Router();
teamRoutes.use(requireAuth);
const T = (req) => req.user.tenant;

teamRoutes.get("/", async (req, res) => {
  const { data, error } = await db
    .from("cx_team_members").select("*").eq("tenant_id", T(req))
    .order("created_at", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

teamRoutes.post("/", async (req, res) => {
  const { name, wa_id, role } = req.body || {};
  if (!name || !wa_id) return res.status(400).json({ error: "name and contact number required" });
  const { data, error } = await db.from("cx_team_members").insert({
    tenant_id: T(req),
    name,
    wa_id: String(wa_id).replace(/\D/g, ""),
    role: role || null,
  }).select("*").single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

teamRoutes.put("/:id", async (req, res) => {
  const fields = {};
  if (req.body.name !== undefined) fields.name = req.body.name;
  if (req.body.role !== undefined) fields.role = req.body.role;
  if (req.body.wa_id !== undefined && req.body.wa_id !== "") fields.wa_id = String(req.body.wa_id).replace(/\D/g, "");
  const { data, error } = await db.from("cx_team_members")
    .update(fields).eq("tenant_id", T(req)).eq("id", req.params.id).select("*").single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

teamRoutes.delete("/:id", async (req, res) => {
  const { error } = await db.from("cx_team_members")
    .delete().eq("tenant_id", T(req)).eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});
