// ============================================================
//  routes/knowledge.js — manage an agent's knowledge base.
//    GET    /api/knowledge?agent_id=     list sources
//    POST   /api/knowledge               add a source (text). Splits into chunks.
//    DELETE /api/knowledge/:id           remove a source (and its chunks)
//  The frontend extracts text from PDFs/docs and posts the text here.
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";

export const knowledgeRoutes = express.Router();
knowledgeRoutes.use(requireAuth);
const T = (req) => req.user.tenant;

// split long text into ~800-char chunks on sentence boundaries
function chunkText(text, size = 800) {
  const clean = String(text).replace(/\s+/g, " ").trim();
  const chunks = [];
  let i = 0;
  while (i < clean.length) {
    let end = Math.min(i + size, clean.length);
    if (end < clean.length) {
      const dot = clean.lastIndexOf(". ", end);
      if (dot > i + 200) end = dot + 1;
    }
    chunks.push(clean.slice(i, end).trim());
    i = end;
  }
  return chunks.filter(Boolean);
}

knowledgeRoutes.get("/", async (req, res) => {
  let q = db.from("cx_knowledge_sources").select("*").eq("tenant_id", T(req));
  if (req.query.agent_id) q = q.eq("agent_id", req.query.agent_id);
  const { data, error } = await q.order("created_at", { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// body: { agent_id, title, text }
knowledgeRoutes.post("/", async (req, res) => {
  const { agent_id, title, text } = req.body || {};
  if (!title || !text) return res.status(400).json({ error: "title and text required" });

  const { data: source, error } = await db.from("cx_knowledge_sources").insert({
    tenant_id: T(req),
    agent_id: agent_id || null,
    title,
    source_type: "text",
    raw_text: text,
    status: "ready",
  }).select("*").single();
  if (error) return res.status(500).json({ error: error.message });

  // split into chunks (embeddings can be added later; keyword search works now)
  const chunks = chunkText(text).map((content) => ({
    tenant_id: T(req),
    source_id: source.id,
    agent_id: agent_id || null,
    content,
  }));
  if (chunks.length) {
    const { error: cErr } = await db.from("cx_knowledge_chunks").insert(chunks);
    if (cErr) return res.status(500).json({ error: cErr.message });
  }
  res.json({ ...source, chunks: chunks.length });
});

knowledgeRoutes.delete("/:id", async (req, res) => {
  // chunks cascade-delete with the source
  const { error } = await db.from("cx_knowledge_sources")
    .delete().eq("tenant_id", T(req)).eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});
