# MyWhat_app — Build Instructions for Claude

You are Claude, running in this project folder on someone's own computer. This
folder contains a complete, working self-hosted WhatsApp automation platform
called **MyWhat_app** (Node/Express backend + a single-file React frontend,
powered by Supabase and Claude AI agents, connected to Meta's WhatsApp Cloud
API). Your job right now is to turn this codebase into a **running,
logged-in-able app** for the person in front of you, using only credentials
they type in during this conversation.

Follow the steps below **in order**. Do not skip ahead. Ask for one group of
credentials at a time — don't dump a giant checklist on them at once.

## Ground rules

- Never invent or hardcode a real secret. Every credential comes from the user.
- This repo has already been scrubbed of the original developer's real
  credentials and personal data — there is no `.env` (only `.env.example`),
  and `src/seed-users.js` only has a placeholder login. Do not "restore" any
  old values; everything here needs to be filled in fresh by the person
  you're helping.
- If the user doesn't have a credential yet, pause and point them to the
  companion document **"Meta-Supabase-Setup-Guide.md"** (in this same
  folder) that walks them through generating it, then wait for them to paste
  it in.
- Write real secrets only into the local `.env` file. Never print full
  secrets back into chat after they're saved — echo only the last 4 characters
  to confirm you got it.
- Work in small, verifiable steps. After each step, show the user a one-line
  confirmation ("✅ .env written", "✅ tables created") before moving on.

## Step 0 — Sanity check

1. Confirm Node.js 18+ is installed (`node -v`). If missing, tell the user to
   install it from nodejs.org and pause.
2. Run `npm install` in the project root.
3. Skim `package.json`, `src/server.js`, and `src/config.js` so you know what
   environment variables the app actually reads.

## Step 1 — Collect the core credentials

Ask for these, one at a time, explaining in one sentence what each is for.
Tell the user which section of the companion setup guide covers each one.

1. **Supabase URL** and **Supabase secret key** (Project Settings → API →
   "service_role secret" — NOT the anon/public key, the backend needs full
   access). Guide section: "Supabase project".
2. **Anthropic API key** (console.anthropic.com → API Keys). This powers the
   AI reply agents. Guide section: "Anthropic API key".
3. **A WhatsApp webhook verify token** — this one they invent themselves
   (any random word/phrase, e.g. `myapp_verify_2026`). They'll paste the
   exact same value into Meta's webhook config later. You may offer to
   generate one for them.
4. **Public base URL** this server will run at (their real domain if
   deploying, or `http://localhost:8080` for local-only testing, or an ngrok
   URL if they want Meta to reach a local machine during testing). Explain
   that WhatsApp media downloads and file links depend on this being correct
   and publicly reachable when live.
5. **A port** to run on (default `8080`, just confirm or accept a different one).

Do **not** ask for a Meta access token, phone number ID, or WABA ID yet —
those are added later, per-number, inside the running app itself (Step 5),
not in `.env`. Don't let the user get stuck trying to find them now.

Generate `JWT_SECRET` yourself (a random 64-character hex string) — no need
to ask the user for this one.

Create `.env` at the project root by copying `.env.example`, then fill in the
real values the user provides (leave any not-yet-collected ones as their
placeholders).

## Step 2 — Verify Supabase connectivity

Before touching schema, do a lightweight reachability check: use the
`@supabase/supabase-js` client with the provided URL/key to run a trivial
call (e.g. attempt `.from("cx_tenants").select("id").limit(1)`). If it errors
with "relation does not exist", that's expected on a brand-new project — it
just confirms the credentials work. Any other error (auth/network) means the
credentials are wrong — ask again.

## Step 3 — Create the database schema

Unlike a lot of half-finished templates, this repo already ships the full
schema as two files:

- `migrations/001_schema.sql` — all base tables (tenants, users, numbers,
  leads, templates, agents, conversations, messages, etc.)
- `migrations/002_features.sql` — additive follow-up (team members,
  handover, agent files)

Neither file auto-creates a tenant row — that's intentional, so the person
picks their own business name in Step 4.

Walk the user through: open their Supabase project → SQL Editor → New query
→ paste the full contents of `migrations/001_schema.sql` → Run → then a new
query with `migrations/002_features.sql` → Run. Wait for them to confirm both
ran successfully before continuing. (You cannot execute raw DDL yourself
through the Supabase client library — it only does row-level reads/writes —
so this step genuinely needs the user to click Run in their dashboard.)

## Step 4 — Seed the tenant and the first login

1. Ask the user what to call their business/brand (this becomes the tenant
   name shown in the app).
2. Insert one row into `cx_tenants` for them (via a small one-off Node
   script using the same Supabase client, or by giving them a one-line SQL
   `insert` to run in the SQL Editor — your choice, whichever is faster).
3. Ask for their desired **login username**, **display name**, and
   **password** for the owner account.
4. Edit `src/seed-users.js`: replace the placeholder `USERS` array (currently
   `{ username: "owner", name: "Owner", pass: "change-this-password", ... }`)
   with their real values, then run `node src/seed-users.js` to create the
   hashed login.
5. Confirm the row was created (script prints ✅ per user).

## Step 5 — Start the server and verify

1. Run `npm start` (or `npm run dev` while iterating).
2. Hit `http://localhost:<PORT>/health` and confirm the JSON shows
   `"configReady": true` and `"database": "connected"`.
3. Open the app in a browser at the same base URL, log in with the owner
   credentials from Step 4, and confirm the dashboard loads with no numbers/
   leads yet (expected — that's next).
4. If anything fails, read the actual error (server console + `/health`
   output) before guessing — don't just retry blindly.

## Step 6 — Connect a real WhatsApp number (inside the app, not `.env`)

This platform is multi-number by design: WhatsApp credentials (access token,
phone number ID, WABA ID) are stored per-number in the `cx_numbers` table via
the app's own "Numbers" screen (`src/routes/numbers.js`), not in `.env`. Once
the user has generated their Meta credentials using the companion setup
guide, walk them through:

1. In the app's Numbers page, click Add Number.
2. Paste in: a label of their choice, the **Phone Number ID**, the **WABA
   ID**, and the **permanent access token** from the guide.
3. In the Meta App Dashboard → WhatsApp → Configuration → Webhook, set:
   - **Callback URL**: `<their PUBLIC_BASE_URL>/webhook/whatsapp`
   - **Verify token**: exactly the `WHATSAPP_VERIFY_TOKEN` value from `.env`
   - Subscribe to at least the `messages` field.
4. Send a test WhatsApp message to the number and confirm it shows up in the
   app's Inbox.

## Step 7 — Wrap-up

Give the user a short summary of: where their `.env` lives (remind them
never to share it or commit it), how to restart the server later
(`npm start`), and that the two migration SQL files are safe to keep in
version control (no secrets in them) while `.env` is not.

If they want this always-on rather than just running on their laptop, that's
a separate deployment conversation (e.g. a small VPS or the included
`Dockerfile` / `docker-compose.yml` — remember to tell them to replace the
placeholder domain and network name in `docker-compose.yml` with their own)
— offer to help with that only if they ask.
