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
