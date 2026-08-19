// ============================================================
//  whatsapp/store.js — saving conversations & messages.
//  Shared by the webhook (incoming) and the sender (outgoing)
//  so all message history lives in one consistent place.
// ============================================================
import { db } from "../db.js";

// Insert a message row. Tolerant of the media_url column not existing yet
// (before migration 003 runs): retries without it rather than failing.
async function insertMessage(row) {
  let { error } = await db.from("cx_messages").insert(row);
  if (error && /media_url|column/i.test(error.message || "") && "media_url" in row) {
    const { media_url, ...rest } = row;
    ({ error } = await db.from("cx_messages").insert(rest));
  }
  if (error) console.error("message insert error:", error.message);
}

// Find the conversation for (number, contact), or create it.
// WhatsApp profile names are often junk handles (e.g. "ms8221488"). Use the
// profile name only when it looks like a real name; otherwise use the number.
function displayName(name, waId) {
  const t = (name || "").trim();
  const looksReal = t.length >= 2 && !/\d/.test(t) && /[a-zA-ZÀ-ɏऀ-ॿ]/.test(t);
  return looksReal ? t : waId;
}

// Find (or create) a lead group by name (used for inbound source buckets).
async function ensureGroup(tenantId, name) {
  const { data: existing } = await db
    .from("cx_lead_groups").select("id").eq("tenant_id", tenantId).eq("name", name).limit(1).maybeSingle();
  if (existing) return existing.id;
  const { data: created } = await db
    .from("cx_lead_groups").insert({ tenant_id: tenantId, name }).select("id").maybeSingle();
  return created?.id || null;
}

// `inbound` (optional) carries where a first-time contact came from:
//   { groupName, source, ad }  — set by the webhook from the ad referral.
export async function upsertConversation(tenantId, numberRow, waId, contactName, inbound = {}) {
  // try existing
  const { data: existing } = await db
    .from("cx_conversations")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("number_id", numberRow.id)
    .eq("wa_id", waId)
    .maybeSingle();

  if (existing) return existing;

  // try to link a known lead by number
  const { data: lead } = await db
    .from("cx_leads")
    .select("id, name")
    .eq("tenant_id", tenantId)
    .eq("wa_id", waId)
    .limit(1)
    .maybeSingle();

  let leadId = lead?.id || null;
  let leadName = lead?.name || null;
  const cleanName = displayName(contactName, waId);

  // NEW: if this contact isn't a lead yet (they messaged us first), auto-create
  // them in a CRM group named after where they came from:
  //   • from a Meta ad  -> "Ad: {ad headline}"
  //   • organic         -> "New {WABA number label}"
  // Name = the contact's real profile name, or their number if it's a junk handle.
  if (!leadId) {
    const fallback = `New ${numberRow.label || numberRow.display_number || "Number"}`;
    const groupName = inbound.groupName || fallback;
    const groupId = await ensureGroup(tenantId, groupName);
    const { data: newLead, error: leadErr } = await db
      .from("cx_leads")
      .insert({
        tenant_id: tenantId,
        wa_id: waId,
        name: cleanName,
        source: inbound.source || "inbound",
        group_id: groupId,
        status: "new",
        custom: inbound.ad ? { ad: inbound.ad } : {},
      })
      .select("id, name")
      .maybeSingle();
    if (!leadErr && newLead) { leadId = newLead.id; leadName = newLead.name; }
  }

  const { data: created, error } = await db
    .from("cx_conversations")
    .insert({
      tenant_id: tenantId,
      number_id: numberRow.id,
      wa_id: waId,
      contact_name: leadName || cleanName,
      lead_id: leadId,
      handled_by: "agent",
    })
    .select("*")
    .single();

  if (error) {
    console.error("upsertConversation error:", error.message);
    return null;
  }
  return created;
}

// Record an inbound message + refresh the 24h window timestamp.
export async function saveInbound(tenantId, conversation, body, msgType, waMessageId, mediaUrl = null) {
  await insertMessage({
    tenant_id: tenantId,
    conversation_id: conversation.id,
    direction: "in",
    body,
    msg_type: msgType || "text",
    wa_message_id: waMessageId || null,
    media_url: mediaUrl || null,
  });

  const now = new Date().toISOString();
  await db
    .from("cx_conversations")
    .update({
      last_inbound_at: now,
      last_message_at: now,
      unread: (conversation.unread || 0) + 1,
    })
    .eq("id", conversation.id);

  // also bump the lead's last_message if linked
  if (conversation.lead_id) {
    await db
      .from("cx_leads")
      .update({ last_message: body, last_at: now })
      .eq("id", conversation.lead_id);
  }
}

// Record an outbound message we sent.
export async function saveOutbound(tenantId, conversation, body, sentBy, waMessageId, status, mediaUrl = null, msgType = "text") {
  await insertMessage({
    tenant_id: tenantId,
    conversation_id: conversation.id,
    direction: "out",
    body,
    msg_type: msgType || "text",
    sent_by: sentBy || null,
    wa_message_id: waMessageId || null,
    status: status || "sent",
    media_url: mediaUrl || null,
  });
  await db
    .from("cx_conversations")
    .update({ last_message_at: new Date().toISOString() })
    .eq("id", conversation.id);
}

// Update delivery status (delivered/read/failed) from a status webhook.
// On failure, `errorText` (Meta's reason) is stored so it can be shown in the UI.
export async function updateMessageStatus(waMessageId, status, errorText = null) {
  if (!waMessageId) return;
  // update the message row (store the reason on failure). Tolerant of the
  // `error` column not existing yet (before migration): retries with status only.
  const msgUpd = { status };
  if (status === "failed" && errorText) msgUpd.error = errorText;
  const { error: e1 } = await db.from("cx_messages").update(msgUpd).eq("wa_message_id", waMessageId);
  if (e1 && "error" in msgUpd) {
    await db.from("cx_messages").update({ status }).eq("wa_message_id", waMessageId);
  }
  // also reflect on campaign sends if this id belongs to a broadcast
  const upd = { status, updated_at: new Date().toISOString() };
  if (status === "failed" && errorText) upd.error = errorText;
  await db.from("cx_campaign_sends").update(upd).eq("wa_message_id", waMessageId);
}
