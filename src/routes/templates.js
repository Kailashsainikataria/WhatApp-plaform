// ============================================================
//  routes/templates.js — manage WhatsApp message templates.
//    GET  /api/templates            list (optionally ?waba_id=)
//    POST /api/templates            create + submit to Meta
//    POST /api/templates/sync       pull latest statuses from Meta
//  Templates belong to a WhatsApp Business Account (WABA).
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";

export const templatesRoutes = express.Router();
templatesRoutes.use(requireAuth);
const T = (req) => req.user.tenant;
const GRAPH = "https://graph.facebook.com/v23.0";

// list
templatesRoutes.get("/", async (req, res) => {
  let q = db.from("cx_templates").select("*").eq("tenant_id", T(req));
  if (req.query.waba_id) q = q.eq("waba_id", req.query.waba_id);
  const { data, error } = await q.order("created_at", { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// helper: find a number row that belongs to a WABA (to get a token)
async function tokenForWaba(tenantId, wabaId) {
  const { data } = await db
    .from("cx_numbers")
    .select("access_token")
    .eq("tenant_id", tenantId)
    .eq("waba_id", wabaId)
    .limit(1)
    .maybeSingle();
  return data?.access_token || null;
}

// create + submit to Meta
// body: { waba_id, name, language, category, components }
//   components = Meta's template components array (header/body/footer/buttons)
templatesRoutes.post("/", async (req, res) => {
  const { waba_id, name, language, category, components } = req.body || {};
  if (!waba_id || !name || !category || !components) {
    return res.status(400).json({ error: "waba_id, name, category and components required" });
  }
  const token = await tokenForWaba(T(req), waba_id);
  if (!token) return res.status(400).json({ error: "No number/token found for this WhatsApp account" });

  // submit to Meta
  let metaStatus = "pending", rejectReason = null;
  try {
    const r = await fetch(`${GRAPH}/${waba_id}/message_templates`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: String(name).toLowerCase().replace(/\s+/g, "_"),
        language: language || "en",
        category: String(category).toUpperCase(),
        components,
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      rejectReason = d?.error?.message || `HTTP ${r.status}`;
      metaStatus = "rejected";
    } else {
      metaStatus = (d?.status || "PENDING").toLowerCase();
    }
  } catch (e) {
    rejectReason = e.message;
    metaStatus = "rejected";
  }

  const { data, error } = await db
    .from("cx_templates")
    .insert({
      tenant_id: T(req),
      waba_id,
      name: String(name).toLowerCase().replace(/\s+/g, "_"),
      language: language || "en",
      category: String(category).toUpperCase(),
      body_json: { components },
      status: metaStatus,
      reject_reason: rejectReason,
    })
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// sync statuses from Meta (call periodically or on demand)
templatesRoutes.post("/sync", async (req, res) => {
  const { waba_id } = req.body || {};
  if (!waba_id) return res.status(400).json({ error: "waba_id required" });
  const token = await tokenForWaba(T(req), waba_id);
  if (!token) return res.status(400).json({ error: "No token for this WhatsApp account" });

  try {
    const r = await fetch(`${GRAPH}/${waba_id}/message_templates?limit=200`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(400).json({ error: d?.error?.message || "sync failed" });

    let updated = 0;
    for (const t of d.data || []) {
      // upsert: insert templates we don't have yet, update ones we do
      const { error } = await db
        .from("cx_templates")
        .upsert(
          {
            tenant_id: T(req),
            waba_id,
            name: t.name,
            language: t.language || "en",
            category: (t.category || "MARKETING").toUpperCase(),
            body_json: { components: t.components || [] },
            status: (t.status || "approved").toLowerCase(),
          },
          { onConflict: "tenant_id,waba_id,name" }
        );
      if (!error) updated++;
    }
    res.json({ ok: true, updated, fromMeta: (d.data || []).length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
