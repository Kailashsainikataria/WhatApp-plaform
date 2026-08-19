// ============================================================
//  routes/leads.js — lead groups, custom fields, leads, bulk upload.
//    Groups:        GET/POST /api/leads/groups
//    Custom fields: GET/POST /api/leads/fields
//    Leads:         GET /api/leads        (optional ?group_id=)
//                   POST /api/leads       (single add)
//                   PUT /api/leads/:id    (edit / change status)
//                   DELETE /api/leads/:id
//                   POST /api/leads/bulk  (array of leads -> insert many)
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";
import { buildVars } from "../lib/broadcaster.js";
import { getNumber, sendTemplate } from "../whatsapp/send.js";
import { upsertConversation } from "../whatsapp/store.js";

export const leadsRoutes = express.Router();
leadsRoutes.use(requireAuth);

const T = (req) => req.user.tenant;

// ---------- SEND A TEMPLATE TO ONE LEAD ----------
// body: { number_id, template_id, agent_id? } — like a one-person broadcast.
leadsRoutes.post("/:id/send-template", async (req, res) => {
  const tenantId = T(req);
  const { number_id, template_id, agent_id } = req.body || {};
  if (!number_id || !template_id) return res.status(400).json({ error: "number_id and template_id required" });

  const { data: lead } = await db.from("cx_leads").select("*").eq("tenant_id", tenantId).eq("id", req.params.id).single();
  if (!lead) return res.status(404).json({ error: "Lead not found" });
  const numberRow = await getNumber(tenantId, number_id);
  if (!numberRow) return res.status(400).json({ error: "Number not found" });
  const { data: tpl } = await db.from("cx_templates").select("*").eq("id", template_id).eq("tenant_id", tenantId).single();
  if (!tpl) return res.status(400).json({ error: "Template not found" });

  const vars = buildVars({}, lead, tpl);
  const result = await sendTemplate(numberRow, lead.wa_id, tpl.name, tpl.language, vars);
  if (!result.ok) return res.status(400).json({ error: result.error });

  // open/refresh the conversation and record the sent template so it shows in the inbox
  const conv = await upsertConversation(tenantId, numberRow, lead.wa_id, lead.name);
  if (conv) {
    await db.from("cx_conversations")
      .update({ active_agent_id: agent_id || null, last_message_at: new Date().toISOString() })
      .eq("id", conv.id);
    await db.from("cx_messages").insert({
      tenant_id: tenantId,
      conversation_id: conv.id,
      direction: "out",
      body: `[Template: ${tpl.name}]`,
      msg_type: "template",
      sent_by: "template",
      wa_message_id: result.waMessageId || null,
      status: "sent",
    });
    if (lead.status === "new") await db.from("cx_leads").update({ status: "contacted" }).eq("id", lead.id);
  }
  res.json({ ok: true, waMessageId: result.waMessageId });
});

// ---------- GROUPS ----------
leadsRoutes.get("/groups", async (req, res) => {
  const { data, error } = await db
    .from("cx_lead_groups")
    .select("*")
    .eq("tenant_id", T(req))
    .order("created_at", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

leadsRoutes.post("/groups", async (req, res) => {
  const { name } = req.body || {};
  if (!name) return res.status(400).json({ error: "Group name required" });
  const { data, error } = await db
    .from("cx_lead_groups")
    .insert({ tenant_id: T(req), name })
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// delete a group. Leads in it survive (their group_id is set to null by the FK);
// custom fields scoped only to this group are removed.
leadsRoutes.delete("/groups/:id", async (req, res) => {
  const { error } = await db
    .from("cx_lead_groups")
    .delete()
    .eq("tenant_id", T(req))
    .eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// ---------- CUSTOM FIELDS ----------
leadsRoutes.get("/fields", async (req, res) => {
  const { data, error } = await db
    .from("cx_lead_fields")
    .select("*")
    .eq("tenant_id", T(req))
    .order("sort_order", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

leadsRoutes.post("/fields", async (req, res) => {
  const { field_key, label, field_type, options, group_id } = req.body || {};
  if (!field_key || !label) return res.status(400).json({ error: "field_key and label required" });
  const { data, error } = await db
    .from("cx_lead_fields")
    .insert({
      tenant_id: T(req),
      field_key: String(field_key).toLowerCase().replace(/\s+/g, "_"),
      label,
      field_type: field_type || "text",
      options: options || [],
      group_id: group_id || null,
    })
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// ---------- LEADS ----------
leadsRoutes.get("/", async (req, res) => {
  let q = db.from("cx_leads").select("*").eq("tenant_id", T(req));
  if (req.query.group_id) q = q.eq("group_id", req.query.group_id);
  q = q.order("created_at", { ascending: false }).limit(2000);
  const { data, error } = await q;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

leadsRoutes.post("/", async (req, res) => {
  const { name, wa_id, company, city, source, group_id, custom, status } = req.body || {};
  if (!wa_id) return res.status(400).json({ error: "wa_id (number) required" });
  const { data, error } = await db
    .from("cx_leads")
    .insert({
      tenant_id: T(req),
      name: name || null,
      wa_id: String(wa_id).replace(/\D/g, ""),
      company: company || null,
      city: city || null,
      source: source || null,
      group_id: group_id || null,
      custom: custom || {},
      status: status || "new",
    })
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

leadsRoutes.put("/:id", async (req, res) => {
  const fields = {};
  for (const k of ["name", "company", "city", "source", "group_id", "custom", "status", "last_message", "wa_id"]) {
    if (req.body[k] !== undefined) fields[k] = req.body[k];
  }
  if (fields.wa_id !== undefined) fields.wa_id = String(fields.wa_id).replace(/\D/g, "");
  const { data, error } = await db
    .from("cx_leads")
    .update(fields)
    .eq("tenant_id", T(req))
    .eq("id", req.params.id)
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

leadsRoutes.delete("/:id", async (req, res) => {
  const { error } = await db
    .from("cx_leads")
    .delete()
    .eq("tenant_id", T(req))
    .eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// ---------- BULK UPLOAD ----------
// Frontend parses the CSV/Excel and posts an array of rows here.
// Each row: { name, wa_id, company?, city?, source?, custom? }
leadsRoutes.post("/bulk", async (req, res) => {
  const { group_id, rows } = req.body || {};
  if (!Array.isArray(rows) || rows.length === 0) {
    return res.status(400).json({ error: "rows array required" });
  }
  const clean = rows
    .filter((r) => r.wa_id)
    .map((r) => ({
      tenant_id: T(req),
      group_id: group_id || null,
      name: r.name || null,
      wa_id: String(r.wa_id).replace(/\D/g, ""),
      company: r.company || null,
      city: r.city || null,
      source: r.source || "bulk_upload",
      custom: r.custom || {},
      status: "new",
    }))
    .filter((r) => r.wa_id.length >= 10);

  if (clean.length === 0) return res.status(400).json({ error: "No valid numbers found" });

  // upsert so re-uploading the same number in the same group won't duplicate
  const { data, error } = await db
    .from("cx_leads")
    .upsert(clean, { onConflict: "tenant_id,wa_id,group_id", ignoreDuplicates: true })
    .select("id");
  if (error) return res.status(500).json({ error: error.message });
  res.json({ inserted: data?.length || 0, received: rows.length, valid: clean.length });
});
