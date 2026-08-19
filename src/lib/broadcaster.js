// ============================================================
//  lib/broadcaster.js — the engine that runs a campaign:
//    - loads the campaign's number, template, lead group, agent
//    - sends the template to each lead (paced, to avoid 502s)
//    - records per-contact status in cx_campaign_sends
//    - never double-sends (unique campaign_id+lead_id)
//  Runs in the background after a campaign is started.
// ============================================================
import { db } from "../db.js";
import { sendTemplate, getNumber } from "../whatsapp/send.js";
import { upsertConversation } from "../whatsapp/store.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Pull the ordered variable names out of a template component's text.
// e.g. "Hi {{customer_name}}, welcome to {{company}}" -> ["customer_name","company"]
function paramsFromText(text) {
  return [...String(text || "").matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((m) => m[1].trim());
}

// Resolve a template parameter to a value from the lead.
// Matches by field name; anything containing "name" falls back to the lead name
// so a required parameter is never sent empty.
function pickValue(field, lead) {
  const k = String(field || "").toLowerCase();
  if (!k) return "";
  if (k === "company") return lead.company || "";
  if (k === "city") return lead.city || "";
  if (k === "status") return lead.status || "";
  if (k === "name" || k.includes("name")) return lead.name || "there";
  return lead.custom?.[k] ?? lead[k] ?? "";
}

// Build the template variables for a lead.
// The list of required variables is derived from the template body itself,
// so the number of parameters ALWAYS matches what Meta expects (avoids the
// "(#132000) Number of parameters does not match" error). Any explicit campaign
// mapping ({ headerVars:[{name,field}] }) overrides the auto field guess.
export function buildVars(mapping, lead, tpl) {
  const mapField = (list, pname) => (list || []).find((v) => v.name === pname)?.field || null;
  const comps = tpl?.body_json?.components || [];
  const out = {};

  for (const c of comps) {
    const type = String(c.type || "").toUpperCase();
    if (type !== "HEADER" && type !== "BODY") continue;
    // only TEXT-format headers carry text variables (image/video headers don't)
    if (type === "HEADER" && c.format && String(c.format).toUpperCase() !== "TEXT") continue;

    const names = paramsFromText(c.text);
    if (!names.length) continue;

    const explicit = type === "HEADER" ? mapping.headerVars : mapping.bodyVars;
    const list = names.map((pname) => ({
      name: pname,
      value: pickValue(mapField(explicit, pname) || pname, lead),
    }));
    if (type === "HEADER") out.headerVars = list;
    else out.bodyVars = list;
  }
  return out;
}

// keep the per-message gap sane: min 0.2s (rate limits), max 24h.
export function clampDelay(ms) {
  const v = Number(ms);
  if (!Number.isFinite(v)) return 350;
  return Math.min(Math.max(Math.round(v), 200), 24 * 60 * 60 * 1000);
}

// Send ONE campaign template to ONE lead: sends via Meta, records the send row
// (queued -> sent/failed via upsert), opens the conversation, logs the message.
// Shared by the immediate runner (fallback) and the scheduled dispatcher.
export async function sendCampaignMessage(camp, numberRow, tpl, lead) {
  const vars = buildVars(camp.var_mapping || {}, lead, tpl);
  const result = await sendTemplate(numberRow, lead.wa_id, tpl.name, tpl.language, vars);

  await db.from("cx_campaign_sends").upsert(
    {
      tenant_id: camp.tenant_id,
      campaign_id: camp.id,
      lead_id: lead.id,
      status: result.ok ? "sent" : "failed",
      wa_message_id: result.waMessageId || null,
      error: result.ok ? null : result.error,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "campaign_id,lead_id" }
  );

  if (result.ok) {
    const conv = await upsertConversation(camp.tenant_id, numberRow, lead.wa_id, lead.name);
    if (conv) {
      await db.from("cx_conversations")
        .update({ campaign_id: camp.id, active_agent_id: camp.agent_id || null })
        .eq("id", conv.id);
      await db.from("cx_leads").update({ status: "contacted" }).eq("id", lead.id);
      await db.from("cx_messages").insert({
        tenant_id: camp.tenant_id,
        conversation_id: conv.id,
        direction: "out",
        body: `[Template: ${tpl.name}]`,
        msg_type: "template",
        sent_by: "template",
        wa_message_id: result.waMessageId || null,
        status: "sent",
      });
      await db.from("cx_conversations")
        .update({ last_message_at: new Date().toISOString() })
        .eq("id", conv.id);
    }
  }
  return result;
}

// Load a campaign's number + template + leads (shared by both paths).
async function loadCampaignContext(tenantId, campaignId) {
  const { data: camp } = await db
    .from("cx_campaigns").select("*").eq("id", campaignId).eq("tenant_id", tenantId).single();
  if (!camp) return null;
  const numberRow = await getNumber(tenantId, camp.number_id);
  const { data: tpl } = await db.from("cx_templates").select("*").eq("id", camp.template_id).single();
  if (!numberRow || !tpl) {
    await db.from("cx_campaigns").update({ status: "failed" }).eq("id", campaignId);
    return null;
  }
  let lq = db.from("cx_leads").select("*").eq("tenant_id", tenantId);
  if (camp.group_id) lq = lq.eq("group_id", camp.group_id);
  const { data: leads } = await lq;
  return { camp, numberRow, tpl, leads: leads || [] };
}

// Read the per-message delay for a campaign (stored inside var_mapping so no
// extra DB column is needed).
export function delayOf(camp) {
  return clampDelay(camp?.var_mapping?._delay_ms);
}

// Queue every lead as a `queued` send and start the pacing clock. The dispatcher
// then releases them one every `delay` ms. No schema changes required — the
// delay + pacing clock live in the campaign's var_mapping jsonb.
export async function enqueueCampaign(tenantId, campaignId) {
  const ctx = await loadCampaignContext(tenantId, campaignId);
  if (!ctx) return;
  const { camp, leads } = ctx;
  if (!leads.length) {
    await db.from("cx_campaigns").update({ status: "completed" }).eq("id", campaignId);
    return;
  }
  const delay = delayOf(camp);

  // don't re-queue leads already handled (safe re-start)
  const { data: existing } = await db
    .from("cx_campaign_sends").select("lead_id,status").eq("campaign_id", campaignId);
  const done = new Set(
    (existing || []).filter((e) => ["sent", "delivered", "read", "replied", "queued"].includes(e.status)).map((e) => e.lead_id)
  );
  const rows = leads
    .filter((l) => !done.has(l.id))
    .map((l) => ({ tenant_id: tenantId, campaign_id: campaignId, lead_id: l.id, status: "queued" }));

  // reset the pacing clock to now (first message goes immediately, then every `delay`)
  const mapping = { ...(camp.var_mapping || {}), _next_due: Date.now() };
  await db.from("cx_campaigns").update({ status: "running", var_mapping: mapping }).eq("id", campaignId);

  if (rows.length) {
    await db.from("cx_campaign_sends").upsert(rows, { onConflict: "campaign_id,lead_id", ignoreDuplicates: true });
  } else {
    await db.from("cx_campaigns").update({ status: "completed" }).eq("id", campaignId);
  }
  console.log(`📣 campaign ${campaignId} queued ${rows.length} sends, one every ${delay}ms`);
}

// OPTION A (fallback, used only if the scheduled_at column isn't present):
// immediate loop with a fixed pace. Kept so broadcasts still work pre-migration.
export async function runCampaign(tenantId, campaignId) {
  const ctx = await loadCampaignContext(tenantId, campaignId);
  if (!ctx) return;
  const { camp, numberRow, tpl, leads } = ctx;
  if (!leads.length) {
    await db.from("cx_campaigns").update({ status: "completed" }).eq("id", campaignId);
    return;
  }
  await db.from("cx_campaigns").update({ status: "running" }).eq("id", campaignId);

  for (const lead of leads) {
    const { data: existing } = await db
      .from("cx_campaign_sends").select("id,status").eq("campaign_id", campaignId).eq("lead_id", lead.id).maybeSingle();
    if (existing && ["sent", "delivered", "read", "replied"].includes(existing.status)) continue;
    await sendCampaignMessage(camp, numberRow, tpl, lead);
    await sleep(350);
  }

  await db.from("cx_campaigns").update({ status: "completed" }).eq("id", campaignId);
  console.log(`📣 campaign ${campaignId} completed (${leads.length} leads)`);
}
