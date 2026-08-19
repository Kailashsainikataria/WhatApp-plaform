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
