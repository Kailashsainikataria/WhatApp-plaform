// ============================================================
//  whatsapp/webhook.js — receives everything Meta sends:
//    GET  → one-time verification handshake
//    POST → incoming messages + delivery statuses
//  Incoming messages are saved, then (later) handed to the
//  assigned agent. For now we save them; the agent engine
//  plugs in here in the next build step.
// ============================================================
import express from "express";
import { config } from "../config.js";
import { getNumberByPhoneId, downloadMedia } from "./send.js";
import {
  upsertConversation,
  saveInbound,
  updateMessageStatus,
} from "./store.js";
import { handleInbound } from "./handle-inbound.js";

export const whatsappWebhook = express.Router();

// ---- GET: Meta verification handshake ----
whatsappWebhook.get("/", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode === "subscribe" && token === config.whatsappVerifyToken) {
    console.log("✅ WhatsApp webhook verified");
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

// ---- POST: incoming events ----
whatsappWebhook.post("/", async (req, res) => {
  // Always 200 fast so Meta doesn't retry; process after.
  res.sendStatus(200);

  try {
    const entry = req.body?.entry?.[0];
    const change = entry?.changes?.[0];
    const value = change?.value;
    if (!value) return;

    const phoneNumberId = value?.metadata?.phone_number_id;
    if (!phoneNumberId) return;

    // which of our numbers received this?
    const numberRow = await getNumberByPhoneId(phoneNumberId);
    if (!numberRow) {
      console.warn("Webhook for unknown phone_number_id:", phoneNumberId);
      return;
    }
    const tenantId = numberRow.tenant_id;

    // ----- incoming messages -----
    if (value.messages?.length) {
      const contactName = value.contacts?.[0]?.profile?.name || null;
      for (const m of value.messages) {
        const waId = m.from;
        const waMessageId = m.id;
        const msgType = m.type;

        // media messages (image/document/video/audio/sticker): download + host locally
        const mediaObj = m.image || m.document || m.video || m.audio || m.sticker || m.voice;
        let mediaUrl = null;
        let body;
        if (mediaObj && mediaObj.id) {
          const dl = await downloadMedia(numberRow, mediaObj.id);
          if (dl) mediaUrl = dl.url;
          body = m.document?.filename || mediaObj.caption || `[${msgType}]`;
        } else {
          body =
            m.text?.body ??
            m.button?.text ??
            m.interactive?.button_reply?.title ??
            m.interactive?.list_reply?.title ??
            `[${msgType}]`;
        }

        // Where did this first-time contact come from?
        //   1) Meta Click-to-WhatsApp ad -> "Ad: {headline}" (from the referral)
        //   2) Google/website wa.me link with a [ref:CODE] tag -> group by CODE
        //   3) organic -> "New {WABA label}"
        const ref = m.referral;
        let inbound = {};
        let leadBody = body; // body shown in the inbox (tag stripped)
        if (ref && (ref.source_type === "ad" || ref.headline || ref.source_id)) {
          const headline = String(ref.headline || ref.source_id || "Meta Ad").slice(0, 60);
          inbound = {
            groupName: `Ad: ${headline}`,
            source: "meta_ad",
            ad: { source_id: ref.source_id || null, headline: ref.headline || null, source_url: ref.source_url || null, ctwa_clid: ref.ctwa_clid || null },
          };
        } else {
          // tracking tag from a wa.me prefilled message, e.g. "...[ref:Google Ads - Tender]"
          const tag = /\[ref:\s*([^\]]{1,60})\]/i.exec(body || "");
          if (tag) {
            inbound = { groupName: tag[1].trim(), source: "link" };
            leadBody = (body.replace(tag[0], "").replace(/\s{2,}/g, " ").trim()) || `[${msgType}]`;
          }
        }

        const conversation = await upsertConversation(
          tenantId,
          numberRow,
          waId,
          contactName,
          inbound
        );
        if (!conversation) continue;

        await saveInbound(tenantId, conversation, leadBody, msgType, waMessageId, mediaUrl);

        // re-load conversation to get the fresh last_inbound_at + agent
        const { data: freshConv } = await import("../db.js").then(({ db }) =>
          db.from("cx_conversations").select("*").eq("id", conversation.id).single()
        );
        // let the assigned agent reply (if agent-handled)
        handleInbound(tenantId, numberRow, freshConv || conversation, leadBody)
          .catch((e) => console.error("agent handle error:", e.message));

        console.log(`📥 inbound from ${waId}: ${body}`);
      }
    }

    // ----- delivery statuses (sent/delivered/read/failed) -----
    if (value.statuses?.length) {
      for (const s of value.statuses) {
        const err = s.errors?.[0];
        const errText = err ? (err.title || err.error_data?.details || err.message || `error ${err.code}`) : null;
        await updateMessageStatus(s.id, s.status, errText);
        if (s.status === "failed") {
          console.warn("✉️ message failed:", s.id, errText);
        }
      }
    }
  } catch (err) {
    console.error("Webhook processing error:", err.message);
  }
});
