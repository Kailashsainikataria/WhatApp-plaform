// ============================================================
//  whatsapp/handle-inbound.js — called when a real message arrives.
//  If the conversation is agent-handled and has an assigned agent,
//  run the agent and send its reply (respecting the 24h window).
//  If handled_by = 'human', do nothing (you're in control).
// ============================================================
import { db } from "../db.js";
import { runAgent } from "../lib/agent.js";
import { sendText, windowOpen } from "./send.js";
import { saveOutbound } from "./store.js";

export async function handleInbound(tenantId, numberRow, conversation, incomingText) {
  // human has taken over → AI stays silent
  if (conversation.handled_by === "human") return;

  const agentId = conversation.active_agent_id;
  if (!agentId) return; // no agent assigned → manual

  const { data: agent } = await db.from("cx_agents").select("*").eq("id", agentId).single();
  if (!agent || agent.status !== "active") return;

  // load the lead (for variables) — may be null if unknown contact
  let lead = { name: conversation.contact_name };
  if (conversation.lead_id) {
    const { data: l } = await db.from("cx_leads").select("*").eq("id", conversation.lead_id).single();
    if (l) lead = l;
  }

  // load recent history for context (enough to remember details across a long chat)
  const { data: msgs } = await db
    .from("cx_messages")
    .select("direction, body, created_at")
    .eq("conversation_id", conversation.id)
    .order("created_at", { ascending: false })
    .limit(30);
  const history = (msgs || [])
    .reverse()
    .map((m) => ({ role: m.direction === "in" ? "lead" : "agent", text: m.body }));

  // run the brain
  const { reply, action } = await runAgent({
    tenantId, agent, lead, conversation, history, incomingText, sandbox: false, numberRow,
  });

  // if the agent handed off, don't send an AI message
  if (action === "handoff") {
    console.log(`🙋 agent handed off conversation ${conversation.id} to human`);
    return;
  }

  // send the reply — only if the 24h window is open (it just received a msg, so it is)
  if (reply && windowOpen(conversation.last_inbound_at || new Date().toISOString())) {
    const result = await sendText(numberRow, conversation.wa_id, reply);
    if (result.ok) {
      await saveOutbound(tenantId, conversation, reply, `agent:${agent.name}`, result.waMessageId, "sent");
      console.log(`🤖 ${agent.name} replied to ${conversation.wa_id}`);
    } else {
      console.warn("agent reply send failed:", result.error);
    }
  }
}
