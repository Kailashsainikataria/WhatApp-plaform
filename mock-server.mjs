// Local DEMO server — serves the real MyWhat_app frontend with sample data.
// No Supabase / WhatsApp needed. For showing the platform & flow only.
import express from "express";
import path from "path";
import { fileURLToPath } from "url";

const app = express();
app.use(express.json({ limit: "4mb" }));
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const uid = (p) => p + "-" + Math.random().toString(36).slice(2, 9);
const now = new Date();
const iso = (mAgo = 0) => new Date(now.getTime() - mAgo * 60000).toISOString();

// ---------- sample data (in-memory, mutable so create/delete feel live) ----------
const db = {
  user: { username: "demo", name: "Demo User", role: "owner" },
  numbers: [{ id: "num1", label: "Main Line", phone_number_id: "000000000000000", waba_id: "000000000000000", status: "active", display_number: "+1 555 000 0000", has_token: true }],
  groups: [
    { id: "g_new", name: "New — Main Line", created_at: iso(9000) },
    { id: "g_web", name: "Website", created_at: iso(8000) },
    { id: "g_ad", name: "Ad: Tender Automation – Save Time", created_at: iso(7000) },
    { id: "g_hyd", name: "Hyderabad — July", created_at: iso(6000) },
  ],
  fields: [{ id: "f1", field_key: "gst_number", label: "GST Number", field_type: "text" }],
  templates: [
    { id: "t_offer", name: "offer", language: "en", category: "MARKETING", status: "approved", body_json: { components: [{ type: "HEADER", format: "TEXT", text: "Hi {{customer_name}}," }, { type: "BODY", text: "Still searching tender portals daily?" }] } },
    { id: "t_greet", name: "greeting", language: "en", category: "MARKETING", status: "approved", body_json: { components: [{ type: "HEADER", format: "TEXT", text: "Hi {{customer_name}}," }, { type: "BODY", text: "does your company bid for government tenders?" }] } },
    { id: "t_util", name: "meeting_reminder", language: "en", category: "UTILITY", status: "approved", body_json: { components: [{ type: "BODY", text: "Reminder: your demo is at {{time}}." }] } },
    { id: "t_pending", name: "new_launch", language: "en", category: "MARKETING", status: "pending", body_json: { components: [{ type: "BODY", text: "Big news coming soon!" }] } },
  ],
  agents: [
    { id: "a_recep", name: "WhatsApp Receptionist", model: "claude-haiku", purpose: "Greet leads and qualify tender needs", prompt: "You are a helpful assistant for our business. Greet {{lead_name}} by name. Keep replies short and friendly.", status: "active", tool_calendar: true, tool_crm_update: true, handoff_on_oos: true, handoff_member_id: "tm1", created_at: iso(9000) },
    { id: "a_qual", name: "Tender Qualifier", model: "claude-sonnet", purpose: "Qualify tender leads and book demos", prompt: "Qualify the lead's eligibility and book a demo.", status: "active", tool_calendar: true, tool_crm_update: true, handoff_on_oos: false, handoff_member_id: null, created_at: iso(4000) },
  ],
  team: [
    { id: "tm1", name: "Alex", wa_id: "15550001111", role: "Sales", created_at: iso(8000) },
    { id: "tm2", name: "Sam", wa_id: "15550002222", role: "Support", created_at: iso(7000) },
  ],
  campaigns: [
    { id: "c_hyd", name: "Hyderabad — Tender Push", number_id: "num1", template_id: "t_offer", group_id: "g_hyd", agent_id: "a_recep", var_mapping: { _delay_ms: 60000 }, status: "running", created_at: iso(120) },
    { id: "c_launch", name: "July Launch Blast", number_id: "num1", template_id: "t_greet", group_id: null, agent_id: "a_qual", var_mapping: { _delay_ms: 1800000 }, status: "completed", created_at: iso(3000) },
    { id: "c_draft", name: "Bangalore (draft)", number_id: "num1", template_id: "t_greet", group_id: "g_web", agent_id: null, var_mapping: { _delay_ms: 30000 }, status: "draft", created_at: iso(200) },
  ],
  stats: {
    numbers: 1, leads: 6, campaigns: 3, repliesToday: 4, bookingsToday: 2,
    perCampaign: [
      { id: "c_hyd", name: "Hyderabad — Tender Push", leads: 3, repliesToday: 3 },
      { id: "c_launch", name: "July Launch Blast", leads: 3, repliesToday: 1 },
      { id: "c_draft", name: "Bangalore (draft)", leads: 0, repliesToday: 0 },
    ],
  },
  campaignStats: {
    c_hyd: { queued: 1, sent: 1, delivered: 0, read: 1, replied: 3, failed: 0, total: 3, failReasons: [] },
    c_launch: { queued: 0, sent: 0, delivered: 1, read: 1, replied: 1, failed: 1, total: 3, failReasons: [{ reason: "This message was not delivered to maintain healthy ecosystem engagement.", count: 1 }] },
    c_draft: { queued: 0, sent: 0, delivered: 0, read: 0, replied: 0, failed: 0, total: 0, failReasons: [] },
  },
  integrations: [
    { id: "i1", kind: "claude", status: "connected", credentials: { api_key: "sk-a…demo" }, created_at: iso(9000) },
    { id: "i2", kind: "google_calendar", status: "connected", credentials: { refresh_token: "demo…token" }, created_at: iso(5000) },
  ],
  leads: [
    { id: "l1", name: "Arjun Kumar", wa_id: "919876500011", company: "Acme Infra", city: "Hyderabad", source: "meta_ad", group_id: "g_ad", custom: { email: "arjun@acme.in" }, status: "booked", last_message: "Tuesday 3 pm works", last_at: iso(30), created_at: iso(200) },
    { id: "l2", name: "Priya Sharma", wa_id: "919876500022", company: "BuildRight", city: "Pune", source: "inbound", group_id: "g_web", custom: {}, status: "interested", last_message: "Yes, tell me more", last_at: iso(55), created_at: iso(400) },
    { id: "l3", name: "919876500033", wa_id: "919876500033", company: null, city: null, source: "inbound", group_id: "g_new", custom: {}, status: "new", last_message: "Hi", last_at: iso(80), created_at: iso(500) },
    { id: "l4", name: "Rahul Verma", wa_id: "919876500044", company: "TenderCo", city: "Delhi", source: "bulk_upload", group_id: "g_hyd", custom: {}, status: "contacted", last_message: null, last_at: null, created_at: iso(3000) },
    { id: "l5", name: "Sana Ali", wa_id: "919876500055", company: "GovBids", city: "Mumbai", source: "bulk_upload", group_id: "g_hyd", custom: {}, status: "not_interested", last_message: "Not now", last_at: iso(600), created_at: iso(3000) },
    { id: "l6", name: "Karthik R", wa_id: "919876500066", company: "InfraX", city: "Chennai", source: "meta_ad", group_id: "g_ad", custom: {}, status: "won", last_message: "Signed up!", last_at: iso(1400), created_at: iso(5000) },
  ],
  convos: [
    { id: "cv1", contact_name: "Arjun Kumar", wa_id: "919876500011", handled_by: "agent", window_open: true, unread: 0, campaign_id: "c_hyd", active_agent_id: "a_recep", handoff_member_id: null, last_message_at: iso(30) },
    { id: "cv2", contact_name: "Priya Sharma", wa_id: "919876500022", handled_by: "human", window_open: true, unread: 2, campaign_id: "c_launch", active_agent_id: "a_qual", handoff_member_id: "tm1", last_message_at: iso(55) },
    { id: "cv3", contact_name: "919876500033", wa_id: "919876500033", handled_by: "agent", window_open: false, unread: 0, campaign_id: null, active_agent_id: null, handoff_member_id: null, last_message_at: iso(80) },
  ],
  messages: {
    cv1: { messages: [
      { id: "m1", direction: "out", body: "[Template: offer]", msg_type: "template", sent_by: "template", status: "read", created_at: iso(50), media_url: null },
      { id: "m2", direction: "in", body: "Yes we bid on tenders", msg_type: "text", sent_by: null, status: null, created_at: iso(45), media_url: null },
      { id: "m3", direction: "out", body: "Great! Which portals do you track — GeM, eProcure, CPP?", msg_type: "text", sent_by: "agent:WhatsApp Receptionist", status: "read", created_at: iso(44), media_url: null },
      { id: "m4", direction: "in", body: "All of them, ~100 tenders/month", msg_type: "text", sent_by: null, status: null, created_at: iso(40), media_url: null },
      { id: "m5", direction: "out", body: "Perfect — I've got Tue 3:00 PM or Wed 11:00 AM. Which works?", msg_type: "text", sent_by: "agent:WhatsApp Receptionist", status: "read", created_at: iso(35), media_url: null },
      { id: "m6", direction: "in", body: "Tuesday 3 pm works", msg_type: "text", sent_by: null, status: null, created_at: iso(30), media_url: null },
      { id: "m7", direction: "out", body: "Booked ✅ Tue 3:00 PM. Talk soon, Arjun!", msg_type: "text", sent_by: "agent:WhatsApp Receptionist", status: "delivered", created_at: iso(29), media_url: null },
    ], window_open: true, handled_by: "agent" },
    cv2: { messages: [
      { id: "n1", direction: "in", body: "Hi, I'm interested", msg_type: "text", sent_by: null, status: null, created_at: iso(70), media_url: null },
      { id: "n2", direction: "out", body: "Hi Priya! Happy to help. Do you bid on government tenders?", msg_type: "text", sent_by: "agent:Tender Qualifier", status: "read", created_at: iso(69), media_url: null },
      { id: "n3", direction: "in", body: "Yes, tell me more", msg_type: "text", sent_by: null, status: null, created_at: iso(55), media_url: null },
    ], window_open: true, handled_by: "human" },
    cv3: { messages: [
      { id: "o1", direction: "in", body: "Hi", msg_type: "text", sent_by: null, status: null, created_at: iso(80), media_url: null },
    ], window_open: false, handled_by: "agent" },
  },
};

// ---------- auth ----------
app.post("/api/auth/login", (req, res) => res.json({ token: "demo-token", user: db.user }));
app.get("/api/auth/me", (req, res) => res.json({ user: db.user }));

// ---------- simple resource helpers ----------
const list = (arr) => (req, res) => res.json(arr);
const create = (arr, pfx) => (req, res) => { const row = { id: uid(pfx), created_at: iso(0), ...req.body }; arr.unshift(row); res.json(row); };
const update = (arr) => (req, res) => { const r = arr.find(x => x.id === req.params.id); if (r) Object.assign(r, req.body); res.json(r || {}); };
const remove = (arr) => (req, res) => { const i = arr.findIndex(x => x.id === req.params.id); if (i >= 0) arr.splice(i, 1); res.json({ ok: true }); };

app.get("/api/numbers", list(db.numbers)); app.post("/api/numbers", create(db.numbers, "num")); app.put("/api/numbers/:id", update(db.numbers)); app.delete("/api/numbers/:id", remove(db.numbers));
app.get("/api/leads/groups", list(db.groups)); app.post("/api/leads/groups", create(db.groups, "g")); app.delete("/api/leads/groups/:id", remove(db.groups));
app.get("/api/leads/fields", list(db.fields)); app.post("/api/leads/fields", create(db.fields, "f"));
app.get("/api/leads", (req, res) => res.json(req.query.group_id ? db.leads.filter(l => l.group_id === req.query.group_id) : db.leads));
app.post("/api/leads", create(db.leads, "l")); app.put("/api/leads/:id", update(db.leads)); app.delete("/api/leads/:id", remove(db.leads));
app.post("/api/leads/bulk", (req, res) => res.json({ inserted: (req.body.rows || []).length, received: (req.body.rows || []).length, valid: (req.body.rows || []).length }));
app.post("/api/leads/:id/send-template", (req, res) => res.json({ ok: true, waMessageId: "wamid.DEMO" }));
app.get("/api/templates", list(db.templates)); app.post("/api/templates/sync", (req, res) => res.json({ ok: true, updated: db.templates.length, fromMeta: db.templates.length }));
app.get("/api/campaigns", list(db.campaigns)); app.post("/api/campaigns", create(db.campaigns, "c")); app.delete("/api/campaigns/:id", remove(db.campaigns));
app.post("/api/campaigns/:id/start", (req, res) => { const c = db.campaigns.find(x => x.id === req.params.id); if (c) c.status = "running"; res.json({ ok: true, message: "Broadcast scheduled" }); });
app.get("/api/campaigns/:id/stats", (req, res) => res.json(db.campaignStats[req.params.id] || { queued: 0, sent: 0, delivered: 0, read: 0, replied: 0, failed: 0, total: 0, failReasons: [] }));
app.get("/api/agents", list(db.agents)); app.post("/api/agents", create(db.agents, "a")); app.put("/api/agents/:id", update(db.agents)); app.delete("/api/agents/:id", remove(db.agents));
app.post("/api/agents/:id/test", (req, res) => res.json({ reply: "Hi " + (req.body?.test_lead?.name || "there") + "! 👋 I'm the MyWhat_app demo agent. I can qualify leads, answer questions, book meetings on your calendar, and hand off to your team. (This is a local demo response.)", action: null }));
app.get("/api/team", list(db.team)); app.post("/api/team", create(db.team, "tm")); app.put("/api/team/:id", update(db.team)); app.delete("/api/team/:id", remove(db.team));
app.get("/api/files", (req, res) => res.json([]));
app.get("/api/knowledge", (req, res) => res.json([{ id: "k1", title: "Tender Buddy pricing", created_at: iso(4000) }, { id: "k2", title: "Eligibility FAQ", created_at: iso(3000) }]));
app.post("/api/knowledge", create([], "k")); app.delete("/api/knowledge/:id", (req, res) => res.json({ ok: true }));
app.get("/api/integrations", list(db.integrations)); app.post("/api/integrations", (req, res) => res.json({ ok: true })); app.delete("/api/integrations/:kind", (req, res) => res.json({ ok: true }));
app.get("/api/integrations/google/url", (req, res) => res.json({ url: "https://accounts.google.com/o/oauth2/v2/auth?demo=1" }));
app.get("/api/stats", (req, res) => res.json(db.stats));

// ---------- inbox ----------
app.get("/api/inbox", (req, res) => res.json(db.convos));
app.get("/api/inbox/:id/messages", (req, res) => res.json(db.messages[req.params.id] || { messages: [], window_open: true, handled_by: "agent" }));
app.get("/api/inbox/:id", (req, res) => res.json(db.convos.find(c => c.id === req.params.id) || {}));
app.post("/api/inbox/:id/takeover", (req, res) => res.json({ ok: true, handled_by: "human" }));
app.post("/api/inbox/:id/handback", (req, res) => res.json({ ok: true, handled_by: "agent" }));
app.post("/api/inbox/:id/reply", (req, res) => res.json({ ok: true }));
app.post("/api/inbox/:id/media", (req, res) => res.json({ ok: true, url: "", kind: "document" }));
app.delete("/api/inbox/:id", (req, res) => res.json({ ok: true }));

// ---------- serve the real frontend ----------
const publicDir = path.join(__dirname, "public");
app.use(express.static(publicDir));
app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(publicDir, "index.html")));

app.listen(8080, () => {
  console.log("==================================================");
  console.log("  MyWhat_app — LOCAL DEMO (mock data)");
  console.log("  Open:  http://localhost:8080");
  console.log("  Login: any username / any password");
  console.log("==================================================");
});
