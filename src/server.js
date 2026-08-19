// ============================================================
//  server.js — the heart of the backend.
//  Starts the web server, wires up routes, exposes /health.
//  As we build features, each gets mounted here.
// ============================================================
import express from "express";
import cors from "cors";
import { config, configReady } from "./config.js";
import { dbHealth, getTenantId } from "./db.js";
import { whatsappWebhook } from "./whatsapp/webhook.js";
import { authRoutes } from "./routes/auth.js";
import { numbersRoutes } from "./routes/numbers.js";
import { leadsRoutes } from "./routes/leads.js";
import { templatesRoutes } from "./routes/templates.js";
import { campaignRoutes } from "./routes/campaigns.js";
import { agentRoutes } from "./routes/agents.js";
import { inboxRoutes } from "./routes/inbox.js";
import { integrationsRoutes } from "./routes/integrations.js";
import { knowledgeRoutes } from "./routes/knowledge.js";
import { teamRoutes } from "./routes/team.js";
import { filesRoutes } from "./routes/files.js";
import { statsRoutes } from "./routes/stats.js";
import { startDispatcher } from "./lib/dispatcher.js";

const app = express();

// allow the frontend to talk to this backend
app.use(cors());
// parse JSON bodies, but keep the raw body for WhatsApp webhook checks later
app.use(express.json({ limit: "2mb" }));

// ---------- health check ----------
// Open this in a browser after deploy to confirm the server is alive.
app.get("/health", async (req, res) => {
  const db = await dbHealth();
  res.json({
    ok: true,
    service: "mywhat_app-backend",
    configReady: configReady(),
    database: db ? "connected" : "not connected",
    time: new Date().toISOString(),
  });
});

// ---------- serve the frontend ----------
// The built frontend (index.html) sits in ../public and is served here,
// so the whole platform is ONE service on ONE port.
import path from "path";
import { fileURLToPath } from "url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "..", "public");
app.use(express.static(publicDir));

// ---------- feature routes (added as we build) ----------
app.use("/api/auth", authRoutes);
app.use("/api/numbers", numbersRoutes);
app.use("/api/leads", leadsRoutes);
app.use("/api/templates", templatesRoutes);
app.use("/api/campaigns", campaignRoutes);
app.use("/api/agents", agentRoutes);
app.use("/api/inbox", inboxRoutes);
app.use("/api/integrations", integrationsRoutes);
app.use("/api/knowledge", knowledgeRoutes);
app.use("/api/team", teamRoutes);
app.use("/api/files", filesRoutes);
app.use("/api/stats", statsRoutes);
app.use("/webhook/whatsapp", whatsappWebhook);

// any non-API route falls back to the frontend app
app.get(/^(?!\/api|\/webhook|\/health).*/, (req, res) => {
  res.sendFile(path.join(publicDir, "index.html"));
});

// ---------- start ----------
app.listen(config.port, async () => {
  console.log("==================================================");
  console.log("  MyWhat_app Platform backend");
  console.log(`  Listening on port ${config.port}`);
  console.log(`  Config ready: ${configReady() ? "yes" : "NO — fill .env"}`);
  if (configReady()) {
    const tid = await getTenantId();
    console.log(`  Tenant: ${tid || "not found — run the schema seed"}`);
  }
  console.log("  Health: http://localhost:" + config.port + "/health");
  console.log("==================================================");
  // start the scheduled-broadcast worker (paces messages, survives restarts)
  // DISABLE_DISPATCHER=1 turns off outbound sending (used for safe local demos)
  if (configReady() && process.env.DISABLE_DISPATCHER !== "1") startDispatcher();
  else if (process.env.DISABLE_DISPATCHER === "1") console.log("  ⏸  dispatcher disabled (demo mode) — no messages will be sent");
});
