// ============================================================
//  routes/integrations.js — connect LLM keys + Google Calendar.
//    GET  /api/integrations              list connected (secrets masked)
//    POST /api/integrations              connect/update one
//    DELETE /api/integrations/:kind      disconnect
//    GET  /api/integrations/google/url   start Google Calendar OAuth
//    GET  /api/integrations/google/callback  OAuth return (saves tokens)
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";
import { googleAuthUrl, exchangeGoogleCode, googleConfigured } from "../lib/google.js";

export const integrationsRoutes = express.Router();
const T = (req) => req.user.tenant;

// mask secrets before returning to the browser
function maskInt(row) {
  const c = row.credentials || {};
  const masked = {};
  for (const k of Object.keys(c)) {
    const v = String(c[k] || "");
    masked[k] = v.length > 8 ? v.slice(0, 4) + "…" + v.slice(-4) : "set";
  }
  return { id: row.id, kind: row.kind, status: row.status, credentials: masked, created_at: row.created_at };
}

// ---- list ----
integrationsRoutes.get("/", requireAuth, async (req, res) => {
  const { data, error } = await db.from("cx_integrations").select("*").eq("tenant_id", T(req));
  if (error) return res.status(500).json({ error: error.message });
  res.json((data || []).map(maskInt));
});

// ---- connect/update (Claude key, OpenAI key) ----
// body: { kind:'claude'|'openai', credentials:{ api_key } }
integrationsRoutes.post("/", requireAuth, async (req, res) => {
  const { kind, credentials } = req.body || {};
  if (!kind || !credentials) return res.status(400).json({ error: "kind and credentials required" });
  const { data, error } = await db.from("cx_integrations").upsert(
    { tenant_id: T(req), kind, credentials, status: "connected" },
    { onConflict: "tenant_id,kind" }
  ).select("*").single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(maskInt(data));
});

integrationsRoutes.delete("/:kind", requireAuth, async (req, res) => {
  const { error } = await db.from("cx_integrations")
    .delete().eq("tenant_id", T(req)).eq("kind", req.params.kind);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// ---- Google Calendar OAuth ----
// Step 1: frontend opens this; we redirect the user to Google's consent screen.
integrationsRoutes.get("/google/url", requireAuth, (req, res) => {
  if (!googleConfigured()) {
    return res.status(400).json({ error: "Google Calendar isn't set up yet. The server needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (from a Google Cloud OAuth client) before you can connect." });
  }
  // we pass the tenant id in 'state' so the callback knows who to save for
  const url = googleAuthUrl(T(req));
  res.json({ url });
});

// Step 2: Google redirects back here with a code. Public route (no auth header
// from Google), tenant is carried in 'state'.
integrationsRoutes.get("/google/callback", async (req, res) => {
  const { code, state } = req.query;
  if (!code || !state) return res.status(400).send("Missing code/state");
  try {
    const tokens = await exchangeGoogleCode(code);
    await db.from("cx_integrations").upsert(
      { tenant_id: state, kind: "google_calendar", credentials: tokens, status: "connected" },
      { onConflict: "tenant_id,kind" }
    );
    res.send("<h3>Google Calendar connected ✅</h3>You can close this window and return to MyWhat_app.");
  } catch (e) {
    res.status(500).send("Google connect failed: " + e.message);
  }
});
