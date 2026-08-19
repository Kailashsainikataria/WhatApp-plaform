// ============================================================
//  routes/files.js — agent attachments the AI can send to leads.
//    GET    /api/files?agent_id=   list files for an agent
//    POST   /api/files             multipart upload { file, agent_id, label }
//    DELETE /api/files/:id         remove file (row + disk)
//  Files are stored on disk under public/uploads (a persistent Docker
//  volume) and served over HTTPS so the WhatsApp API can fetch them by link.
// ============================================================
import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = path.join(__dirname, "..", "..", "public", "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function kindFromMime(m = "") {
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "document";
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || "").slice(0, 12);
    cb(null, crypto.randomBytes(16).toString("hex") + ext);
  },
});
const upload = multer({ storage, limits: { fileSize: 100 * 1024 * 1024 } }); // 100 MB

export const filesRoutes = express.Router();
filesRoutes.use(requireAuth);
const T = (req) => req.user.tenant;

function publicBase(req) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return "https://" + host;
}

filesRoutes.get("/", async (req, res) => {
  let q = db.from("cx_agent_files").select("*").eq("tenant_id", T(req));
  if (req.query.agent_id) q = q.eq("agent_id", req.query.agent_id);
  const { data, error } = await q.order("created_at", { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

filesRoutes.post("/", upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "file required" });
  const { agent_id, label } = req.body || {};
  const cleanup = () => fs.existsSync(req.file.path) && fs.unlinkSync(req.file.path);
  if (!label) { cleanup(); return res.status(400).json({ error: "label required" }); }

  const url = publicBase(req) + "/uploads/" + req.file.filename;
  const { data, error } = await db.from("cx_agent_files").insert({
    tenant_id: T(req),
    agent_id: agent_id || null,
    label,
    orig_name: req.file.originalname,
    mime: req.file.mimetype,
    kind: kindFromMime(req.file.mimetype),
    url,
  }).select("*").single();
  if (error) { cleanup(); return res.status(500).json({ error: error.message }); }
  res.json(data);
});

filesRoutes.delete("/:id", async (req, res) => {
  const { data: row } = await db.from("cx_agent_files")
    .select("url").eq("tenant_id", T(req)).eq("id", req.params.id).maybeSingle();
  const { error } = await db.from("cx_agent_files")
    .delete().eq("tenant_id", T(req)).eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  // best-effort disk cleanup
  try {
    if (row?.url) {
      const fname = row.url.split("/uploads/")[1];
      if (fname) { const p = path.join(UPLOAD_DIR, path.basename(fname)); if (fs.existsSync(p)) fs.unlinkSync(p); }
    }
  } catch {}
  res.json({ ok: true });
});
