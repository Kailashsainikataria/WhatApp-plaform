// ============================================================
//  routes/campaigns.js — broadcasts.
//    GET  /api/campaigns            list (with live counts)
//    POST /api/campaigns           create a campaign (draft)
//    POST /api/campaigns/:id/start  begin sending (background)
//    GET  /api/campaigns/:id/stats  per-status counts
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";
import { enqueueCampaign, clampDelay } from "../lib/broadcaster.js";

export const campaignRoutes = express.Router();
campaignRoutes.use(requireAuth);
const T = (req) => req.user.tenant;

campaignRoutes.get("/", async (req, res) => {
  const { data, error } = await db
    .from("cx_campaigns").select("*").eq("tenant_id", T(req))
    .order("created_at", { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// create as draft: { name, number_id, template_id, group_id, agent_id, var_mapping, send_delay_ms }
campaignRoutes.post("/", async (req, res) => {
  const { name, number_id, template_id, group_id, agent_id, var_mapping, send_delay_ms } = req.body || {};
  if (!name || !number_id || !template_id) {
    return res.status(400).json({ error: "name, number_id and template_id required" });
  }
  const obj = {
    tenant_id: T(req),
    name, number_id, template_id,
    group_id: group_id || null,
    agent_id: agent_id || null,
    // pacing lives inside var_mapping so no extra DB column is needed
    var_mapping: { ...(var_mapping || {}), _delay_ms: clampDelay(send_delay_ms) },
    status: "draft",
  };
  const { data, error } = await db.from("cx_campaigns").insert(obj).select("*").single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// start sending — runs in the background, returns immediately
campaignRoutes.post("/:id/start", async (req, res) => {
  const tenantId = T(req);
  const { data: camp } = await db
    .from("cx_campaigns").select("id,status").eq("tenant_id", tenantId).eq("id", req.params.id).single();
  if (!camp) return res.status(404).json({ error: "Campaign not found" });
  if (camp.status === "running") return res.status(400).json({ error: "Already running" });

  // fire and forget — queue the sends; the dispatcher paces them by the delay
  enqueueCampaign(tenantId, req.params.id).catch((e) => console.error("enqueue error:", e.message));
  res.json({ ok: true, message: "Broadcast scheduled" });
});

// delete a campaign (removes its send records via cascade; conversations keep
// their history but lose the campaign link). Tenant-scoped, so it disappears
// for every user on the account.
campaignRoutes.delete("/:id", async (req, res) => {
  const { error } = await db
    .from("cx_campaigns").delete().eq("tenant_id", T(req)).eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// live stats
campaignRoutes.get("/:id/stats", async (req, res) => {
  const tenantId = T(req);
  const { data, error } = await db
    .from("cx_campaign_sends").select("status,error").eq("campaign_id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  const counts = { queued: 0, sent: 0, delivered: 0, read: 0, replied: 0, failed: 0, total: data.length };
  const failMap = {};
  for (const r of data) {
    counts[r.status] = (counts[r.status] || 0) + 1;
    if (r.status === "failed") {
      const reason = r.error || "Unknown reason";
      failMap[reason] = (failMap[reason] || 0) + 1;
    }
  }
  // per-reason breakdown of failures, most common first
  counts.failReasons = Object.entries(failMap)
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);

  // "replied" is derived live from real inbound messages so it keeps updating as
  // leads reply after the broadcast (the frontend keeps polling for 72h).
  const { data: convs } = await db
    .from("cx_conversations").select("id").eq("tenant_id", tenantId).eq("campaign_id", req.params.id);
  const convIds = (convs || []).map((c) => c.id);
  if (convIds.length) {
    const { data: inbound } = await db
      .from("cx_messages").select("conversation_id").eq("tenant_id", tenantId).eq("direction", "in").in("conversation_id", convIds);
    counts.replied = new Set((inbound || []).map((m) => m.conversation_id)).size;
  }
  res.json(counts);
});
