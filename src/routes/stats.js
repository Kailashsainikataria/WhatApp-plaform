// ============================================================
//  routes/stats.js — dashboard numbers.
//    GET /api/stats  ->  {
//      numbers, leads, campaigns, repliesToday,
//      perCampaign: [{ id, name, leads, repliesToday }]
//    }
//  "repliesToday" counts DISTINCT leads that sent an inbound message today
//  (India time), not the raw message count.
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";

export const statsRoutes = express.Router();
statsRoutes.use(requireAuth);
const T = (req) => req.user.tenant;

// Start of "today" in IST (Asia/Kolkata, UTC+5:30), returned as an ISO string.
function istDayStartISO() {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;   // shift into IST
  const ist = new Date(istMs);
  ist.setUTCHours(0, 0, 0, 0);                            // midnight IST (as UTC clock)
  return new Date(ist.getTime() - 5.5 * 60 * 60 * 1000).toISOString(); // shift back to real UTC
}

statsRoutes.get("/", async (req, res) => {
  const tenant = T(req);
  try {
    const dayStart = istDayStartISO();

    const [numbersR, leadsR, campaignsR, convsR, bookingsR] = await Promise.all([
      db.from("cx_numbers").select("id", { count: "exact", head: true }).eq("tenant_id", tenant),
      db.from("cx_leads").select("id,group_id").eq("tenant_id", tenant),
      db.from("cx_campaigns").select("id,name,group_id").eq("tenant_id", tenant).order("created_at", { ascending: false }),
      db.from("cx_conversations").select("id,campaign_id,lead_id").eq("tenant_id", tenant),
      db.from("cx_bookings").select("id", { count: "exact", head: true }).eq("tenant_id", tenant).gte("created_at", istDayStartISO()),
    ]);

    const leads = leadsR.data || [];
    const campaigns = campaignsR.data || [];
    const convs = convsR.data || [];

    // leads-per-group (for campaign-wise lead counts)
    const leadsByGroup = {};
    for (const l of leads) {
      const g = l.group_id || "__none__";
      leadsByGroup[g] = (leadsByGroup[g] || 0) + 1;
    }

    // today's inbound messages -> distinct leads that replied, overall + per conversation
    const { data: inbound } = await db
      .from("cx_messages")
      .select("conversation_id")
      .eq("tenant_id", tenant)
      .eq("direction", "in")
      .gte("created_at", dayStart)
      .limit(5000);

    const convById = {};
    for (const c of convs) convById[c.id] = c;

    const repliedLeadsAll = new Set();
    const repliedLeadsByCampaign = {}; // campaignId -> Set(leadKey)
    for (const m of inbound || []) {
      const c = convById[m.conversation_id];
      if (!c) continue;
      const leadKey = c.lead_id || ("conv:" + c.id); // fall back to conversation if no lead linked
      repliedLeadsAll.add(leadKey);
      const camp = c.campaign_id || "__none__";
      (repliedLeadsByCampaign[camp] = repliedLeadsByCampaign[camp] || new Set()).add(leadKey);
    }

    const perCampaign = campaigns.map((c) => ({
      id: c.id,
      name: c.name,
      leads: c.group_id ? (leadsByGroup[c.group_id] || 0) : leads.length, // no group = master (all leads)
      repliesToday: repliedLeadsByCampaign[c.id] ? repliedLeadsByCampaign[c.id].size : 0,
    }));

    res.json({
      numbers: numbersR.count || 0,
      leads: leads.length,
      campaigns: campaigns.length,
      repliesToday: repliedLeadsAll.size,
      bookingsToday: bookingsR.count || 0,
      perCampaign,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
