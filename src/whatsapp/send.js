// ============================================================
//  whatsapp/send.js — sending messages through Meta Cloud API.
//  Two kinds:
//    - sendTemplate: approved template (used for broadcasts / cold)
//    - sendText:     free-text (only valid inside the 24h window)
//  Each number carries its own phone_number_id + access_token,
//  so sending is always scoped to the chosen WhatsApp number.
// ============================================================
import { db } from "../db.js";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

const GRAPH = "https://graph.facebook.com/v23.0";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = path.join(__dirname, "..", "..", "public", "uploads");
const PUBLIC_BASE = (process.env.PUBLIC_BASE_URL || "http://localhost:8080").replace(/\/$/, "");

function extFromMime(m = "") {
  const map = {
    "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif",
    "video/mp4": ".mp4", "video/3gpp": ".3gp", "audio/ogg": ".ogg", "audio/mpeg": ".mp3",
    "audio/mp4": ".m4a", "audio/amr": ".amr", "application/pdf": ".pdf", "text/plain": ".txt",
    "application/msword": ".doc", "application/vnd.ms-excel": ".xls",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  };
  return map[m] || "";
}

// Download an inbound media file from WhatsApp and store it locally, returning a
// public URL the frontend can view/download. Media URLs from Meta require the token.
export async function downloadMedia(numberRow, mediaId) {
  try {
    const metaRes = await fetch(`${GRAPH}/${mediaId}`, { headers: { Authorization: `Bearer ${numberRow.access_token}` } });
    const meta = await metaRes.json().catch(() => ({}));
    if (!metaRes.ok || !meta.url) return null;
    const binRes = await fetch(meta.url, { headers: { Authorization: `Bearer ${numberRow.access_token}` } });
    if (!binRes.ok) return null;
    const buf = Buffer.from(await binRes.arrayBuffer());
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const fname = crypto.randomBytes(16).toString("hex") + extFromMime(meta.mime_type);
    fs.writeFileSync(path.join(UPLOAD_DIR, fname), buf);
    return { url: PUBLIC_BASE + "/uploads/" + fname, mime: meta.mime_type };
  } catch (e) {
    console.error("downloadMedia error:", e.message);
    return null;
  }
}

// Low-level POST to Meta for a given number.
async function metaSend(numberRow, payload) {
  const url = `${GRAPH}/${numberRow.phone_number_id}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${numberRow.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    const code = data?.error?.code;
    return { ok: false, error: msg, code, raw: data };
  }
  // Meta returns the new message id here
  const waMessageId = data?.messages?.[0]?.id || null;
  return { ok: true, waMessageId, raw: data };
}

// ---- Send an approved template ----
// componentsSpec describes variables, e.g.:
//   { headerVars: [{ name:'customer_name', value:'Jane' }],
//     bodyVars:   [{ name:'count', value:'5' }] }
// Pass named vars (parameter_name) — matches how your templates are built.
export async function sendTemplate(numberRow, toWaId, templateName, language, componentsSpec = {}) {
  const components = [];

  // Build a single parameter. Named templates ({{customer_name}}) carry a
  // parameter_name; positional templates ({{1}}) must NOT — Meta rejects a
  // parameter_name on positional params.
  const mkParam = (v) => {
    const p = { type: "text", text: String(v.value ?? "") };
    if (v.name && !/^\d+$/.test(String(v.name).trim())) p.parameter_name = String(v.name);
    return p;
  };

  if (componentsSpec.headerVars?.length) {
    components.push({ type: "header", parameters: componentsSpec.headerVars.map(mkParam) });
  }
  if (componentsSpec.bodyVars?.length) {
    components.push({ type: "body", parameters: componentsSpec.bodyVars.map(mkParam) });
  }

  const payload = {
    messaging_product: "whatsapp",
    to: String(toWaId),
    type: "template",
    template: {
      name: templateName,
      language: { code: language || "en" },
      ...(components.length ? { components } : {}),
    },
  };

  return metaSend(numberRow, payload);
}

// ---- Send a media message by public link (document/image/video/audio) ----
// Used by agents to send an uploaded file to a lead (inside the 24h window).
export async function sendMedia(numberRow, toWaId, kind, link, caption, filename) {
  const k = ["document", "image", "video", "audio"].includes(kind) ? kind : "document";
  const media = { link };
  if (caption && k !== "audio") media.caption = caption;
  if (k === "document" && filename) media.filename = filename;
  const payload = {
    messaging_product: "whatsapp",
    to: String(toWaId),
    type: k,
    [k]: media,
  };
  return metaSend(numberRow, payload);
}

// ---- Send a free-text message (24h window only) ----
export async function sendText(numberRow, toWaId, text) {
  const payload = {
    messaging_product: "whatsapp",
    to: String(toWaId),
    type: "text",
    text: { preview_url: true, body: String(text) },
  };
  return metaSend(numberRow, payload);
}

// ---- Helper: is the 24h free-text window open for a conversation? ----
export function windowOpen(lastInboundAt) {
  if (!lastInboundAt) return false;
  const last = new Date(lastInboundAt).getTime();
  return Date.now() - last < 24 * 60 * 60 * 1000;
}

// ---- Fetch a number row (with token) by its id, scoped to tenant ----
export async function getNumber(tenantId, numberId) {
  const { data, error } = await db
    .from("cx_numbers")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("id", numberId)
    .single();
  if (error) return null;
  return data;
}

// ---- Fetch a number row by its Meta phone_number_id (for incoming webhooks) ----
export async function getNumberByPhoneId(phoneNumberId) {
  const { data, error } = await db
    .from("cx_numbers")
    .select("*")
    .eq("phone_number_id", phoneNumberId)
    .single();
  if (error) return null;
  return data;
}
