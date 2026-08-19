# MyWhat_app — Full Backend Source (combined)

Every backend file in this project, concatenated for easy reading/sharing.
Frontend (`public/index.html`) is not included here — ask separately if you
need it. This is a sanitized reference copy: no real credentials, no real
usernames/passwords, and the app is branded **MyWhat_app** throughout.
The real, live files are still the ones under `src/`,
`migrations/`, `package.json`, `.env.example`, `Dockerfile`, and
`docker-compose.yml` — edit those, not this file.

---

## package.json

```json
{
  "name": "mywhat_app-backend",
  "version": "1.0.0",
  "description": "MyWhat_app — self-hosted WhatsApp automation platform backend",
  "type": "module",
  "main": "src/server.js",
  "scripts": {
    "start": "node src/server.js",
    "dev": "node --watch src/server.js"
  },
  "dependencies": {
    "@anthropic-ai/sdk": "^0.32.1",
    "@supabase/supabase-js": "^2.45.0",
    "cors": "^2.8.5",
    "dotenv": "^16.4.5",
    "express": "^4.21.0",
    "jsonwebtoken": "^9.0.2",
    "bcryptjs": "^2.4.3",
    "multer": "^1.4.5-lts.1"
  }
}
```

---

## .env.example

```bash
# ============================================================
#  MyWhat_app Platform — Backend Configuration
#  Copy this file to ".env" and fill in your real values.
#  NEVER commit the real .env or share it. Server-only.
# ============================================================

# --- Server ---
PORT=8080
# A long random string you invent (used to sign login sessions).
# Generate one: any 40+ random characters.
JWT_SECRET=change-this-to-a-long-random-string

# --- Supabase (from your new project) ---
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SECRET_KEY=sb_secret_xxxxxxxxxxxxxxxxxxxxx

# --- Claude (Anthropic) — powers the AI agents ---
ANTHROPIC_API_KEY=sk-ant-xxxxxxxxxxxxxxxxxxxxx

# --- Meta WhatsApp webhook verify token ---
# You invent this; you'll paste the same value into Meta's webhook config.
WHATSAPP_VERIFY_TOKEN=mywhatapp_verify_2026

# --- Your tenant id (filled after first run, once you've seeded your tenant) ---
# Leave blank for now — the server will find it automatically.
DEFAULT_TENANT_ID=

# --- The public https URL this server is reachable at (used to build media
#     links WhatsApp/Meta can fetch). Set to your real domain, or an ngrok
#     URL while testing. ---
PUBLIC_BASE_URL=https://your-domain.example.com

# --- Optional: Google Calendar integration (only needed if using the calendar tool) ---
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=

# --- Optional: name of the approved WhatsApp template used to alert a team
#     member on human handover (see lib/agent.js) ---
HANDOFF_TEMPLATE=handover_alert
HANDOFF_TEMPLATE_LANG=en

# --- Optional: turn off the outbound broadcast dispatcher for safe local demos ---
DISABLE_DISPATCHER=
```

---

## Dockerfile

```dockerfile
# MyWhat_app Platform — single container (serves API + frontend)
FROM node:20-alpine

WORKDIR /app

# install deps first (better caching)
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# copy the app
COPY src ./src
COPY public ./public

# the app reads config from environment (.env provided at runtime)
EXPOSE 8080

CMD ["node", "src/server.js"]
```

---

## docker-compose.yml

```yaml
# MyWhat_app Platform — example Traefik + Let's Encrypt setup.
# Serves the app + API on your own domain with automatic HTTPS.
# Replace every placeholder below (domain, network name) with your own values.

services:
  mywhatapp:
    build: .
    container_name: mywhatapp-app
    restart: unless-stopped
    env_file:
      - .env
    volumes:
      # persist agent file uploads across rebuilds
      - mywhatapp_uploads:/app/public/uploads
    networks:
      - web
    labels:
      - traefik.enable=true
      - traefik.http.routers.mywhatapp.rule=Host(`app.your-domain.example.com`)
      - traefik.http.routers.mywhatapp.entrypoints=websecure
      - traefik.http.routers.mywhatapp.tls.certresolver=letsencrypt
      - traefik.http.services.mywhatapp.loadbalancer.server.port=8080

networks:
  web:
    external: true
    # the name of your own external reverse-proxy network — change this
    name: your-reverse-proxy-network

volumes:
  mywhatapp_uploads:
```

---

## migrations/001_schema.sql

```sql
-- ============================================================
--  MyWhat_app — Database Schema  (v1, base tables)
--  Run this FIRST in Supabase → SQL Editor → New query → Run,
--  then run migrations/002_features.sql.
-- ============================================================

-- ---------- extensions ----------
create extension if not exists "pgcrypto";
create extension if not exists "vector";   -- for agent knowledge base (semantic search)

-- ============================================================
--  TENANTS  — each business using the platform = one tenant.
--  Multi-tenant-ready: every table below carries tenant_id so
--  more businesses can be added later with full data isolation.
--  This migration does NOT seed a tenant row — create your own
--  (CLAUDE.md walks you through this) so you pick your own name.
-- ============================================================
create table if not exists cx_tenants (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  created_at    timestamptz not null default now()
);

-- ---------- platform users (your team logins) ----------
create table if not exists cx_users (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references cx_tenants(id) on delete cascade,
  username      text not null unique,
  display_name  text not null,
  pass_hash     text not null,            -- hashed password (never plain)
  role          text not null default 'agent',  -- 'owner' | 'agent'
  created_at    timestamptz not null default now()
);

-- ============================================================
--  NUMBERS  — your WhatsApp senders (self-service add screen).
-- ============================================================
create table if not exists cx_numbers (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references cx_tenants(id) on delete cascade,
  label            text not null,                 -- e.g. "Main Support Line"
  phone_number_id  text not null,                 -- from Meta
  waba_id          text not null,                 -- from Meta
  access_token     text not null,                 -- permanent / System User token
  display_number   text,                          -- cosmetic display string
  status           text not null default 'active',
  created_at       timestamptz not null default now()
);

-- ============================================================
--  LEAD GROUPS  — categories/lists. A group is also the
--  broadcast audience. "Master" = all leads (no group filter).
-- ============================================================
create table if not exists cx_lead_groups (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references cx_tenants(id) on delete cascade,
  name          text not null,
  created_at    timestamptz not null default now()
);

-- ============================================================
--  LEAD CUSTOM FIELDS  — you define your own fields here.
--  Each definition makes a new field appear in the lead form,
--  in uploads, and as an agent variable {{field_key}}.
--  The actual values are stored in cx_leads.custom (jsonb).
-- ============================================================
create table if not exists cx_lead_fields (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references cx_tenants(id) on delete cascade,
  field_key     text not null,                    -- machine name, e.g. "gst_number"
  label         text not null,                    -- shown in UI, e.g. "GST Number"
  field_type    text not null default 'text',     -- text|number|date|dropdown
  options       jsonb default '[]'::jsonb,         -- for dropdown type
  group_id      uuid references cx_lead_groups(id) on delete cascade, -- null = applies to all groups
  sort_order    int not null default 0,
  created_at    timestamptz not null default now(),
  unique (tenant_id, field_key)
);

-- ============================================================
--  LEADS  — contacts. Carry CRM fields (status, last convo).
--  Custom fields live in the `custom` jsonb, defined by
--  cx_lead_fields above.
-- ============================================================
create table if not exists cx_leads (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references cx_tenants(id) on delete cascade,
  group_id      uuid references cx_lead_groups(id) on delete set null,
  name          text,
  wa_id         text not null,                    -- phone, country code, no +
  company       text,
  city          text,
  source        text,
  custom        jsonb default '{}'::jsonb,        -- any extra uploaded columns
  status        text not null default 'new',      -- new|contacted|interested|not_interested|booked|won|lost
  last_message  text,
  last_at       timestamptz,
  created_at    timestamptz not null default now(),
  unique (tenant_id, wa_id, group_id)             -- same number can sit in different groups
);

-- ============================================================
--  TEMPLATES  — mirror of Meta templates (per WhatsApp account).
--  Created/submitted from the app; status synced from Meta.
-- ============================================================
create table if not exists cx_templates (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references cx_tenants(id) on delete cascade,
  waba_id       text not null,                    -- which WhatsApp account it belongs to
  name          text not null,
  language      text not null default 'en',
  category      text not null,                    -- MARKETING | UTILITY
  body_json     jsonb,                            -- header/body/footer/buttons + variables
  status        text not null default 'pending',  -- pending|approved|rejected
  reject_reason text,
  created_at    timestamptz not null default now(),
  constraint cx_templates_unique unique (tenant_id, waba_id, name)
);

-- ============================================================
--  AGENTS  — your AI agents (prompt, model, tools, scope).
-- ============================================================
create table if not exists cx_agents (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references cx_tenants(id) on delete cascade,
  name            text not null,
  model           text not null default 'claude-sonnet',
  purpose         text,                            -- short role line (scope)
  prompt          text not null,                   -- system instructions (supports {{lead_name}} etc.)
  tool_calendar   boolean not null default false,  -- check availability + book
  tool_crm_update boolean not null default true,   -- auto-update lead status
  handoff_on_oos  boolean not null default true,   -- hand to human when out of scope
  status          text not null default 'active',
  created_at      timestamptz not null default now()
);

-- ============================================================
--  INTEGRATIONS  — connected LLM keys + Google Calendar (per tenant).
-- ============================================================
create table if not exists cx_integrations (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references cx_tenants(id) on delete cascade,
  kind          text not null,                    -- 'claude' | 'openai' | 'google_calendar'
  credentials   jsonb not null default '{}'::jsonb, -- api key / oauth tokens
  status        text not null default 'connected',
  created_at    timestamptz not null default now(),
  unique (tenant_id, kind)
);

-- ============================================================
--  CAMPAIGNS  — a broadcast: number + template + group + agent.
-- ============================================================
create table if not exists cx_campaigns (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references cx_tenants(id) on delete cascade,
  name          text not null,
  number_id     uuid references cx_numbers(id) on delete set null,
  template_id   uuid references cx_templates(id) on delete set null,
  group_id      uuid references cx_lead_groups(id) on delete set null,
  agent_id      uuid references cx_agents(id) on delete set null,  -- null = manual replies
  var_mapping   jsonb default '{}'::jsonb,         -- template var -> lead field
  status        text not null default 'draft',     -- draft|running|completed|paused
  created_at    timestamptz not null default now()
);

-- ============================================================
--  CAMPAIGN SENDS  — per-contact send status.
-- ============================================================
create table if not exists cx_campaign_sends (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references cx_tenants(id) on delete cascade,
  campaign_id   uuid not null references cx_campaigns(id) on delete cascade,
  lead_id       uuid not null references cx_leads(id) on delete cascade,
  status        text not null default 'queued',    -- queued|sent|delivered|read|failed|replied
  wa_message_id text,                              -- WhatsApp's message id (for status webhooks)
  error         text,
  updated_at    timestamptz not null default now(),
  unique (campaign_id, lead_id)                    -- never double-send within a campaign
);

-- ============================================================
--  AGENT KNOWLEDGE BASE  — your business info the agent answers from.
--  A source = one document or pasted text block. It gets split
--  into chunks (below) that the agent searches at reply time (RAG).
-- ============================================================
create table if not exists cx_knowledge_sources (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references cx_tenants(id) on delete cascade,
  agent_id      uuid references cx_agents(id) on delete cascade,  -- null = shared across agents
  title         text not null,
  source_type   text not null default 'text',     -- text | pdf | doc
  raw_text      text,                              -- the full original content
  status        text not null default 'ready',     -- processing | ready | failed
  created_at    timestamptz not null default now()
);

-- chunks with embeddings — what the agent actually searches
create table if not exists cx_knowledge_chunks (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references cx_tenants(id) on delete cascade,
  source_id     uuid not null references cx_knowledge_sources(id) on delete cascade,
  agent_id      uuid references cx_agents(id) on delete cascade,
  content       text not null,                    -- the chunk text
  embedding     vector(1536),                     -- semantic vector (filled when ingested)
  created_at    timestamptz not null default now()
);

-- ============================================================
--  AGENT TEST RUNS  — sandbox chats to test an agent before
--  putting it on a real campaign. Never sends to WhatsApp.
--  Stores the test conversation so you can review past tests.
-- ============================================================
create table if not exists cx_agent_tests (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references cx_tenants(id) on delete cascade,
  agent_id      uuid not null references cx_agents(id) on delete cascade,
  test_lead     jsonb default '{}'::jsonb,         -- fake lead used in test (name, company, custom...)
  transcript    jsonb default '[]'::jsonb,         -- [{role:'lead'|'agent', text, at}]
  created_by    text,                              -- which teammate ran the test
  created_at    timestamptz not null default now()
);

-- ============================================================
--  CONVERSATIONS  — one thread per (number, contact).
-- ============================================================
create table if not exists cx_conversations (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references cx_tenants(id) on delete cascade,
  number_id       uuid references cx_numbers(id) on delete set null,
  lead_id         uuid references cx_leads(id) on delete set null,
  campaign_id     uuid references cx_campaigns(id) on delete set null,
  wa_id           text not null,                   -- contact's number
  contact_name    text,
  handled_by      text not null default 'agent',   -- 'agent' | 'human'
  active_agent_id uuid references cx_agents(id) on delete set null,
  last_inbound_at timestamptz,                      -- for the 24h window
  last_message_at timestamptz,
  unread          int not null default 0,
  created_at      timestamptz not null default now(),
  unique (tenant_id, number_id, wa_id)
);

-- ============================================================
--  MESSAGES  — every message in/out, with who sent it.
-- ============================================================
create table if not exists cx_messages (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references cx_tenants(id) on delete cascade,
  conversation_id uuid not null references cx_conversations(id) on delete cascade,
  direction       text not null,                   -- 'in' | 'out'
  body            text,
  msg_type        text not null default 'text',
  sent_by         text,                            -- 'agent:<name>' | 'human:<username>' | 'template'
  wa_message_id   text,
  status          text,                            -- sent|delivered|read|failed
  created_at      timestamptz not null default now()
);

-- ============================================================
--  BOOKINGS  — meetings the agent schedules on Google Calendar.
-- ============================================================
create table if not exists cx_bookings (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references cx_tenants(id) on delete cascade,
  lead_id         uuid references cx_leads(id) on delete set null,
  conversation_id uuid references cx_conversations(id) on delete set null,
  start_time      timestamptz not null,
  end_time        timestamptz,
  gcal_event_id   text,                            -- Google Calendar event id
  status          text not null default 'booked',  -- booked|cancelled|completed
  created_at      timestamptz not null default now()
);

-- ---------- helpful indexes ----------
create index if not exists ix_leads_tenant      on cx_leads(tenant_id);
create index if not exists ix_leads_group       on cx_leads(group_id);
create index if not exists ix_leadfields_tenant  on cx_lead_fields(tenant_id);
create index if not exists ix_sends_campaign     on cx_campaign_sends(campaign_id);
create index if not exists ix_conv_tenant_num    on cx_conversations(tenant_id, number_id);
create index if not exists ix_msg_conv           on cx_messages(conversation_id);
create index if not exists ix_know_chunks_agent  on cx_knowledge_chunks(agent_id);
create index if not exists ix_know_chunks_vec     on cx_knowledge_chunks
  using ivfflat (embedding vector_cosine_ops) with (lists = 100);

-- NOTE: no tenant row is auto-seeded here on purpose — create your own
-- (with your own business name) as part of the CLAUDE.md setup flow.
```

---

## migrations/002_features.sql

```sql
-- ============================================================
--  MyWhat_app — Migration 002: Team members, handover, agent files
--  Run in Supabase → SQL Editor → New query → Run.
--  Safe & additive: only CREATEs new tables and ADDs columns.
-- ============================================================

-- ---------- TEAM MEMBERS (for human handover) ----------
create table if not exists cx_team_members (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references cx_tenants(id) on delete cascade,
  name        text not null,
  wa_id       text not null,                 -- contact number, digits + country code, no +
  role        text,                          -- optional label ("Sales", "Support")
  created_at  timestamptz not null default now()
);
create index if not exists ix_team_members_tenant on cx_team_members(tenant_id);

-- ---------- HANDOVER ASSIGNMENT ----------
-- which team member an agent hands off to; and which member currently owns a chat
alter table cx_agents
  add column if not exists handoff_member_id uuid references cx_team_members(id) on delete set null;
alter table cx_conversations
  add column if not exists handoff_member_id uuid references cx_team_members(id) on delete set null;

-- ---------- AGENT FILES (sendable attachments: pdf/image/video/doc) ----------
create table if not exists cx_agent_files (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references cx_tenants(id) on delete cascade,
  agent_id    uuid references cx_agents(id) on delete cascade,
  label       text not null,                 -- short name the agent prompt refers to, e.g. "brochure"
  orig_name   text,                          -- original filename
  mime        text,                          -- content type
  kind        text not null default 'document', -- document | image | video | audio
  url         text not null,                 -- public https url the WhatsApp API fetches
  created_at  timestamptz not null default now()
);
create index if not exists ix_agent_files_agent on cx_agent_files(agent_id);
```

---

## src/server.js

```javascript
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
```

---

## src/config.js

```javascript
// ============================================================
//  config.js — loads and validates environment variables.
//  Everything secret comes from .env (never hardcoded).
// ============================================================
import dotenv from "dotenv";
dotenv.config();

function required(name) {
  const v = process.env[name];
  if (!v || v.trim() === "" || v.includes("xxxx") || v.startsWith("change-this")) {
    console.warn(`⚠️  Config: ${name} is not set yet in .env`);
  }
  return v || "";
}

export const config = {
  port: parseInt(process.env.PORT || "8080", 10),
  jwtSecret: required("JWT_SECRET"),

  supabaseUrl: required("SUPABASE_URL"),
  supabaseKey: required("SUPABASE_SECRET_KEY"),

  anthropicKey: required("ANTHROPIC_API_KEY"),

  whatsappVerifyToken: required("WHATSAPP_VERIFY_TOKEN"),

  defaultTenantId: process.env.DEFAULT_TENANT_ID || null,
};

export function configReady() {
  // the minimum needed for the server to do anything useful
  return (
    config.supabaseUrl &&
    !config.supabaseUrl.includes("your-project-ref") &&
    config.supabaseKey &&
    !config.supabaseKey.includes("xxxx")
  );
}
```

---

## src/db.js

```javascript
// ============================================================
//  db.js — the single Supabase connection used everywhere.
//  Uses the SECRET key, so it has full access (bypasses RLS).
//  This runs only on your server, never in a browser.
// ============================================================
import { createClient } from "@supabase/supabase-js";
import { config } from "./config.js";

export const db = createClient(config.supabaseUrl, config.supabaseKey, {
  auth: { persistSession: false },
});

// Resolve the tenant id once (the seed row in cx_tenants).
// Every query is scoped to this tenant. When you go multi-tenant later,
// this becomes per-request instead of a single default.
let cachedTenantId = config.defaultTenantId;

export async function getTenantId() {
  if (cachedTenantId) return cachedTenantId;
  const { data, error } = await db
    .from("cx_tenants")
    .select("id")
    .order("created_at", { ascending: true })
    .limit(1)
    .single();
  if (error) {
    console.error("Could not resolve tenant:", error.message);
    return null;
  }
  cachedTenantId = data.id;
  return cachedTenantId;
}

// Quick connectivity check used by the health endpoint.
export async function dbHealth() {
  try {
    const { error } = await db.from("cx_tenants").select("id").limit(1);
    return !error;
  } catch {
    return false;
  }
}
```

---

## src/seed-users.js

```javascript
// ============================================================
//  seed-users.js — run ONCE to create your team logins.
//  Usage on the server:  node src/seed-users.js
//  Edit the USERS list below first (set real username/password).
//  Passwords are hashed before saving — never stored in plain.
// ============================================================
import { db, getTenantId } from "./db.js";
import { hashPassword } from "./lib/auth.js";

const USERS = [
  { username: "owner", name: "Owner", pass: "change-this-password", role: "owner" },
  // add more teammates here as { username, name, pass, role: "agent" }
];

const tenantId = await getTenantId();
if (!tenantId) {
  console.error("No tenant found — make sure the schema seed inserted the tenant row.");
  process.exit(1);
}

for (const u of USERS) {
  const pass_hash = await hashPassword(u.pass);
  const { error } = await db.from("cx_users").upsert(
    {
      tenant_id: tenantId,
      username: u.username.toLowerCase(),
      display_name: u.name,
      pass_hash,
      role: u.role,
    },
    { onConflict: "username" }
  );
  console.log(error ? `❌ ${u.username}: ${error.message}` : `✅ created/updated ${u.username}`);
}
console.log("Done. Edit the USERS list above with real values before running this again; passwords are already hashed in the DB.");
process.exit(0);
```

---

## src/lib/auth.js

```javascript
// ============================================================
//  lib/auth.js — login security.
//  - hashes passwords (never stored in plain text)
//  - issues a signed token when someone logs in
//  - a guard that protects private routes
// ============================================================
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { config } from "../config.js";

export async function hashPassword(plain) {
  return bcrypt.hash(plain, 10);
}

export async function checkPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

export function makeToken(user) {
  // token carries who the user is; expires in 7 days
  return jwt.sign(
    { uid: user.id, tenant: user.tenant_id, username: user.username, name: user.display_name, role: user.role },
    config.jwtSecret,
    { expiresIn: "7d" }
  );
}

// Express guard: put on any route that needs a logged-in user.
export function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Not logged in" });
  try {
    req.user = jwt.verify(token, config.jwtSecret);
    next();
  } catch {
    return res.status(401).json({ error: "Session expired, please log in again" });
  }
}
```

---

## src/lib/knowledge.js

```javascript
// ============================================================
//  lib/knowledge.js — semantic search over an agent's knowledge.
//  Turns the lead's question into an embedding, finds the closest
//  knowledge chunks (by meaning), returns them for the agent to use.
//  If no knowledge exists or embeddings aren't set up, returns [].
// ============================================================
import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";
import { db } from "../db.js";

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
  try {
    return await keywordFallback(tenantId, agentId, query);
  } catch {
    return [];
  }
}
```

---

## src/lib/broadcaster.js

```javascript
// ============================================================
//  lib/broadcaster.js — the engine that runs a campaign:
//    - loads the campaign's number, template, lead group, agent
//    - sends the template to each lead (paced, to avoid 502s)
//    - records per-contact status in cx_campaign_sends
//    - never double-sends (unique campaign_id+lead_id)
//  Runs in the background after a campaign is started.
// ============================================================
import { db } from "../db.js";
import { sendTemplate, getNumber } from "../whatsapp/send.js";
import { upsertConversation } from "../whatsapp/store.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function paramsFromText(text) {
  return [...String(text || "").matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((m) => m[1].trim());
}

function pickValue(field, lead) {
  const k = String(field || "").toLowerCase();
  if (!k) return "";
  if (k === "company") return lead.company || "";
  if (k === "city") return lead.city || "";
  if (k === "status") return lead.status || "";
  if (k === "name" || k.includes("name")) return lead.name || "there";
  return lead.custom?.[k] ?? lead[k] ?? "";
}

export function buildVars(mapping, lead, tpl) {
  const mapField = (list, pname) => (list || []).find((v) => v.name === pname)?.field || null;
  const comps = tpl?.body_json?.components || [];
  const out = {};

  for (const c of comps) {
    const type = String(c.type || "").toUpperCase();
    if (type !== "HEADER" && type !== "BODY") continue;
    if (type === "HEADER" && c.format && String(c.format).toUpperCase() !== "TEXT") continue;

    const names = paramsFromText(c.text);
    if (!names.length) continue;

    const explicit = type === "HEADER" ? mapping.headerVars : mapping.bodyVars;
    const list = names.map((pname) => ({
      name: pname,
      value: pickValue(mapField(explicit, pname) || pname, lead),
    }));
    if (type === "HEADER") out.headerVars = list;
    else out.bodyVars = list;
  }
  return out;
}

export function clampDelay(ms) {
  const v = Number(ms);
  if (!Number.isFinite(v)) return 350;
  return Math.min(Math.max(Math.round(v), 200), 24 * 60 * 60 * 1000);
}

export async function sendCampaignMessage(camp, numberRow, tpl, lead) {
  const vars = buildVars(camp.var_mapping || {}, lead, tpl);
  const result = await sendTemplate(numberRow, lead.wa_id, tpl.name, tpl.language, vars);

  await db.from("cx_campaign_sends").upsert(
    {
      tenant_id: camp.tenant_id,
      campaign_id: camp.id,
      lead_id: lead.id,
      status: result.ok ? "sent" : "failed",
      wa_message_id: result.waMessageId || null,
      error: result.ok ? null : result.error,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "campaign_id,lead_id" }
  );

  if (result.ok) {
    const conv = await upsertConversation(camp.tenant_id, numberRow, lead.wa_id, lead.name);
    if (conv) {
      await db.from("cx_conversations")
        .update({ campaign_id: camp.id, active_agent_id: camp.agent_id || null })
        .eq("id", conv.id);
      await db.from("cx_leads").update({ status: "contacted" }).eq("id", lead.id);
      await db.from("cx_messages").insert({
        tenant_id: camp.tenant_id,
        conversation_id: conv.id,
        direction: "out",
        body: `[Template: ${tpl.name}]`,
        msg_type: "template",
        sent_by: "template",
        wa_message_id: result.waMessageId || null,
        status: "sent",
      });
      await db.from("cx_conversations")
        .update({ last_message_at: new Date().toISOString() })
        .eq("id", conv.id);
    }
  }
  return result;
}

async function loadCampaignContext(tenantId, campaignId) {
  const { data: camp } = await db
    .from("cx_campaigns").select("*").eq("id", campaignId).eq("tenant_id", tenantId).single();
  if (!camp) return null;
  const numberRow = await getNumber(tenantId, camp.number_id);
  const { data: tpl } = await db.from("cx_templates").select("*").eq("id", camp.template_id).single();
  if (!numberRow || !tpl) {
    await db.from("cx_campaigns").update({ status: "failed" }).eq("id", campaignId);
    return null;
  }
  let lq = db.from("cx_leads").select("*").eq("tenant_id", tenantId);
  if (camp.group_id) lq = lq.eq("group_id", camp.group_id);
  const { data: leads } = await lq;
  return { camp, numberRow, tpl, leads: leads || [] };
}

export function delayOf(camp) {
  return clampDelay(camp?.var_mapping?._delay_ms);
}

export async function enqueueCampaign(tenantId, campaignId) {
  const ctx = await loadCampaignContext(tenantId, campaignId);
  if (!ctx) return;
  const { camp, leads } = ctx;
  if (!leads.length) {
    await db.from("cx_campaigns").update({ status: "completed" }).eq("id", campaignId);
    return;
  }
  const delay = delayOf(camp);

  const { data: existing } = await db
    .from("cx_campaign_sends").select("lead_id,status").eq("campaign_id", campaignId);
  const done = new Set(
    (existing || []).filter((e) => ["sent", "delivered", "read", "replied", "queued"].includes(e.status)).map((e) => e.lead_id)
  );
  const rows = leads
    .filter((l) => !done.has(l.id))
    .map((l) => ({ tenant_id: tenantId, campaign_id: campaignId, lead_id: l.id, status: "queued" }));

  const mapping = { ...(camp.var_mapping || {}), _next_due: Date.now() };
  await db.from("cx_campaigns").update({ status: "running", var_mapping: mapping }).eq("id", campaignId);

  if (rows.length) {
    await db.from("cx_campaign_sends").upsert(rows, { onConflict: "campaign_id,lead_id", ignoreDuplicates: true });
  } else {
    await db.from("cx_campaigns").update({ status: "completed" }).eq("id", campaignId);
  }
  console.log(`📣 campaign ${campaignId} queued ${rows.length} sends, one every ${delay}ms`);
}

export async function runCampaign(tenantId, campaignId) {
  const ctx = await loadCampaignContext(tenantId, campaignId);
  if (!ctx) return;
  const { camp, numberRow, tpl, leads } = ctx;
  if (!leads.length) {
    await db.from("cx_campaigns").update({ status: "completed" }).eq("id", campaignId);
    return;
  }
  await db.from("cx_campaigns").update({ status: "running" }).eq("id", campaignId);

  for (const lead of leads) {
    const { data: existing } = await db
      .from("cx_campaign_sends").select("id,status").eq("campaign_id", campaignId).eq("lead_id", lead.id).maybeSingle();
    if (existing && ["sent", "delivered", "read", "replied"].includes(existing.status)) continue;
    await sendCampaignMessage(camp, numberRow, tpl, lead);
    await sleep(350);
  }

  await db.from("cx_campaigns").update({ status: "completed" }).eq("id", campaignId);
  console.log(`📣 campaign ${campaignId} completed (${leads.length} leads)`);
}
```

---

## src/lib/dispatcher.js

```javascript
// ============================================================
//  lib/dispatcher.js — the scheduled-broadcast worker.
//  Every few seconds it looks at each RUNNING campaign and, if
//  enough time has passed since the last message (the per-campaign
//  delay), releases the next queued message. The pacing clock
//  (`_next_due`) lives in the campaign's var_mapping, so this needs
//  NO schema changes and survives restarts.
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
      nextDue += delay;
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
```

---

## src/lib/google.js

```javascript
// ============================================================
//  lib/google.js — Google Calendar integration.
//  Uses OAuth so the agent can read free slots and create events
//  on YOUR calendar. Tokens are stored per tenant in cx_integrations.
// ============================================================
import { config } from "../config.js";
import { db } from "../db.js";

// These come from your Google Cloud project.
// Put them in .env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || "";
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || "";
const REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || "";
const SCOPE = "https://www.googleapis.com/auth/calendar";

export function googleConfigured() {
  return !!(CLIENT_ID && CLIENT_SECRET && REDIRECT_URI);
}

export function googleAuthUrl(tenantId) {
  const p = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    state: tenantId,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
}

export async function exchangeGoogleCode(code) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
      redirect_uri: REDIRECT_URI, grant_type: "authorization_code",
    }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error_description || "token exchange failed");
  return d;
}

async function freshAccessToken(tenantId) {
  const { data } = await db.from("cx_integrations")
    .select("credentials").eq("tenant_id", tenantId).eq("kind", "google_calendar").single();
  const creds = data?.credentials;
  if (!creds?.refresh_token) return null;

  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
      refresh_token: creds.refresh_token, grant_type: "refresh_token",
    }),
  });
  const d = await r.json();
  if (!r.ok) return null;
  return d.access_token;
}

export async function getFreeSlots(tenantId, dateHint) {
  const token = await freshAccessToken(tenantId);
  if (!token) return null;

  const now = new Date();
  const start = new Date(now); start.setHours(9, 0, 0, 0);
  const end = new Date(now); end.setDate(end.getDate() + 5); end.setHours(18, 0, 0, 0);

  const r = await fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ timeMin: start.toISOString(), timeMax: end.toISOString(), items: [{ id: "primary" }] }),
  });
  const d = await r.json();
  if (!r.ok) return null;
  const busy = d.calendars?.primary?.busy || [];
  return { busy, windowStart: start.toISOString(), windowEnd: end.toISOString() };
}

function fmtIST(ms) {
  return new Date(ms).toLocaleString("en-US", {
    timeZone: "Asia/Kolkata", weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true,
  });
}

export async function getAvailableSlots(tenantId, opts = {}) {
  const { days = 5, workStart = 10, workEnd = 19, durationMin = 30, count = 4 } = opts;
  const TZ = 330 * 60000; // IST offset (+5:30) in ms
  const token = await freshAccessToken(tenantId);
  if (!token) return { ok: false, error: "Google Calendar not connected" };

  const now = new Date();
  const timeMax = new Date(now.getTime() + (days + 1) * 86400000).toISOString();
  const r = await fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ timeMin: now.toISOString(), timeMax, items: [{ id: "primary" }] }),
  });
  const d = await r.json();
  if (!r.ok) return { ok: false, error: d.error?.message || "freeBusy failed" };
  const busy = (d.calendars?.primary?.busy || []).map((b) => [new Date(b.start).getTime(), new Date(b.end).getTime()]);

  const istNow = new Date(now.getTime() + TZ);
  const slots = [];
  for (let off = 0; off <= days && slots.length < count; off++) {
    const day = new Date(istNow.getTime() + off * 86400000);
    const y = day.getUTCFullYear(), mo = day.getUTCMonth(), da = day.getUTCDate();
    const dow = day.getUTCDay();
    if (dow === 0) continue; // skip Sundays
    for (let h = workStart; h < workEnd && slots.length < count; h++) {
      const startMs = Date.UTC(y, mo, da, h, 0, 0) - TZ;
      const endMs = startMs + durationMin * 60000;
      if (startMs <= now.getTime() + 60 * 60000) continue;
      const clash = busy.some(([bs, be]) => startMs < be && endMs > bs);
      if (!clash) slots.push({ start_time: new Date(startMs).toISOString(), label: fmtIST(startMs) });
    }
  }
  return { ok: true, slots };
}

export async function createEvent(tenantId, startTimeIso, title, description, attendeeEmail, durationMin = 30) {
  const token = await freshAccessToken(tenantId);
  if (!token) return { ok: false, error: "Google Calendar not connected" };

  const start = new Date(startTimeIso);
  if (isNaN(start.getTime())) return { ok: false, error: "invalid start time" };
  const end = new Date(start.getTime() + durationMin * 60 * 1000);

  const body = {
    summary: title || "MyWhat_app meeting",
    description: description || "Booked by MyWhat_app agent",
    start: { dateTime: start.toISOString(), timeZone: "Asia/Kolkata" },
    end: { dateTime: end.toISOString(), timeZone: "Asia/Kolkata" },
  };
  if (attendeeEmail && /.+@.+\..+/.test(attendeeEmail)) body.attendees = [{ email: attendeeEmail }];

  const r = await fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const d = await r.json();
  if (!r.ok) return { ok: false, error: d.error?.message || "event create failed" };
  return { ok: true, eventId: d.id, htmlLink: d.htmlLink, label: fmtIST(start.getTime()) };
}
```

---

## src/lib/agent.js

```javascript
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

const HANDOFF_TEMPLATE = process.env.HANDOFF_TEMPLATE || "handover_alert";
const HANDOFF_TEMPLATE_LANG = process.env.HANDOFF_TEMPLATE_LANG || "en";

const MODEL_MAP = {
  "claude-sonnet": "claude-sonnet-4-6",
  "claude-haiku": "claude-haiku-4-5-20251001",
  "claude-opus": "claude-opus-4-8",
};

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

function buildTools(agent, files = []) {
  const tools = [];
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
    return "Available slots (offer these labels; when booking, pass the matching start_time exactly):\n" +
      res.slots.map((s) => `• ${s.label}  —  start_time=${s.start_time}`).join("\n");
  }

  if (name === "book_meeting") {
    if (sandbox) return `Would book a meeting at ${input.start_time} (simulated).`;
    const title = input.title || `Meeting with ${input.attendee_name || lead.name || "lead"}`;
    const desc = `Booked via MyWhat_app.\nLead: ${input.attendee_name || lead.name || ""}\nEmail: ${input.attendee_email || ""}\nWhatsApp: ${conversation?.wa_id || lead.wa_id || ""}`;
    const ev = await createEvent(tenantId, input.start_time, title, desc, input.attendee_email).catch((e) => ({ ok: false, error: e.message }));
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

  let system = fillVars(agent.prompt, lead);

  const knowledge = await searchKnowledge(tenantId, agent.id, incomingText).catch(() => []);
  if (knowledge.length) {
    system += "\n\n--- Business knowledge (use to answer accurately) ---\n" +
      knowledge.map((k) => k.content).join("\n---\n");
  }

  let files = [];
  if (agent.id) {
    const { data } = await db.from("cx_agent_files").select("*").eq("agent_id", agent.id);
    files = data || [];
  }
  if (files.length) {
    system += "\n\n--- Files you can send (use the send_file tool with the label) ---\n" +
      files.map((f) => `• "${f.label}" (${f.kind}${f.orig_name ? `, ${f.orig_name}` : ""})`).join("\n");
  }

  const nowIST = new Date().toLocaleString("en-US", {
    timeZone: "Asia/Kolkata", weekday: "long", year: "numeric", month: "long", day: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true,
  });
  system += `\n\nCURRENT DATE & TIME: ${nowIST} (Asia/Kolkata, IST). Always use this real date when the lead mentions today, tomorrow, this week, a weekday, or a date — never guess the day or date.`;

  system += `\n\nRemember every detail the lead has given earlier in THIS conversation — their name, email, phone, chosen meeting time, and preferences. Never ask again for information the lead has already provided; if you have their details and a chosen time, proceed to book.`;

  system += `\n\nThe moment the lead tells you their name (or email/phone), call save_lead_details with it — the CRM currently shows their phone number, and this replaces it with their real name.`;

  if (agent.tool_calendar) {
    system += `\n\nFor scheduling: ALWAYS call check_availability to get real open slots before offering any time — never make up slots. Offer only the returned times. Once the lead picks one and you have their name/email, call book_meeting with the exact start_time.`;
  }

  system += `\n\nStay strictly within your stated business purpose. Keep replies short and natural for WhatsApp. If asked something outside your purpose, use handoff_to_human.`;

  const messages = [];
  for (const h of history) {
    messages.push({ role: h.role === "agent" ? "assistant" : "user", content: h.text });
  }
  if (incomingText) messages.push({ role: "user", content: incomingText });
  if (messages.length === 0) messages.push({ role: "user", content: "(start the conversation)" });

  const tools = buildTools(agent, files);
  const ctx = { tenantId, lead, conversation, sandbox, action: null, numberRow, files, agent, incomingText };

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

    if (toolUses.length === 0) break;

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
```

---

## src/whatsapp/send.js

```javascript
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
  const waMessageId = data?.messages?.[0]?.id || null;
  return { ok: true, waMessageId, raw: data };
}

export async function sendTemplate(numberRow, toWaId, templateName, language, componentsSpec = {}) {
  const components = [];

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

export async function sendText(numberRow, toWaId, text) {
  const payload = {
    messaging_product: "whatsapp",
    to: String(toWaId),
    type: "text",
    text: { preview_url: true, body: String(text) },
  };
  return metaSend(numberRow, payload);
}

export function windowOpen(lastInboundAt) {
  if (!lastInboundAt) return false;
  const last = new Date(lastInboundAt).getTime();
  return Date.now() - last < 24 * 60 * 60 * 1000;
}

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

export async function getNumberByPhoneId(phoneNumberId) {
  const { data, error } = await db
    .from("cx_numbers")
    .select("*")
    .eq("phone_number_id", phoneNumberId)
    .single();
  if (error) return null;
  return data;
}
```

---

## src/whatsapp/webhook.js

```javascript
// ============================================================
//  whatsapp/webhook.js — receives everything Meta sends:
//    GET  → one-time verification handshake
//    POST → incoming messages + delivery statuses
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

whatsappWebhook.post("/", async (req, res) => {
  res.sendStatus(200);

  try {
    const entry = req.body?.entry?.[0];
    const change = entry?.changes?.[0];
    const value = change?.value;
    if (!value) return;

    const phoneNumberId = value?.metadata?.phone_number_id;
    if (!phoneNumberId) return;

    const numberRow = await getNumberByPhoneId(phoneNumberId);
    if (!numberRow) {
      console.warn("Webhook for unknown phone_number_id:", phoneNumberId);
      return;
    }
    const tenantId = numberRow.tenant_id;

    if (value.messages?.length) {
      const contactName = value.contacts?.[0]?.profile?.name || null;
      for (const m of value.messages) {
        const waId = m.from;
        const waMessageId = m.id;
        const msgType = m.type;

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

        const ref = m.referral;
        let inbound = {};
        let leadBody = body;
        if (ref && (ref.source_type === "ad" || ref.headline || ref.source_id)) {
          const headline = String(ref.headline || ref.source_id || "Meta Ad").slice(0, 60);
          inbound = {
            groupName: `Ad: ${headline}`,
            source: "meta_ad",
            ad: { source_id: ref.source_id || null, headline: ref.headline || null, source_url: ref.source_url || null, ctwa_clid: ref.ctwa_clid || null },
          };
        } else {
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

        const { data: freshConv } = await import("../db.js").then(({ db }) =>
          db.from("cx_conversations").select("*").eq("id", conversation.id).single()
        );
        handleInbound(tenantId, numberRow, freshConv || conversation, leadBody)
          .catch((e) => console.error("agent handle error:", e.message));

        console.log(`📥 inbound from ${waId}: ${body}`);
      }
    }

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
```

---

## src/whatsapp/handle-inbound.js

```javascript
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
  if (conversation.handled_by === "human") return;

  const agentId = conversation.active_agent_id;
  if (!agentId) return;

  const { data: agent } = await db.from("cx_agents").select("*").eq("id", agentId).single();
  if (!agent || agent.status !== "active") return;

  let lead = { name: conversation.contact_name };
  if (conversation.lead_id) {
    const { data: l } = await db.from("cx_leads").select("*").eq("id", conversation.lead_id).single();
    if (l) lead = l;
  }

  const { data: msgs } = await db
    .from("cx_messages")
    .select("direction, body, created_at")
    .eq("conversation_id", conversation.id)
    .order("created_at", { ascending: false })
    .limit(30);
  const history = (msgs || [])
    .reverse()
    .map((m) => ({ role: m.direction === "in" ? "lead" : "agent", text: m.body }));

  const { reply, action } = await runAgent({
    tenantId, agent, lead, conversation, history, incomingText, sandbox: false, numberRow,
  });

  if (action === "handoff") {
    console.log(`🙋 agent handed off conversation ${conversation.id} to human`);
    return;
  }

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
```

---

## src/whatsapp/store.js

```javascript
// ============================================================
//  whatsapp/store.js — saving conversations & messages.
//  Shared by the webhook (incoming) and the sender (outgoing)
//  so all message history lives in one consistent place.
// ============================================================
import { db } from "../db.js";

async function insertMessage(row) {
  let { error } = await db.from("cx_messages").insert(row);
  if (error && /media_url|column/i.test(error.message || "") && "media_url" in row) {
    const { media_url, ...rest } = row;
    ({ error } = await db.from("cx_messages").insert(rest));
  }
  if (error) console.error("message insert error:", error.message);
}

function displayName(name, waId) {
  const t = (name || "").trim();
  const looksReal = t.length >= 2 && !/\d/.test(t) && /[a-zA-ZÀ-ɏऀ-ॿ]/.test(t);
  return looksReal ? t : waId;
}

async function ensureGroup(tenantId, name) {
  const { data: existing } = await db
    .from("cx_lead_groups").select("id").eq("tenant_id", tenantId).eq("name", name).limit(1).maybeSingle();
  if (existing) return existing.id;
  const { data: created } = await db
    .from("cx_lead_groups").insert({ tenant_id: tenantId, name }).select("id").maybeSingle();
  return created?.id || null;
}

export async function upsertConversation(tenantId, numberRow, waId, contactName, inbound = {}) {
  const { data: existing } = await db
    .from("cx_conversations")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("number_id", numberRow.id)
    .eq("wa_id", waId)
    .maybeSingle();

  if (existing) return existing;

  const { data: lead } = await db
    .from("cx_leads")
    .select("id, name")
    .eq("tenant_id", tenantId)
    .eq("wa_id", waId)
    .limit(1)
    .maybeSingle();

  let leadId = lead?.id || null;
  let leadName = lead?.name || null;
  const cleanName = displayName(contactName, waId);

  if (!leadId) {
    const fallback = `New ${numberRow.label || numberRow.display_number || "Number"}`;
    const groupName = inbound.groupName || fallback;
    const groupId = await ensureGroup(tenantId, groupName);
    const { data: newLead, error: leadErr } = await db
      .from("cx_leads")
      .insert({
        tenant_id: tenantId,
        wa_id: waId,
        name: cleanName,
        source: inbound.source || "inbound",
        group_id: groupId,
        status: "new",
        custom: inbound.ad ? { ad: inbound.ad } : {},
      })
      .select("id, name")
      .maybeSingle();
    if (!leadErr && newLead) { leadId = newLead.id; leadName = newLead.name; }
  }

  const { data: created, error } = await db
    .from("cx_conversations")
    .insert({
      tenant_id: tenantId,
      number_id: numberRow.id,
      wa_id: waId,
      contact_name: leadName || cleanName,
      lead_id: leadId,
      handled_by: "agent",
    })
    .select("*")
    .single();

  if (error) {
    console.error("upsertConversation error:", error.message);
    return null;
  }
  return created;
}

export async function saveInbound(tenantId, conversation, body, msgType, waMessageId, mediaUrl = null) {
  await insertMessage({
    tenant_id: tenantId,
    conversation_id: conversation.id,
    direction: "in",
    body,
    msg_type: msgType || "text",
    wa_message_id: waMessageId || null,
    media_url: mediaUrl || null,
  });

  const now = new Date().toISOString();
  await db
    .from("cx_conversations")
    .update({
      last_inbound_at: now,
      last_message_at: now,
      unread: (conversation.unread || 0) + 1,
    })
    .eq("id", conversation.id);

  if (conversation.lead_id) {
    await db
      .from("cx_leads")
      .update({ last_message: body, last_at: now })
      .eq("id", conversation.lead_id);
  }
}

export async function saveOutbound(tenantId, conversation, body, sentBy, waMessageId, status, mediaUrl = null, msgType = "text") {
  await insertMessage({
    tenant_id: tenantId,
    conversation_id: conversation.id,
    direction: "out",
    body,
    msg_type: msgType || "text",
    sent_by: sentBy || null,
    wa_message_id: waMessageId || null,
    status: status || "sent",
    media_url: mediaUrl || null,
  });
  await db
    .from("cx_conversations")
    .update({ last_message_at: new Date().toISOString() })
    .eq("id", conversation.id);
}

export async function updateMessageStatus(waMessageId, status, errorText = null) {
  if (!waMessageId) return;
  const msgUpd = { status };
  if (status === "failed" && errorText) msgUpd.error = errorText;
  const { error: e1 } = await db.from("cx_messages").update(msgUpd).eq("wa_message_id", waMessageId);
  if (e1 && "error" in msgUpd) {
    await db.from("cx_messages").update({ status }).eq("wa_message_id", waMessageId);
  }
  const upd = { status, updated_at: new Date().toISOString() };
  if (status === "failed" && errorText) upd.error = errorText;
  await db.from("cx_campaign_sends").update(upd).eq("wa_message_id", waMessageId);
}
```

---

## src/routes/auth.js

```javascript
// ============================================================
//  routes/auth.js — login endpoints.
//    POST /api/auth/login   { username, password } -> token
//    GET  /api/auth/me      (with token) -> current user
// ============================================================
import express from "express";
import { db } from "../db.js";
import { checkPassword, makeToken, requireAuth } from "../lib/auth.js";

export const authRoutes = express.Router();

authRoutes.post("/login", async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: "Username and password required" });
  }
  const { data: user, error } = await db
    .from("cx_users")
    .select("*")
    .eq("username", String(username).trim().toLowerCase())
    .maybeSingle();

  if (error || !user) return res.status(401).json({ error: "Wrong username or password" });

  const ok = await checkPassword(password, user.pass_hash);
  if (!ok) return res.status(401).json({ error: "Wrong username or password" });

  const token = makeToken(user);
  res.json({
    token,
    user: { username: user.username, name: user.display_name, role: user.role },
  });
});

authRoutes.get("/me", requireAuth, (req, res) => {
  res.json({ user: { username: req.user.username, name: req.user.name, role: req.user.role } });
});
```

---

## src/routes/numbers.js

```javascript
// ============================================================
//  routes/numbers.js — manage WhatsApp numbers (self-service).
//    GET    /api/numbers          list
//    POST   /api/numbers          add
//    PUT    /api/numbers/:id      edit
//    DELETE /api/numbers/:id      remove
//  Tokens are stored but never sent back to the browser.
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";

export const numbersRoutes = express.Router();
numbersRoutes.use(requireAuth);

function safe(n) {
  const { access_token, ...rest } = n;
  return { ...rest, has_token: !!access_token };
}

numbersRoutes.get("/", async (req, res) => {
  const { data, error } = await db
    .from("cx_numbers")
    .select("*")
    .eq("tenant_id", req.user.tenant)
    .order("created_at", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data.map(safe));
});

numbersRoutes.post("/", async (req, res) => {
  const { label, phone_number_id, waba_id, access_token, display_number } = req.body || {};
  if (!label || !phone_number_id || !waba_id || !access_token) {
    return res.status(400).json({ error: "label, phone_number_id, waba_id and access_token are required" });
  }
  const { data, error } = await db
    .from("cx_numbers")
    .insert({
      tenant_id: req.user.tenant,
      label, phone_number_id, waba_id, access_token, display_number: display_number || null,
    })
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(safe(data));
});

numbersRoutes.put("/:id", async (req, res) => {
  const fields = {};
  for (const k of ["label", "phone_number_id", "waba_id", "access_token", "display_number", "status"]) {
    if (req.body[k] !== undefined && req.body[k] !== "") fields[k] = req.body[k];
  }
  const { data, error } = await db
    .from("cx_numbers")
    .update(fields)
    .eq("tenant_id", req.user.tenant)
    .eq("id", req.params.id)
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(safe(data));
});

numbersRoutes.delete("/:id", async (req, res) => {
  const { error } = await db
    .from("cx_numbers")
    .delete()
    .eq("tenant_id", req.user.tenant)
    .eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});
```

---

## src/routes/leads.js

```javascript
// ============================================================
//  routes/leads.js — lead groups, custom fields, leads, bulk upload.
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";
import { buildVars } from "../lib/broadcaster.js";
import { getNumber, sendTemplate } from "../whatsapp/send.js";
import { upsertConversation } from "../whatsapp/store.js";

export const leadsRoutes = express.Router();
leadsRoutes.use(requireAuth);

const T = (req) => req.user.tenant;

leadsRoutes.post("/:id/send-template", async (req, res) => {
  const tenantId = T(req);
  const { number_id, template_id, agent_id } = req.body || {};
  if (!number_id || !template_id) return res.status(400).json({ error: "number_id and template_id required" });

  const { data: lead } = await db.from("cx_leads").select("*").eq("tenant_id", tenantId).eq("id", req.params.id).single();
  if (!lead) return res.status(404).json({ error: "Lead not found" });
  const numberRow = await getNumber(tenantId, number_id);
  if (!numberRow) return res.status(400).json({ error: "Number not found" });
  const { data: tpl } = await db.from("cx_templates").select("*").eq("id", template_id).eq("tenant_id", tenantId).single();
  if (!tpl) return res.status(400).json({ error: "Template not found" });

  const vars = buildVars({}, lead, tpl);
  const result = await sendTemplate(numberRow, lead.wa_id, tpl.name, tpl.language, vars);
  if (!result.ok) return res.status(400).json({ error: result.error });

  const conv = await upsertConversation(tenantId, numberRow, lead.wa_id, lead.name);
  if (conv) {
    await db.from("cx_conversations")
      .update({ active_agent_id: agent_id || null, last_message_at: new Date().toISOString() })
      .eq("id", conv.id);
    await db.from("cx_messages").insert({
      tenant_id: tenantId,
      conversation_id: conv.id,
      direction: "out",
      body: `[Template: ${tpl.name}]`,
      msg_type: "template",
      sent_by: "template",
      wa_message_id: result.waMessageId || null,
      status: "sent",
    });
    if (lead.status === "new") await db.from("cx_leads").update({ status: "contacted" }).eq("id", lead.id);
  }
  res.json({ ok: true, waMessageId: result.waMessageId });
});

leadsRoutes.get("/groups", async (req, res) => {
  const { data, error } = await db
    .from("cx_lead_groups")
    .select("*")
    .eq("tenant_id", T(req))
    .order("created_at", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

leadsRoutes.post("/groups", async (req, res) => {
  const { name } = req.body || {};
  if (!name) return res.status(400).json({ error: "Group name required" });
  const { data, error } = await db
    .from("cx_lead_groups")
    .insert({ tenant_id: T(req), name })
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

leadsRoutes.delete("/groups/:id", async (req, res) => {
  const { error } = await db
    .from("cx_lead_groups")
    .delete()
    .eq("tenant_id", T(req))
    .eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

leadsRoutes.get("/fields", async (req, res) => {
  const { data, error } = await db
    .from("cx_lead_fields")
    .select("*")
    .eq("tenant_id", T(req))
    .order("sort_order", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

leadsRoutes.post("/fields", async (req, res) => {
  const { field_key, label, field_type, options, group_id } = req.body || {};
  if (!field_key || !label) return res.status(400).json({ error: "field_key and label required" });
  const { data, error } = await db
    .from("cx_lead_fields")
    .insert({
      tenant_id: T(req),
      field_key: String(field_key).toLowerCase().replace(/\s+/g, "_"),
      label,
      field_type: field_type || "text",
      options: options || [],
      group_id: group_id || null,
    })
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

leadsRoutes.get("/", async (req, res) => {
  let q = db.from("cx_leads").select("*").eq("tenant_id", T(req));
  if (req.query.group_id) q = q.eq("group_id", req.query.group_id);
  q = q.order("created_at", { ascending: false }).limit(2000);
  const { data, error } = await q;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

leadsRoutes.post("/", async (req, res) => {
  const { name, wa_id, company, city, source, group_id, custom, status } = req.body || {};
  if (!wa_id) return res.status(400).json({ error: "wa_id (number) required" });
  const { data, error } = await db
    .from("cx_leads")
    .insert({
      tenant_id: T(req),
      name: name || null,
      wa_id: String(wa_id).replace(/\D/g, ""),
      company: company || null,
      city: city || null,
      source: source || null,
      group_id: group_id || null,
      custom: custom || {},
      status: status || "new",
    })
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

leadsRoutes.put("/:id", async (req, res) => {
  const fields = {};
  for (const k of ["name", "company", "city", "source", "group_id", "custom", "status", "last_message", "wa_id"]) {
    if (req.body[k] !== undefined) fields[k] = req.body[k];
  }
  if (fields.wa_id !== undefined) fields.wa_id = String(fields.wa_id).replace(/\D/g, "");
  const { data, error } = await db
    .from("cx_leads")
    .update(fields)
    .eq("tenant_id", T(req))
    .eq("id", req.params.id)
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

leadsRoutes.delete("/:id", async (req, res) => {
  const { error } = await db
    .from("cx_leads")
    .delete()
    .eq("tenant_id", T(req))
    .eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

leadsRoutes.post("/bulk", async (req, res) => {
  const { group_id, rows } = req.body || {};
  if (!Array.isArray(rows) || rows.length === 0) {
    return res.status(400).json({ error: "rows array required" });
  }
  const clean = rows
    .filter((r) => r.wa_id)
    .map((r) => ({
      tenant_id: T(req),
      group_id: group_id || null,
      name: r.name || null,
      wa_id: String(r.wa_id).replace(/\D/g, ""),
      company: r.company || null,
      city: r.city || null,
      source: r.source || "bulk_upload",
      custom: r.custom || {},
      status: "new",
    }))
    .filter((r) => r.wa_id.length >= 10);

  if (clean.length === 0) return res.status(400).json({ error: "No valid numbers found" });

  const { data, error } = await db
    .from("cx_leads")
    .upsert(clean, { onConflict: "tenant_id,wa_id,group_id", ignoreDuplicates: true })
    .select("id");
  if (error) return res.status(500).json({ error: error.message });
  res.json({ inserted: data?.length || 0, received: rows.length, valid: clean.length });
});
```

---

## src/routes/templates.js

```javascript
// ============================================================
//  routes/templates.js — manage WhatsApp message templates.
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";

export const templatesRoutes = express.Router();
templatesRoutes.use(requireAuth);
const T = (req) => req.user.tenant;
const GRAPH = "https://graph.facebook.com/v23.0";

templatesRoutes.get("/", async (req, res) => {
  let q = db.from("cx_templates").select("*").eq("tenant_id", T(req));
  if (req.query.waba_id) q = q.eq("waba_id", req.query.waba_id);
  const { data, error } = await q.order("created_at", { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

async function tokenForWaba(tenantId, wabaId) {
  const { data } = await db
    .from("cx_numbers")
    .select("access_token")
    .eq("tenant_id", tenantId)
    .eq("waba_id", wabaId)
    .limit(1)
    .maybeSingle();
  return data?.access_token || null;
}

templatesRoutes.post("/", async (req, res) => {
  const { waba_id, name, language, category, components } = req.body || {};
  if (!waba_id || !name || !category || !components) {
    return res.status(400).json({ error: "waba_id, name, category and components required" });
  }
  const token = await tokenForWaba(T(req), waba_id);
  if (!token) return res.status(400).json({ error: "No number/token found for this WhatsApp account" });

  let metaStatus = "pending", rejectReason = null;
  try {
    const r = await fetch(`${GRAPH}/${waba_id}/message_templates`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: String(name).toLowerCase().replace(/\s+/g, "_"),
        language: language || "en",
        category: String(category).toUpperCase(),
        components,
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      rejectReason = d?.error?.message || `HTTP ${r.status}`;
      metaStatus = "rejected";
    } else {
      metaStatus = (d?.status || "PENDING").toLowerCase();
    }
  } catch (e) {
    rejectReason = e.message;
    metaStatus = "rejected";
  }

  const { data, error } = await db
    .from("cx_templates")
    .insert({
      tenant_id: T(req),
      waba_id,
      name: String(name).toLowerCase().replace(/\s+/g, "_"),
      language: language || "en",
      category: String(category).toUpperCase(),
      body_json: { components },
      status: metaStatus,
      reject_reason: rejectReason,
    })
    .select("*")
    .single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

templatesRoutes.post("/sync", async (req, res) => {
  const { waba_id } = req.body || {};
  if (!waba_id) return res.status(400).json({ error: "waba_id required" });
  const token = await tokenForWaba(T(req), waba_id);
  if (!token) return res.status(400).json({ error: "No token for this WhatsApp account" });

  try {
    const r = await fetch(`${GRAPH}/${waba_id}/message_templates?limit=200`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(400).json({ error: d?.error?.message || "sync failed" });

    let updated = 0;
    for (const t of d.data || []) {
      const { error } = await db
        .from("cx_templates")
        .upsert(
          {
            tenant_id: T(req),
            waba_id,
            name: t.name,
            language: t.language || "en",
            category: (t.category || "MARKETING").toUpperCase(),
            body_json: { components: t.components || [] },
            status: (t.status || "approved").toLowerCase(),
          },
          { onConflict: "tenant_id,waba_id,name" }
        );
      if (!error) updated++;
    }
    res.json({ ok: true, updated, fromMeta: (d.data || []).length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
```

---

## src/routes/campaigns.js

```javascript
// ============================================================
//  routes/campaigns.js — broadcasts.
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";
import { enqueueCampaign, clampDelay } from "../lib/broadcaster.js";

export const campaignRoutes = express.Router();
campaignRoutes.use(requireAuth);
const T = (req) => req.user.tenant;

campaignRoutes.get("/", async (req, res) => {
  const { data, error } = await db
    .from("cx_campaigns").select("*").eq("tenant_id", T(req))
    .order("created_at", { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

campaignRoutes.post("/", async (req, res) => {
  const { name, number_id, template_id, group_id, agent_id, var_mapping, send_delay_ms } = req.body || {};
  if (!name || !number_id || !template_id) {
    return res.status(400).json({ error: "name, number_id and template_id required" });
  }
  const obj = {
    tenant_id: T(req),
    name, number_id, template_id,
    group_id: group_id || null,
    agent_id: agent_id || null,
    var_mapping: { ...(var_mapping || {}), _delay_ms: clampDelay(send_delay_ms) },
    status: "draft",
  };
  const { data, error } = await db.from("cx_campaigns").insert(obj).select("*").single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

campaignRoutes.post("/:id/start", async (req, res) => {
  const tenantId = T(req);
  const { data: camp } = await db
    .from("cx_campaigns").select("id,status").eq("tenant_id", tenantId).eq("id", req.params.id).single();
  if (!camp) return res.status(404).json({ error: "Campaign not found" });
  if (camp.status === "running") return res.status(400).json({ error: "Already running" });

  enqueueCampaign(tenantId, req.params.id).catch((e) => console.error("enqueue error:", e.message));
  res.json({ ok: true, message: "Broadcast scheduled" });
});

campaignRoutes.delete("/:id", async (req, res) => {
  const { error } = await db
    .from("cx_campaigns").delete().eq("tenant_id", T(req)).eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

campaignRoutes.get("/:id/stats", async (req, res) => {
  const tenantId = T(req);
  const { data, error } = await db
    .from("cx_campaign_sends").select("status,error").eq("campaign_id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  const counts = { queued: 0, sent: 0, delivered: 0, read: 0, replied: 0, failed: 0, total: data.length };
  const failMap = {};
  for (const r of data) {
    counts[r.status] = (counts[r.status] || 0) + 1;
    if (r.status === "failed") {
      const reason = r.error || "Unknown reason";
      failMap[reason] = (failMap[reason] || 0) + 1;
    }
  }
  counts.failReasons = Object.entries(failMap)
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);

  const { data: convs } = await db
    .from("cx_conversations").select("id").eq("tenant_id", tenantId).eq("campaign_id", req.params.id);
  const convIds = (convs || []).map((c) => c.id);
  if (convIds.length) {
    const { data: inbound } = await db
      .from("cx_messages").select("conversation_id").eq("tenant_id", tenantId).eq("direction", "in").in("conversation_id", convIds);
    counts.replied = new Set((inbound || []).map((m) => m.conversation_id)).size;
  }
  res.json(counts);
});
```

---

## src/routes/agents.js

```javascript
// ============================================================
//  routes/agents.js — manage AI agents + test them safely.
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";
import { runAgent } from "../lib/agent.js";

export const agentRoutes = express.Router();
agentRoutes.use(requireAuth);
const T = (req) => req.user.tenant;

agentRoutes.get("/", async (req, res) => {
  const { data, error } = await db
    .from("cx_agents").select("*").eq("tenant_id", T(req))
    .order("created_at", { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

agentRoutes.post("/", async (req, res) => {
  const { name, model, purpose, prompt, tool_calendar, tool_crm_update, handoff_on_oos, handoff_member_id } = req.body || {};
  if (!name || !prompt) return res.status(400).json({ error: "name and prompt required" });
  const obj = {
    tenant_id: T(req),
    name,
    model: model || "claude-sonnet",
    purpose: purpose || null,
    prompt,
    tool_calendar: !!tool_calendar,
    tool_crm_update: tool_crm_update !== false,
    handoff_on_oos: handoff_on_oos !== false,
  };
  if (handoff_member_id) obj.handoff_member_id = handoff_member_id;
  const { data, error } = await db.from("cx_agents").insert(obj).select("*").single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

agentRoutes.put("/:id", async (req, res) => {
  const fields = {};
  for (const k of ["name","model","purpose","prompt","tool_calendar","tool_crm_update","handoff_on_oos","handoff_member_id","status"]) {
    if (req.body[k] === undefined) continue;
    if (k === "handoff_member_id" && !req.body[k]) continue;
    fields[k] = req.body[k];
  }
  const { data, error } = await db.from("cx_agents")
    .update(fields).eq("tenant_id", T(req)).eq("id", req.params.id).select("*").single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

agentRoutes.delete("/:id", async (req, res) => {
  const { error } = await db.from("cx_agents")
    .delete().eq("tenant_id", T(req)).eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

agentRoutes.post("/:id/test", async (req, res) => {
  const { data: agent } = await db
    .from("cx_agents").select("*").eq("tenant_id", T(req)).eq("id", req.params.id).single();
  if (!agent) return res.status(404).json({ error: "Agent not found" });

  const testLead = req.body?.test_lead || { name: "Test Lead", company: "Test Co" };
  const history = req.body?.history || [];
  const message = req.body?.message || "";

  try {
    const result = await runAgent({
      tenantId: T(req),
      agent,
      lead: testLead,
      history,
      incomingText: message,
      sandbox: true,
    });
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
```

---

## src/routes/inbox.js

```javascript
// ============================================================
//  routes/inbox.js — the live inbox for the frontend.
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

inboxRoutes.get("/", async (req, res) => {
  let q = db.from("cx_conversations").select("*").eq("tenant_id", T(req));
  if (req.query.number_id) q = q.eq("number_id", req.query.number_id);
  if (req.query.campaign_id) q = q.eq("campaign_id", req.query.campaign_id);
  const { data, error } = await q.order("last_message_at", { ascending: false, nullsFirst: false }).limit(300);
  if (error) return res.status(500).json({ error: error.message });
  const out = (data || []).map((c) => ({ ...c, window_open: windowOpen(c.last_inbound_at) }));
  res.json(out);
});

inboxRoutes.get("/:id", async (req, res) => {
  const { data, error } = await db
    .from("cx_conversations").select("*")
    .eq("tenant_id", T(req)).eq("id", req.params.id).single();
  if (error) return res.status(404).json({ error: "Not found" });
  res.json({ ...data, window_open: windowOpen(data.last_inbound_at) });
});

inboxRoutes.get("/:id/messages", async (req, res) => {
  const { data, error } = await db
    .from("cx_messages").select("*")
    .eq("tenant_id", T(req)).eq("conversation_id", req.params.id)
    .order("created_at", { ascending: true }).limit(500);
  if (error) return res.status(500).json({ error: error.message });
  await db.from("cx_conversations").update({ unread: 0 }).eq("id", req.params.id);
  const { data: conv } = await db.from("cx_conversations")
    .select("last_inbound_at,handled_by").eq("id", req.params.id).single();
  res.json({
    messages: data,
    window_open: conv ? windowOpen(conv.last_inbound_at) : false,
    handled_by: conv?.handled_by || "agent",
  });
});

inboxRoutes.post("/:id/takeover", async (req, res) => {
  const { error } = await db.from("cx_conversations")
    .update({ handled_by: "human" }).eq("tenant_id", T(req)).eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, handled_by: "human" });
});

inboxRoutes.post("/:id/handback", async (req, res) => {
  const { error } = await db.from("cx_conversations")
    .update({ handled_by: "agent" }).eq("tenant_id", T(req)).eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true, handled_by: "agent" });
});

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

inboxRoutes.delete("/:id", async (req, res) => {
  const tenantId = T(req);
  const alsoLead = req.query.lead === "true";

  const { data: conv } = await db.from("cx_conversations")
    .select("id, lead_id").eq("tenant_id", tenantId).eq("id", req.params.id).single();
  if (!conv) return res.status(404).json({ error: "Conversation not found" });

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
```

---

## src/routes/knowledge.js

```javascript
// ============================================================
//  routes/knowledge.js — manage an agent's knowledge base.
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";

export const knowledgeRoutes = express.Router();
knowledgeRoutes.use(requireAuth);
const T = (req) => req.user.tenant;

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
  const { error } = await db.from("cx_knowledge_sources")
    .delete().eq("tenant_id", T(req)).eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});
```

---

## src/routes/team.js

```javascript
// ============================================================
//  routes/team.js — team members for human handover.
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";

export const teamRoutes = express.Router();
teamRoutes.use(requireAuth);
const T = (req) => req.user.tenant;

teamRoutes.get("/", async (req, res) => {
  const { data, error } = await db
    .from("cx_team_members").select("*").eq("tenant_id", T(req))
    .order("created_at", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

teamRoutes.post("/", async (req, res) => {
  const { name, wa_id, role } = req.body || {};
  if (!name || !wa_id) return res.status(400).json({ error: "name and contact number required" });
  const { data, error } = await db.from("cx_team_members").insert({
    tenant_id: T(req),
    name,
    wa_id: String(wa_id).replace(/\D/g, ""),
    role: role || null,
  }).select("*").single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

teamRoutes.put("/:id", async (req, res) => {
  const fields = {};
  if (req.body.name !== undefined) fields.name = req.body.name;
  if (req.body.role !== undefined) fields.role = req.body.role;
  if (req.body.wa_id !== undefined && req.body.wa_id !== "") fields.wa_id = String(req.body.wa_id).replace(/\D/g, "");
  const { data, error } = await db.from("cx_team_members")
    .update(fields).eq("tenant_id", T(req)).eq("id", req.params.id).select("*").single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

teamRoutes.delete("/:id", async (req, res) => {
  const { error } = await db.from("cx_team_members")
    .delete().eq("tenant_id", T(req)).eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});
```

---

## src/routes/files.js

```javascript
// ============================================================
//  routes/files.js — agent attachments the AI can send to leads.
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
const upload = multer({ storage, limits: { fileSize: 100 * 1024 * 1024 } });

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
  try {
    if (row?.url) {
      const fname = row.url.split("/uploads/")[1];
      if (fname) { const p = path.join(UPLOAD_DIR, path.basename(fname)); if (fs.existsSync(p)) fs.unlinkSync(p); }
    }
  } catch {}
  res.json({ ok: true });
});
```

---

## src/routes/stats.js

```javascript
// ============================================================
//  routes/stats.js — dashboard numbers.
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";

export const statsRoutes = express.Router();
statsRoutes.use(requireAuth);
const T = (req) => req.user.tenant;

function istDayStartISO() {
  const now = new Date();
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 5.5 * 60 * 60 * 1000).toISOString();
}

statsRoutes.get("/", async (req, res) => {
  const tenant = T(req);
  try {
    const dayStart = istDayStartISO();

    const [numbersR, leadsR, campaignsR, convsR, bookingsR] = await Promise.all([
      db.from("cx_numbers").select("id", { count: "exact", head: true }).eq("tenant_id", tenant),
      db.from("cx_leads").select("id,group_id").eq("tenant_id", tenant),
      db.from("cx_campaigns").select("id,name,group_id").eq("tenant_id", tenant).order("created_at", { ascending: false }),
      db.from("cx_conversations").select("id,campaign_id,lead_id").eq("tenant_id", tenant),
      db.from("cx_bookings").select("id", { count: "exact", head: true }).eq("tenant_id", tenant).gte("created_at", istDayStartISO()),
    ]);

    const leads = leadsR.data || [];
    const campaigns = campaignsR.data || [];
    const convs = convsR.data || [];

    const leadsByGroup = {};
    for (const l of leads) {
      const g = l.group_id || "__none__";
      leadsByGroup[g] = (leadsByGroup[g] || 0) + 1;
    }

    const { data: inbound } = await db
      .from("cx_messages")
      .select("conversation_id")
      .eq("tenant_id", tenant)
      .eq("direction", "in")
      .gte("created_at", dayStart)
      .limit(5000);

    const convById = {};
    for (const c of convs) convById[c.id] = c;

    const repliedLeadsAll = new Set();
    const repliedLeadsByCampaign = {};
    for (const m of inbound || []) {
      const c = convById[m.conversation_id];
      if (!c) continue;
      const leadKey = c.lead_id || ("conv:" + c.id);
      repliedLeadsAll.add(leadKey);
      const camp = c.campaign_id || "__none__";
      (repliedLeadsByCampaign[camp] = repliedLeadsByCampaign[camp] || new Set()).add(leadKey);
    }

    const perCampaign = campaigns.map((c) => ({
      id: c.id,
      name: c.name,
      leads: c.group_id ? (leadsByGroup[c.group_id] || 0) : leads.length,
      repliesToday: repliedLeadsByCampaign[c.id] ? repliedLeadsByCampaign[c.id].size : 0,
    }));

    res.json({
      numbers: numbersR.count || 0,
      leads: leads.length,
      campaigns: campaigns.length,
      repliesToday: repliedLeadsAll.size,
      bookingsToday: bookingsR.count || 0,
      perCampaign,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
```

---

## src/routes/integrations.js

```javascript
// ============================================================
//  routes/integrations.js — connect LLM keys + Google Calendar.
// ============================================================
import express from "express";
import { db } from "../db.js";
import { requireAuth } from "../lib/auth.js";
import { googleAuthUrl, exchangeGoogleCode, googleConfigured } from "../lib/google.js";

export const integrationsRoutes = express.Router();
const T = (req) => req.user.tenant;

function maskInt(row) {
  const c = row.credentials || {};
  const masked = {};
  for (const k of Object.keys(c)) {
    const v = String(c[k] || "");
    masked[k] = v.length > 8 ? v.slice(0, 4) + "…" + v.slice(-4) : "set";
  }
  return { id: row.id, kind: row.kind, status: row.status, credentials: masked, created_at: row.created_at };
}

integrationsRoutes.get("/", requireAuth, async (req, res) => {
  const { data, error } = await db.from("cx_integrations").select("*").eq("tenant_id", T(req));
  if (error) return res.status(500).json({ error: error.message });
  res.json((data || []).map(maskInt));
});

integrationsRoutes.post("/", requireAuth, async (req, res) => {
  const { kind, credentials } = req.body || {};
  if (!kind || !credentials) return res.status(400).json({ error: "kind and credentials required" });
  const { data, error } = await db.from("cx_integrations").upsert(
    { tenant_id: T(req), kind, credentials, status: "connected" },
    { onConflict: "tenant_id,kind" }
  ).select("*").single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(maskInt(data));
});

integrationsRoutes.delete("/:kind", requireAuth, async (req, res) => {
  const { error } = await db.from("cx_integrations")
    .delete().eq("tenant_id", T(req)).eq("kind", req.params.kind);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

integrationsRoutes.get("/google/url", requireAuth, (req, res) => {
  if (!googleConfigured()) {
    return res.status(400).json({ error: "Google Calendar isn't set up yet. The server needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (from a Google Cloud OAuth client) before you can connect." });
  }
  const url = googleAuthUrl(T(req));
  res.json({ url });
});

integrationsRoutes.get("/google/callback", async (req, res) => {
  const { code, state } = req.query;
  if (!code || !state) return res.status(400).send("Missing code/state");
  try {
    const tokens = await exchangeGoogleCode(code);
    await db.from("cx_integrations").upsert(
      { tenant_id: state, kind: "google_calendar", credentials: tokens, status: "connected" },
      { onConflict: "tenant_id,kind" }
    );
    res.send("<h3>Google Calendar connected ✅</h3>You can close this window and return to MyWhat_app.");
  } catch (e) {
    res.status(500).send("Google connect failed: " + e.message);
  }
});
```

---

*(End of combined file. Frontend `public/index.html`, `mock-server.mjs`, and
`node_modules/` are intentionally excluded — ask if you need them too.)*
