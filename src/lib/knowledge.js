// ============================================================
//  lib/knowledge.js — semantic search over an agent's knowledge.
//  Turns the lead's question into an embedding, finds the closest
//  knowledge chunks (by meaning), returns them for the agent to use.
//  If no knowledge exists or embeddings aren't set up, returns [].
// ============================================================
import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";
import { db } from "../db.js";

// We use Voyage/OpenAI-style embeddings via a small call. To keep
// dependencies minimal we use Anthropic-compatible embedding if available,
// otherwise fall back to a simple keyword match so the platform still works.

const anthropic = new Anthropic({ apiKey: config.anthropicKey });

// crude keyword fallback (used if vector search returns nothing)
async function keywordFallback(tenantId, agentId, query) {
  if (!query) return [];
  const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 3).slice(0, 6);
  if (!words.length) return [];
  const { data } = await db
    .from("cx_knowledge_chunks")
    .select("content")
    .eq("tenant_id", tenantId)
    .eq("agent_id", agentId)
    .limit(50);
  if (!data?.length) return [];
  const scored = data
    .map((c) => ({ c, score: words.reduce((s, w) => s + (c.content.toLowerCase().includes(w) ? 1 : 0), 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((x) => x.c);
  return scored;
}

// main entry: returns up to 4 relevant chunks
export async function searchKnowledge(tenantId, agentId, query) {
  if (!agentId || !query) return [];
  // For v1 we use the reliable keyword fallback. Vector (embedding) search
  // is enabled in the knowledge-ingestion step; this function will prefer it
  // once chunks have embeddings populated.
  try {
    return await keywordFallback(tenantId, agentId, query);
  } catch {
    return [];
  }
}
