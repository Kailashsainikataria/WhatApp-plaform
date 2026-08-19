// ============================================================
//  lib/dispatcher.js — the scheduled-broadcast worker.
//  Every few seconds it looks at each RUNNING campaign and, if
//  enough time has passed since the last message (the per-campaign
//  delay), releases the next queued message. The pacing clock
//  (`_next_due`) lives in the campaign's var_mapping, so this needs
//  NO schema changes and survives restarts: after any deploy/reboot
//  it resumes releasing due messages on schedule.
// ============================================================
import { db } from "../db.js";
import { getNumber } from "../whatsapp/send.js";
import { sendCampaignMessage, delayOf } from "./broadcaster.js";

const INTERVAL_MS = 3000; // check every 3s
const BATCH = 40;         // max messages released per campaign per tick (catch-up cap)

let ticking = false;

async function processRunningCampaigns() {
  const now = Date.now();
  const { data: running } = await db.from("cx_campaigns").select("*").eq("status", "running");
  if (!running || !running.length) return;

  for (const camp of running) {
    const delay = delayOf(camp);
    let nextDue = Number(camp.var_mapping?._next_due) || now;
    let sent = 0;
    let numberRow = null, tpl = null;

    while (now >= nextDue && sent < BATCH) {
      // grab one still-queued send for this campaign
      const { data: q } = await db
        .from("cx_campaign_sends").select("*").eq("campaign_id", camp.id).eq("status", "queued").limit(1).maybeSingle();
      if (!q) {
        await db.from("cx_campaigns").update({ status: "completed" }).eq("id", camp.id);
        console.log(`📣 campaign ${camp.id} completed (all sends processed)`);
        break;
      }

      if (!numberRow) numberRow = await getNumber(camp.tenant_id, camp.number_id);
      if (!tpl) { const { data } = await db.from("cx_templates").select("*").eq("id", camp.template_id).single(); tpl = data || null; }

      const stamp = new Date().toISOString();
      if (!numberRow || !tpl) {
        await db.from("cx_campaign_sends").update({ status: "failed", error: "number or template missing", updated_at: stamp }).eq("id", q.id);
      } else {
        const { data: lead } = await db.from("cx_leads").select("*").eq("id", q.lead_id).single();
        if (!lead) {
          await db.from("cx_campaign_sends").update({ status: "failed", error: "lead deleted", updated_at: stamp }).eq("id", q.id);
        } else {
          try { await sendCampaignMessage(camp, numberRow, tpl, lead); }
          catch (e) { await db.from("cx_campaign_sends").update({ status: "failed", error: e.message, updated_at: stamp }).eq("id", q.id); }
        }
      }
      sent++;
      nextDue += delay; // advance the schedule by one gap
    }

    if (sent > 0) {
      const mapping = { ...(camp.var_mapping || {}), _next_due: nextDue };
      await db.from("cx_campaigns").update({ var_mapping: mapping }).eq("id", camp.id);
    }
  }
}

async function tick() {
  if (ticking) return;
  ticking = true;
  try { await processRunningCampaigns(); }
  catch (e) { console.error("dispatcher error:", e.message); }
  ticking = false;
}

export function startDispatcher() {
  setInterval(tick, INTERVAL_MS);
  console.log("⏱️  broadcast dispatcher started (checks every " + INTERVAL_MS / 1000 + "s)");
}
