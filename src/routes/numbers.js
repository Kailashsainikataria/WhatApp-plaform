// ============================================================
//  routes/numbers.js — manage WhatsApp numbers (self-service).
//    GET    /api/numbers          list
//    POST   /api/numbers          add
//    PUT    /api/numbers/:id      edit
//    DELETE /api/numbers/:id      remove
//  Tokens are stored but never sent back to the browser.
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";

export const numbersRoutes = express.Router();
numbersRoutes.use(requireAuth);

// hide the access_token when returning to the frontend
function safe(n) {
  const { access_token, ...rest } = n;
  return { ...rest, has_token: !!access_token };
}

numbersRoutes.get("/", async (req, res) => {
  const { data, error } = await db
    .from("cx_numbers")
    .select("*")
    .eq("tenant_id", req.user.tenant)
    .order("created_at", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data.map(safe));
});

numbersRoutes.post("/", async (req, res) => {
  const { label, phone_number_id, waba_id, access_token, display_number } = req.body || {};
  if (!label || !phone_number_id || !waba_id || !access_token) {
    return res.status(400).json({ error: "label, phone_number_id, waba_id and access_token are required" });
  }
  const { data, error } = await db
    .from("cx_numbers")
    .insert({
      tenant_id: req.user.tenant,
      label, phone_number_id, waba_id, access_token, display_number: display_number || null,
    })
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(safe(data));
});

numbersRoutes.put("/:id", async (req, res) => {
  const fields = {};
  for (const k of ["label", "phone_number_id", "waba_id", "access_token", "display_number", "status"]) {
    if (req.body[k] !== undefined && req.body[k] !== "") fields[k] = req.body[k];
  }
  const { data, error } = await db
    .from("cx_numbers")
    .update(fields)
    .eq("tenant_id", req.user.tenant)
    .eq("id", req.params.id)
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(safe(data));
});

numbersRoutes.delete("/:id", async (req, res) => {
  const { error } = await db
    .from("cx_numbers")
    .delete()
    .eq("tenant_id", req.user.tenant)
    .eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});
