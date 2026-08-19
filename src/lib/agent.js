// ============================================================
//  lib/agent.js — the AI brain.
//  Given a conversation + the lead + the agent config, it:
//    1. fills the agent's prompt with lead variables ({{lead_name}})
//    2. pulls relevant knowledge-base context (if any)
//    3. asks Claude for a reply, with tools (calendar, crm, handoff)
//    4. returns { reply, action } — caller decides to send or simulate
//  In sandbox mode, tools are simulated (nothing really happens).
// ============================================================
import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";
import { db } from "../db.js";
import { searchKnowledge } from "./knowledge.js";
import { sendTemplate, sendMedia } from "../whatsapp/send.js";
import { saveOutbound } from "../whatsapp/store.js";
import { getAvailableSlots, createEvent } from "./google.js";

const anthropic = new Anthropic({ apiKey: config.anthropicKey });

// The approved WhatsApp template used to alert a team member on handover.
// Create it in Meta with a BODY that has named params {{lead_name}} and {{reason}}.
const HANDOFF_TEMPLATE = process.env.HANDOFF_TEMPLATE || "handover_alert";
const HANDOFF_TEMPLATE_LANG = process.env.HANDOFF_TEMPLATE_LANG || "en";

// map our friendly model names -> real Claude model ids
const MODEL_MAP = {
  "claude-sonnet": "claude-sonnet-4-6",
  "claude-haiku": "claude-haiku-4-5-20251001",
  "claude-opus": "claude-opus-4-8",
};

// fill {{lead_name}}, {{lead_company}}, {{custom_field}} etc.
function fillVars(text, lead) {
  if (!text) return "";
  return text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_, key) => {
    const k = key.toLowerCase();
    if (k === "lead_name" || k === "name") return lead.name || "there";
    if (k === "lead_company" || k === "company") return lead.company || "";
    if (k === "lead_city" || k === "city") return lead.city || "";
    if (k === "lead_status" || k === "status") return lead.status || "";
    return lead.custom?.[k] ?? "";
  });
}

// the tools we expose to the agent (only those it's allowed to use)
function buildTools(agent, files = []) {
  const tools = [];
  // always available: capture the lead's real details when they share them
  tools.push({
    name: "save_lead_details",
    description:
      "Save the lead's real details the moment they share any of them — name, email, or phone. Call this IMMEDIATELY when the lead tells you their name, so the CRM shows their real name instead of their number.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The lead's real name" },
        email: { type: "string" },
        phone: { type: "string" },
      },
    },
  });
  if (files.length) {
    tools.push({
      name: "send_file",
      description:
        "Send one of the available files/documents to the lead — when the lead asks for it, or when your instructions tell you to. Pass the exact label of the file.",
      input_schema: {
        type: "object",
        properties: { label: { type: "string", description: "The label of the file to send" } },
        required: ["label"],
      },
    });
  }
  if (agent.tool_calendar) {
    tools.push({
      name: "check_availability",
      description: "Check the REAL open meeting slots on the calendar before offering any times. Always call this first; only offer times it returns. Never invent slots.",
      input_schema: { type: "object", properties: {} },
    });
    tools.push({
      name: "book_meeting",
      description: "Book the meeting once the lead picks one of the offered times. Use the exact start_time value from check_availability, and include the lead's name and email if you have them.",
      input_schema: {
        type: "object",
        properties: {
          start_time: { type: "string", description: "The exact ISO start_time from check_availability" },
          title: { type: "string" },
          attendee_name: { type: "string", description: "The lead's name if provided" },
          attendee_email: { type: "string", description: "The lead's email if provided" },
        },
        required: ["start_time"],
      },
    });
  }
  if (agent.tool_crm_update) {
    tools.push({
      name: "update_lead_status",
      description: "Update the lead's status as the conversation progresses.",
      input_schema: {
        type: "object",
        properties: { status: { type: "string", enum: ["interested","not_interested","booked","contacted"] } },
        required: ["status"],
      },
    });
  }
  if (agent.handoff_on_oos) {
    tools.push({
      name: "handoff_to_human",
      description: "Use ONLY when the lead asks something outside this agent's business purpose, or requests a human. Stops AI handling.",
      input_schema: { type: "object", properties: { reason: { type: "string" } } },
    });
  }
  return tools;
}

// execute a tool the model asked for. Returns a short result string.
async function execTool(name, input, ctx) {
  const { tenantId, lead, conversation, sandbox } = ctx;

  if (name === "send_file") {
    const files = ctx.files || [];
    const wanted = String(input.label || "").trim().toLowerCase();
    const file =
      files.find((f) => f.label.toLowerCase() === wanted) ||
      (wanted && files.find((f) => f.label.toLowerCase().includes(wanted)));
    if (!file) return `No file with label "${input.label}". Available: ${files.map((f) => f.label).join(", ") || "none"}.`;
    if (sandbox) return `Would send file "${file.label}" (${file.kind}) to the lead (simulated).`;
    if (!ctx.numberRow || !conversation?.wa_id) return "Cannot send the file right now.";
    const r = await sendMedia(ctx.numberRow, conversation.wa_id, file.kind, file.url, null, file.orig_name);
    if (!r.ok) return `Failed to send file: ${r.error}`;
    await saveOutbound(
      tenantId, conversation, file.orig_name || `[${file.kind}: ${file.label}]`,
      `agent:${ctx.agent?.name || "agent"}`, r.waMessageId, "sent", file.url, file.kind
    );
    return `Sent "${file.label}" to the lead.`;
  }

  if (name === "check_availability") {
    if (sandbox) return "Available: Tue 3:00 PM, Wed 11:00 AM (simulated).";
    const res = await getAvailableSlots(tenantId).catch((e) => ({ ok: false, error: e.message }));
    if (!res.ok) return `Cannot read the calendar right now (${res.error}). Ask the lead for a preferred time and use handoff_to_human to have a human confirm.`;
    if (!res.slots.length) return "No open slots in the next few days. Offer to check further out or hand off to a human.";
    // give the model both the label (to offer) and the exact start_time (to book with)
    return "Available slots (offer these labels; when booking, pass the matching start_time exactly):\n" +
      res.slots.map((s) => `• ${s.label}  —  start_time=${s.start_time}`).join("\n");
  }

  if (name === "book_meeting") {
    if (sandbox) return `Would book a meeting at ${input.start_time} (simulated).`;
    // create the real Google Calendar event
    const title = input.title || `Meeting with ${input.attendee_name || lead.name || "lead"} — MyWhat_app`;
    const desc = `Booked via MyWhat_app.\nLead: ${input.attendee_name || lead.name || ""}\nEmail: ${input.attendee_email || ""}\nWhatsApp: ${conversation?.wa_id || lead.wa_id || ""}`;
    const ev = await createEvent(tenantId, input.start_time, title, desc, input.attendee_email).catch((e) => ({ ok: false, error: e.message }));
    // record the booking internally regardless (so it's tracked even if calendar write fails)
    await db.from("cx_bookings").insert({
      tenant_id: tenantId,
      lead_id: lead.id || null,
      conversation_id: conversation?.id || null,
      start_time: input.start_time,
      gcal_event_id: ev.ok ? ev.eventId : null,
      status: "booked",
    });
    if (lead.id) await db.from("cx_leads").update({ status: "booked" }).eq("id", lead.id);
    ctx.action = "booked";
    if (!ev.ok) return `Recorded the booking, but the calendar event failed (${ev.error}). Tell the lead it's noted and a human will confirm.`;
    return `Meeting booked on the calendar for ${ev.label}. Confirm this to the lead.`;
  }

  if (name === "save_lead_details") {
    if (sandbox) return "Would save the lead's details (simulated).";
    const set = {};
    if (input.name && String(input.name).trim()) set.name = String(input.name).trim();
    if (lead.id) {
      const custom = { ...(lead.custom || {}) };
      if (input.email) custom.email = String(input.email).trim();
      if (input.phone) custom.phone = String(input.phone).replace(/[^\d+]/g, "");
      if (input.email || input.phone) set.custom = custom;
      if (Object.keys(set).length) await db.from("cx_leads").update(set).eq("id", lead.id);
    }
    // reflect the corrected name in the live chat header too
    if (set.name && conversation?.id) {
      await db.from("cx_conversations").update({ contact_name: set.name }).eq("id", conversation.id);
    }
    return `Saved lead details${set.name ? ` (name: ${set.name})` : ""}.`;
  }

  if (name === "update_lead_status") {
    if (!sandbox && lead.id) await db.from("cx_leads").update({ status: input.status }).eq("id", lead.id);
    ctx.action = `status:${input.status}`;
    return `Lead status set to ${input.status}.`;
  }

  if (name === "handoff_to_human") {
    const reason = input.reason || (ctx.incomingText ? `Lead asked: ${ctx.incomingText}` : "Lead requested a human.");
    if (!sandbox && conversation?.id) {
      const memberId = ctx.agent?.handoff_member_id || null;
      await db.from("cx_conversations")
        .update({ handled_by: "human", handoff_member_id: memberId })
        .eq("id", conversation.id);
      // alert the assigned team member on WhatsApp (requires an approved template)
      if (memberId && ctx.numberRow) {
        const { data: member } = await db.from("cx_team_members").select("*").eq("id", memberId).single();
        if (member?.wa_id) {
          await sendTemplate(ctx.numberRow, member.wa_id, HANDOFF_TEMPLATE, HANDOFF_TEMPLATE_LANG, {
            bodyVars: [
              { name: "lead_name", value: lead.name || conversation.wa_id || "a lead" },
              { name: "reason", value: String(reason).slice(0, 300) },
            ],
          }).catch((e) => console.warn("handover notify failed:", e.message));
        }
      }
    }
    ctx.action = "handoff";
    return "Handed off to a human. Stop replying.";
  }

  return "ok";
}

export async function runAgent({ tenantId, agent, lead, conversation = null, history = [], incomingText, sandbox = false, numberRow = null }) {
  const modelId = MODEL_MAP[agent.model] || MODEL_MAP["claude-sonnet"];

  // 1. system prompt with variables filled
  let system = fillVars(agent.prompt, lead);

  // 2. knowledge base context (if the agent has any)
  const knowledge = await searchKnowledge(tenantId, agent.id, incomingText).catch(() => []);
  if (knowledge.length) {
    system += "\n\n--- Business knowledge (use to answer accurately) ---\n" +
      knowledge.map((k) => k.content).join("\n---\n");
  }

  // 3. files this agent can send (if any) — the model sends them via send_file
  let files = [];
  if (agent.id) {
    const { data } = await db.from("cx_agent_files").select("*").eq("agent_id", agent.id);
    files = data || [];
  }
  if (files.length) {
    system += "\n\n--- Files you can send (use the send_file tool with the label) ---\n" +
      files.map((f) => `• "${f.label}" (${f.kind}${f.orig_name ? `, ${f.orig_name}` : ""})`).join("\n");
  }

  // current date/time so the agent reasons about today/tomorrow/this week correctly
  const nowIST = new Date().toLocaleString("en-US", {
    timeZone: "Asia/Kolkata", weekday: "long", year: "numeric", month: "long", day: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true,
  });
  system += `\n\nCURRENT DATE & TIME: ${nowIST} (Asia/Kolkata, IST). Always use this real date when the lead mentions today, tomorrow, this week, a weekday, or a date — never guess the day or date.`;

  // memory: don't re-ask for things the lead already gave
  system += `\n\nRemember every detail the lead has given earlier in THIS conversation — their name, email, phone, chosen meeting time, and preferences. Never ask again for information the lead has already provided; if you have their details and a chosen time, proceed to book.`;

  // capture the real name into the CRM
  system += `\n\nThe moment the lead tells you their name (or email/phone), call save_lead_details with it — the CRM currently shows their phone number, and this replaces it with their real name.`;

  // calendar guardrail
  if (agent.tool_calendar) {
    system += `\n\nFor scheduling: ALWAYS call check_availability to get real open slots before offering any time — never make up slots. Offer only the returned times. Once the lead picks one and you have their name/email, call book_meeting with the exact start_time.`;
  }

  // a guardrail to keep the agent task-specific (Meta compliance)
  system += `\n\nStay strictly within your stated business purpose. Keep replies short and natural for WhatsApp. If asked something outside your purpose, use handoff_to_human.`;

  // 3. build the message history for Claude
  const messages = [];
  for (const h of history) {
    messages.push({ role: h.role === "agent" ? "assistant" : "user", content: h.text });
  }
  if (incomingText) messages.push({ role: "user", content: incomingText });
  if (messages.length === 0) messages.push({ role: "user", content: "(start the conversation)" });

  const tools = buildTools(agent, files);
  const ctx = { tenantId, lead, conversation, sandbox, action: null, numberRow, files, agent, incomingText };

  // 4. call Claude; allow up to 4 tool round-trips
  let reply = "";
  for (let turn = 0; turn < 5; turn++) {
    const resp = await anthropic.messages.create({
      model: modelId,
      max_tokens: 600,
      system,
      messages,
      ...(tools.length ? { tools } : {}),
    });

    const toolUses = resp.content.filter((b) => b.type === "tool_use");
    const texts = resp.content.filter((b) => b.type === "text").map((b) => b.text).join(" ").trim();
    if (texts) reply = texts;

    if (toolUses.length === 0) break; // model is done

    // run the tools, feed results back
    messages.push({ role: "assistant", content: resp.content });
    const toolResults = [];
    for (const tu of toolUses) {
      const out = await execTool(tu.name, tu.input || {}, ctx);
      toolResults.push({ type: "tool_result", tool_use_id: tu.id, content: out });
    }
    messages.push({ role: "user", content: toolResults });

    if (ctx.action === "handoff") { reply = reply || "Let me connect you with someone from our team."; break; }
  }

  return { reply: reply || "…", action: ctx.action };
}
