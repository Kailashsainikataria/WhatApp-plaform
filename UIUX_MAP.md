# MyWhat_app — UI/UX Redesign Map (Phase 2 blueprint)

Goal: professional, aesthetic, clean redesign of **every** section + wire the 7 feature
changes. Stack stays the same (React 18 UMD + Babel standalone, single `index.html`,
Inter font) so deploy is still one file — but the whole design system is replaced.

---

## 1. DESIGN SYSTEM (new palette + tokens)

**Direction:** premium SaaS — dark slate sidebar + clean light workspace, indigo accent.
Distinct from the old warm-orange theme.

### Color tokens (CSS vars, replace `:root`)
| Token | Value | Use |
|---|---|---|
| `--bg` | `#F6F8FB` | app workspace background |
| `--bg-soft` | `#EEF2F7` | subtle fills, hover rows |
| `--card` | `#FFFFFF` | cards, panels |
| `--ink` | `#0F172A` | primary text (slate-900) |
| `--muted` | `#64748B` | secondary text (slate-500) |
| `--line` | `#E6EAF0` | borders/dividers |
| `--brand` | `#4F46E5` | primary (indigo-600) |
| `--brand-d` | `#4338CA` | primary hover |
| `--brand-soft` | `#EEF0FF` | primary tint bg |
| `--sidebar` | `#0F172A` | dark sidebar bg |
| `--sidebar-2` | `#1E293B` | sidebar hover/active |
| `--sidebar-ink` | `#CBD5E1` | sidebar text |
| `--ok` `--okbg` | `#059669` / `#E7F6EF` | success / sent |
| `--warn` `--warnbg` | `#D97706` / `#FBF0DC` | pending/running |
| `--err` `--errbg` | `#E11D48` / `#FCE8EC` | failed/danger |
| `--info` `--infobg` | `#0284C7` / `#E4F2FB` | info tags |
| `--wa` | `#25D366` | WhatsApp "window open"/read ticks |

### Primitives
- **Radii:** cards 14px, inputs/buttons 10px, pills 999px, avatars 10–50%.
- **Shadows:** `--sh-sm: 0 1px 2px rgba(15,23,42,.06)`, `--sh: 0 4px 16px -6px rgba(15,23,42,.12)`, `--sh-lg: 0 12px 40px -12px rgba(15,23,42,.22)`.
- **Type:** Inter. h1 18/700, section 13/600, body 13.5, label 12/600 muted, mono for numbers/tokens.
- **Motion:** 150ms ease for hover/opacity; card hover lift `translateY(-1px)`; modal fade+scale-in.
- **Icons:** inline SVG set (stroke 1.6) — one `Icon({name})` component: dashboard, phone, users, template, megaphone, inbox, robot, plug, team, settings, plus, trash, upload, send, search, check, back, dots, calendar, file.

### Reusable components (restyled)
- `.btn` (primary gradient indigo), `.btn.ghost` (white+border), `.btn.subtle` (soft indigo bg), `.btn.danger`, `.btn.sm`, `.btn.icon` (square icon button).
- `.input/.select/.textarea` — 40px height, focus ring `0 0 0 3px var(--brand-soft)`.
- `.tag` variants: brand/green/amber/red/info/grey (pill, 11px, dot optional).
- `.card`, `.card.pad`, `.stat` card, `.table` (sticky header, hover rows, zebra off), `.modal` (max-w responsive, header row with title+close X, sticky footer actions), `.pill`/segmented tabs, `.toggle` switch, `.avatar`, `.empty` state (icon+title+hint+CTA), `.spinner`, `.toast` (replace `alert()` with a top-right toast).
- **Empty states**: every list gets a proper illustrated empty state (icon + one-line + primary CTA), not the current plain text.
- **Loading**: skeleton shimmer rows for tables/cards instead of a bare spinner where practical.

---

## 2. GLOBAL SHELL (`Shell`, nav, topbar)

- **Sidebar (dark):** brand lockup top (MW mark + "MyWhat_app" + "WhatsApp Platform").
  Nav grouped with section labels; **each item gets an icon** + label; active = indigo
  left-bar + soft bg + white text; hover lightens. Collapse to icons < 1100px (optional).
- **Nav groups (new order):**
  - Overview → **Dashboard**
  - Messaging → **Numbers, Templates, Broadcast, Inbox**
  - Data → **Leads**
  - Automation → **Agents, Team, Integrations**   ← *Team is NEW*
- **User block** bottom: avatar, name, role, sign-out icon button.
- **Topbar:** page title + subtitle left; right slot for page-level primary action
  (e.g. "+ New campaign") so actions are consistent instead of inline.
- **Toast host** mounted at shell root.

---

## 3. DASHBOARD (`Dashboard`)  — feature #2

Replace 4 flat stats with a richer grid.

- **Stat cards (top row, 4):**
  1. **Active numbers** — count.
  2. **Total campaigns** *(NEW #2a)* — count from `/api/stats`.
  3. **Total leads** *(NEW #2b)* — big number = `stats.leads`; **right side mini-list**
     of per-campaign lead counts (campaign name → count), scroll if many.
  4. **Replies today** *(NEW #2c)* — big number = distinct leads that replied today (IST);
     **right side mini-list** per-campaign replies. Small caption "counted per lead · today (IST)".
- Data source: **new `/api/stats`** (`{numbers, leads, campaigns, repliesToday, perCampaign:[{id,name,leads,repliesToday}]}`).
- **Below:** a "Quick start / activity" card — keep a concise onboarding checklist that
  reflects real state (has number? has leads? has agent? sent a campaign?) with links.
- States: skeleton while loading; graceful `–`/empty if a call fails.

---

## 4. NUMBERS (`Numbers`, `NumberModal`)

- Convert table to clean styled table OR card grid; show label, display number, WABA (mono, truncated w/ copy), status tag, actions (edit/delete icon buttons).
- `NumberModal`: restyled form; token field masked; validation inline.
- Empty state: "Connect your first WhatsApp number" + CTA.

## 5. LEADS (`Leads`, `StatusPicker`, `LeadModal`, `BulkModal`, `FieldsModal`)

- Toolbar: group filter pills + search + [Fields] [Bulk upload] [+ Lead] actions.
- Table: name, number (mono), company, city, status (colored tag → `StatusPicker` popover), created, row actions.
- `LeadModal`/`BulkModal`/`FieldsModal`: restyle to new modal system; Bulk shows parse
  summary (received/valid/inserted) as a toast + inline result.
- Status colors mapped: new=grey, contacted=info, interested=brand, booked=green, not_interested=amber, won=green, lost=red.
- Empty state + skeleton.

## 6. TEMPLATES (`Templates`)

- Card grid or table: name, language tag, category tag, status tag (approved=green, pending=amber, rejected=red) with reject reason tooltip.
- Header action: **[Sync from Meta]** button with spinner + result toast (keep existing
  `syncing`/`msg` logic, restyled).
- Show each template's variables (parsed from `body_json`) as small chips — helps user
  see what a template needs before using it in a campaign.
- Empty state.

## 7. BROADCAST (`Broadcast`, `CampaignCard`, `CampaignModal`) — feature #4

- **CampaignCard redesign (fix overflow):**
  - Header: campaign name (truncate w/ ellipsis, title attr) + status tag right.
  - Meta row: small labeled chips — **Template**, **Agent** (or "Manual"), **Group** (or "All leads"), **Number**. Wrap, never overflow.
  - **Stats:** a proper responsive grid (`repeat(auto-fit,minmax(64px,1fr))`), each stat
    = big number + label; Failed in red. A thin progress bar (sent/total).
  - Footer: [Start broadcast] (draft/paused) with busy state; live-refresh while running.
  - Card uses `min-width:0` on flex children + `overflow-wrap:anywhere` to kill text bleed.
- **CampaignModal:** restyled; show selected template's required variables as a preview;
  keep agent/group/number selects. (Variable mapping already auto-handled server-side.)
- Empty state + skeleton.

## 8. INBOX (`Inbox`, `ChatView`, `DelChat`) — feature #1 + #6

- **Left column top: campaign tabs** *(NEW #1)* — segmented control:
  **All** + one tab per campaign (from `/api/campaigns`). Selecting filters the conv list
  (client-side by `conv.campaign_id`, or refetch `/api/inbox?campaign_id=`). "All" = combined.
- **Conv list item:** avatar, name/number, last-activity time, window dot (green=open),
  unread badge, tiny campaign label. "you"/handled tag when human.
- **ChatView header (info banner)** *(NEW #1 + #6):*
  - Contact name + number.
  - **Campaign** name this chat belongs to.
  - **Agent on this campaign:** agent name — or **"No agent assigned"** when manual/none.
  - When handed to a human: **team member name** shown ("Assigned to: <member>") *(#6)*.
  - Actions: Take over / Give back to agent, delete menu.
- **Messages:** keep timestamps + read-receipt ticks (already built); template/agent/human
  labels; media messages (`[document: label]`) render as a file chip.
- Input: disabled + "24h window closed — use a template" when closed (live window state).
- Data: need agent-name + campaign-name maps (fetch `/api/agents`, `/api/campaigns`,
  `/api/team`) and conv fields `campaign_id`, `active_agent_id`, `handoff_member_id`.
- Empty/select states restyled.

## 9. AGENTS (`Agents`, `AgentBuilder`, `Toggle`, `AgentTester`, `Knowledge*`) — #5 #6 #7

- **Agents list cards:** avatar, name, model tag, status; **hover shows Delete** (trash
  icon) *(NEW #5)* with confirm → `DELETE /api/agents/:id` (FKs set null, safe). Also
  Delete inside builder header.
- **AgentBuilder layout:** two columns — left config, right sticky test sandbox.
  - Config card: name, model select, purpose, prompt (with variable helper chips).
  - **Tools toggles:** Calendar, CRM update, **Hand off to human**.
    - When **Hand off** is ON → reveal **"Assign to team member"** select *(NEW #6)*
      populated from `/api/team`; saved as `handoff_member_id`. Helper text explaining the
      WhatsApp alert + that a `handover_alert` template must be approved.
  - **Separate "Files" section/card** *(NEW #7):* upload area (drag/drop or pick) →
    label + file (pdf/image/video/doc). List uploaded files (label, kind icon, size,
    remove). Multipart POST `/api/files` with `agent_id` (agent must be saved first, like
    Knowledge). Note: "reference a file by its label in your prompt; the agent sends it
    with send_file when asked." Kept visually distinct from the rest of the agent config.
  - Knowledge base button/modal restyled.
  - **Test sandbox:** restyled chat; show tool actions (↳ status / handoff / sent file).
- Empty state.

## 10. TEAM (`Team` — NEW screen) — feature #6

- New nav item (Automation group), new screen.
- Header: "Team members" + [ + Add member ].
- List/table: name, contact number (mono), role, added date, delete.
- `TeamModal`: fields **Name**, **Contact number** (wa_id, digits+country code), optional Role.
- CRUD → `/api/team`. Empty state: "Add teammates who can take over chats."
- Expluning banner: assigned in an agent's handover setting; alerted on WhatsApp via the
  `handover_alert` template.

## 11. INTEGRATIONS (`Integrations`, `KeyModal`, `IntCard`)

- Restyle IntCards to new system: logo/monogram, title, desc, connected tag, connect/disconnect.
- Keep Claude/OpenAI key + Google Calendar OAuth flows unchanged; restyle modals.

## 12. LOGIN (`Login`)

- Centered card on branded gradient (indigo mesh). Logo, title, username/password,
  primary button, error inline. Professional, minimal.

---

## 13. CROSS-CUTTING
- Replace all `alert()`/`confirm()` with toast + a styled confirm dialog.
- Consistent icon buttons for row actions (edit/delete) instead of text.
- All money/count numbers use tabular figures.
- Responsive: sidebar collapses, grids reflow at 900/1100px.
- Preserve all existing `api()`/`tokenStore` logic and endpoints; only presentation +
  the new wiring (campaign tabs, stats, team, files, handover select, agent delete) change.

## 14. BACKEND TOUCHPOINTS (Phase 1 — DONE, pending deploy + migration)
- `/api/stats` (dashboard), `/api/team` (CRUD), `/api/files` (upload/list/delete).
- `cx_agents.handoff_member_id`, `cx_conversations.handoff_member_id`, `cx_team_members`, `cx_agent_files`.
- Agent `send_file` tool + handover template alert.
- Inbox conversations already carry `campaign_id`, `active_agent_id`, `handoff_member_id`.

## 15. SECTION COVERAGE CHECKLIST (break loop only when all ✅)
- [x] Design system / tokens / primitives
- [x] Shell + sidebar + topbar + toast host
- [x] Dashboard (+#2 totals/breakdowns)
- [x] Numbers (+modal)
- [x] Leads (+status/lead/bulk/fields modals)
- [x] Templates (+sync, variable chips)
- [x] Broadcast (+#4 card redesign, modal)
- [x] Inbox (+#1 campaign tabs, agent/team info, media chips)
- [x] Agents (+#5 delete, #6 handover assign, #7 files section, tester, knowledge)
- [x] Team (NEW, #6)
- [x] Integrations (+modals)
- [x] Login
- [x] Cross-cutting (toasts, icons, responsive, empty/loading states)
