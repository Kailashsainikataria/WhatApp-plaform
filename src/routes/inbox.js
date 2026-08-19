// ============================================================
//  routes/inbox.js — the live inbox for the frontend.
//    GET    /api/inbox                 list conversations (?number_id= &group filter via campaign)
//    GET    /api/inbox/:id/messages     messages in a conversation
//    POST   /api/inbox/:id/takeover     human takes over (agent stops)
//    POST   /api/inbox/:id/handback     give the chat back to the agent
//    POST   /api/inbox/:id/reply        human sends a free-text reply
//    DELETE /api/inbox/:id              delete this chat (and optionally the lead)
// ============================================================
import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";
import { getNumber, sendText, sendMedia, windowOpen } from "../whatsapp/send.js";
import { saveOutbound } from "../whatsapp/store.js";

export const inboxRoutes = express.Router();
inboxRoutes.use(requireAuth);
const T = (req) => req.user.tenant;

// ---- media upload config (send a file/photo from the PC to a lead) ----
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = path.join(__dirname, "..", "..", "public", "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString("hex") + path.extname(file.originalname || "").slice(0, 12)),
});
const upload = multer({ storage, limits: { fileSize: 100 * 1024 * 1024 } });
const kindFromMime = (m = "") => m.startsWith("image/") ? "image" : m.startsWith("video/") ? "video" : m.startsWith("audio/") ? "audio" : "document";
const publicBase = (req) => process.env.PUBLIC_BASE_URL ? process.env.PUBLIC_BASE_URL.replace(/\/$/, "") : "https://" + (req.headers["x-forwarded-host"] || req.headers.host);

// list conversations (most recent first)
inboxRoutes.get("/", async (req, res) => {
  let q = db.from("cx_conversations").select("*").eq("tenant_id", T(req));
  if (req.query.number_id) q = q.eq("number_id", req.query.number_id);
  if (req.query.campaign_id) q = q.eq("campaign_id", req.query.campaign_id);
  const { data, error } = await q.order("last_message_at", { ascending: false, nullsFirst: false }).limit(300);
  if (error) return res.status(500).json({ error: error.message });
  // add window-open flag for each
  const out = (data || []).map((c) => ({ ...c, window_open: windowOpen(c.last_inbound_at) }));
  res.json(out);
});

// fresh state of a single conversation (for live 24h window + handled_by)
inboxRoutes.get("/:id", async (req, res) => {
  const { data, error } = await db
    .from("cx_conversations").select("*")
    .eq("tenant_id", T(req)).eq("id", req.params.id).single();
  if (error) return res.status(404).json({ error: "Not found" });
  res.json({ ...data, window_open: windowOpen(data.last_inbound_at) });
});

// messages in a conversation (also returns fresh window state)
inboxRoutes.get("/:id/messages", async (req, res) => {
  const { data, error } = await db
    .from("cx_messages").select("*")
    .eq("tenant_id", T(req)).eq("conversation_id", req.params.id)
    .order("created_at", { ascending: true }).limit(500);
  if (error) return res.status(500).json({ error: error.message });
  // clear unread
  await db.from("cx_conversations").update({ unread: 0 }).eq("id", req.params.id);
  // include fresh conversation state so the UI's 24h window is accurate
  const { data: conv } = await db.from("cx_conversations")
    .select("last_inbound_at,handled_by").eq("id", req.params.id).single();
  res.json({
    messages: data,
    window_open: conv ? windowOpen(conv.last_inbound_at) : false,
    handled_by: conv?.handled_by || "agent",
  });
});

// human takes over
inboxRoutes.post("/:id/takeover", async (req, res) => {
  const { error } = await db.from("cx_conversations")
    .update({ handled_by: "human" }).eq("tenant_id", T(req)).eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, handled_by: "human" });
});

// give back to the agent
inboxRoutes.post("/:id/handback", async (req, res) => {
  const { error } = await db.from("cx_conversations")
    .update({ handled_by: "agent" }).eq("tenant_id", T(req)).eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, handled_by: "agent" });
});

// human sends a reply (free-text, 24h window only)
inboxRoutes.post("/:id/reply", async (req, res) => {
  const { text } = req.body || {};
  if (!text) return res.status(400).json({ error: "text required" });

  const { data: conv } = await db.from("cx_conversations")
    .select("*").eq("tenant_id", T(req)).eq("id", req.params.id).single();
  if (!conv) return res.status(404).json({ error: "Conversation not found" });

  if (!windowOpen(conv.last_inbound_at)) {
    return res.status(400).json({ error: "24-hour window closed. Use a template to re-open." });
  }
  const numberRow = await getNumber(T(req), conv.number_id);
  if (!numberRow) return res.status(400).json({ error: "Number not found" });

  const result = await sendText(numberRow, conv.wa_id, text);
  if (!result.ok) return res.status(400).json({ error: result.error });

  await saveOutbound(T(req), conv, text, `human:${req.user.username}`, result.waMessageId, "sent");
  res.json({ ok: true });
});

// human sends a media file / photo / document (24h window only)
inboxRoutes.post("/:id/media", upload.single("file"), async (req, res) => {
  const cleanup = () => { try { req.file && fs.existsSync(req.file.path) && fs.unlinkSync(req.file.path); } catch {} };
  if (!req.file) return res.status(400).json({ error: "file required" });

  const { data: conv } = await db.from("cx_conversations")
    .select("*").eq("tenant_id", T(req)).eq("id", req.params.id).single();
  if (!conv) { cleanup(); return res.status(404).json({ error: "Conversation not found" }); }
  if (!windowOpen(conv.last_inbound_at)) { cleanup(); return res.status(400).json({ error: "24-hour window closed. Use a template to re-open." }); }

  const numberRow = await getNumber(T(req), conv.number_id);
  if (!numberRow) { cleanup(); return res.status(400).json({ error: "Number not found" }); }

  const kind = kindFromMime(req.file.mimetype);
  const url = publicBase(req) + "/uploads/" + req.file.filename;
  const result = await sendMedia(numberRow, conv.wa_id, kind, url, req.body?.caption || "", req.file.originalname);
  if (!result.ok) return res.status(400).json({ error: result.error });

  await saveOutbound(T(req), conv, req.file.originalname || `[${kind}]`, `human:${req.user.username}`, result.waMessageId, "sent", url, kind);
  res.json({ ok: true, url, kind });
});

// delete this chat — and optionally the lead — straight from the inbox
//   DELETE /api/inbox/:id            → removes the conversation + its messages
//   DELETE /api/inbox/:id?lead=true  → also deletes the linked lead record
inboxRoutes.delete("/:id", async (req, res) => {
  const tenantId = T(req);
  const alsoLead = req.query.lead === "true";

  const { data: conv } = await db.from("cx_conversations")
    .select("id, lead_id").eq("tenant_id", tenantId).eq("id", req.params.id).single();
  if (!conv) return res.status(404).json({ error: "Conversation not found" });

  // messages cascade-delete with the conversation (FK on delete cascade)
  const { error: delConv } = await db.from("cx_conversations")
    .delete().eq("tenant_id", tenantId).eq("id", conv.id);
  if (delConv) return res.status(500).json({ error: delConv.message });

  let leadDeleted = false;
  if (alsoLead && conv.lead_id) {
    const { error: delLead } = await db.from("cx_leads")
      .delete().eq("tenant_id", tenantId).eq("id", conv.lead_id);
    leadDeleted = !delLead;
  }

  res.json({ ok: true, chat_deleted: true, lead_deleted: leadDeleted });
});
