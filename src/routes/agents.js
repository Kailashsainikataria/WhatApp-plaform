// ============================================================
//  routes/agents.js — manage AI agents + test them safely.
//    GET    /api/agents           list
//    POST   /api/agents           create
//    PUT    /api/agents/:id        edit
//    DELETE /api/agents/:id        remove
//    POST   /api/agents/:id/test   sandbox chat (NO WhatsApp send)
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";
import { runAgent } from "../lib/agent.js";

export const agentRoutes = express.Router();
agentRoutes.use(requireAuth);
const T = (req) => req.user.tenant;

agentRoutes.get("/", async (req, res) => {
  const { data, error } = await db
    .from("cx_agents").select("*").eq("tenant_id", T(req))
    .order("created_at", { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

agentRoutes.post("/", async (req, res) => {
  const { name, model, purpose, prompt, tool_calendar, tool_crm_update, handoff_on_oos, handoff_member_id } = req.body || {};
  if (!name || !prompt) return res.status(400).json({ error: "name and prompt required" });
  const obj = {
    tenant_id: T(req),
    name,
    model: model || "claude-sonnet",
    purpose: purpose || null,
    prompt,
    tool_calendar: !!tool_calendar,
    tool_crm_update: tool_crm_update !== false,
    handoff_on_oos: handoff_on_oos !== false,
  };
  // only persist a handover assignment when one is set (safe before the migration adds the column)
  if (handoff_member_id) obj.handoff_member_id = handoff_member_id;
  const { data, error } = await db.from("cx_agents").insert(obj).select("*").single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

agentRoutes.put("/:id", async (req, res) => {
  const fields = {};
  for (const k of ["name","model","purpose","prompt","tool_calendar","tool_crm_update","handoff_on_oos","handoff_member_id","status"]) {
    if (req.body[k] === undefined) continue;
    // don't touch the handover column when it's being cleared (safe before the migration adds it)
    if (k === "handoff_member_id" && !req.body[k]) continue;
    fields[k] = req.body[k];
  }
  const { data, error } = await db.from("cx_agents")
    .update(fields).eq("tenant_id", T(req)).eq("id", req.params.id).select("*").single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

agentRoutes.delete("/:id", async (req, res) => {
  const { error } = await db.from("cx_agents")
    .delete().eq("tenant_id", T(req)).eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// ---- TEST SANDBOX ----
// body: { test_lead:{name,company,...}, history:[{role,text}], message }
// Runs the real agent brain but NEVER sends to WhatsApp.
agentRoutes.post("/:id/test", async (req, res) => {
  const { data: agent } = await db
    .from("cx_agents").select("*").eq("tenant_id", T(req)).eq("id", req.params.id).single();
  if (!agent) return res.status(404).json({ error: "Agent not found" });

  const testLead = req.body?.test_lead || { name: "Test Lead", company: "Test Co" };
  const history = req.body?.history || [];
  const message = req.body?.message || "";

  try {
    const result = await runAgent({
      tenantId: T(req),
      agent,
      lead: testLead,
      history,
      incomingText: message,
      sandbox: true, // tools are simulated, nothing is really booked/sent
    });
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
