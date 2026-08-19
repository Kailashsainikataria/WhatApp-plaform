# MyWhat_app — Credentials Setup Guide

This is the guide you hand to anyone building their own copy of
**MyWhat_app**, the self-hosted WhatsApp automation platform. It walks
through generating every key the app needs. Once they have these, they hand
Claude the `CLAUDE.md` file in the project folder and Claude builds and runs
the app for them.

You'll come away with:

- A Meta Business Portfolio + App + WhatsApp Business Account (WABA)
- A verified phone number connected to that WABA
- A payment method on file (required by Meta once you go live)
- A **permanent** WhatsApp access token (via a System User — doesn't expire)
- Your Phone Number ID and WABA ID
- A Supabase project URL + secret key
- An Anthropic API key

---

## Part 1 — Meta / WhatsApp Business Platform

### 1. Create a Meta Business Portfolio

1. Go to [business.facebook.com](https://business.facebook.com) and create a
   Business Portfolio (Business Manager) if you don't already have one — this
   is your umbrella account for apps, ad accounts, and WhatsApp.
2. Use a real business name — this shows up in verification later.

### 2. Create a Meta App

1. Go to [developers.facebook.com](https://developers.facebook.com/) → **My
   Apps** → **Create App**.
2. Choose the **Business** app type, attach it to the Business Portfolio from
   step 1.
3. Once created, from the App Dashboard add the **WhatsApp** product (click
   "Set up" under WhatsApp).

### 3. Create your WhatsApp Business Account (WABA) and add a number

1. Adding the WhatsApp product walks you through creating a WABA if you don't
   have one, tied to your Business Portfolio.
2. Under **WhatsApp → API Setup**, add a phone number: enter the number,
   verify it by SMS or voice call code.
   - Important: this number cannot already be active on the regular WhatsApp
     or WhatsApp Business consumer app — remove it from those first, or use a
     number that's never been used on WhatsApp.
3. Once verified, note down two values shown on this page — you'll need them
   later, in Step 6 of "Part 1":
   - **Phone Number ID**
   - **WhatsApp Business Account ID (WABA ID)**

### 4. Add a payment method

1. Still on **WhatsApp → API Setup**, click **Add payment method** (or go via
   Business Manager → **Business Settings → Payment Settings**).
2. Enter your country/timezone and card details.
3. Without this, messaging stops working shortly after setup — Meta requires
   billing on file even though the first tier of usage is often free.

### 5. Generate a permanent access token (System User method)

The token shown by default in API Setup expires in 24 hours — don't use that
one for a real app. Instead:

1. In Business Manager, go to **Business Settings → Users → System Users**.
2. Click **Add**, name it (e.g. `mywhatapp-bot`), set role to **Admin**,
   create it.
3. Click **Add Assets** on the new system user → assign your **WhatsApp
   Account** (the WABA from step 3) with **Full Control**.
4. Click **Generate New Token** on the system user:
   - Select the app you created in step 2.
   - Select the permissions: `whatsapp_business_messaging` and
     `whatsapp_business_management`.
   - Set expiration to **Never**.
5. Copy the token immediately — Meta only shows it once. Store it somewhere
   safe (a password manager), not in a chat or a plain text file you'll lose.

### 6. Collect your three WhatsApp values

By now you should have, written down somewhere safe:

- **Access token** (permanent, from step 5)
- **Phone Number ID** (from step 3)
- **WABA ID** (from step 3)

These three go into the app itself later, on its "Numbers" screen — not into
any config file. Claude will prompt you for them at that point.

### 7. (Optional but recommended) Business verification

Unverified businesses are capped at 250 conversations/24h. To scale beyond
that, go to **Business Settings → Security Center → Start Verification** and
submit your business documents. This typically takes a few days to a couple
weeks.

### 8. Set your webhook — do this after the app is running

Once your platform is deployed and reachable at a public URL, come back to
**WhatsApp → Configuration → Webhook** and set:

- **Callback URL**: `https://<your-domain>/webhook/whatsapp`
- **Verify token**: any value you invent (Claude will ask you to choose one
  when setting up `.env` — use the exact same value here)
- Subscribe to the **messages** field.

### 9. Go Live (only needed for real customers, not testing)

While your app is in **Development** mode, you can message a small list of
test/whitelisted numbers with no further steps. To message the general
public, you must switch the app to **Live** mode, which requires:

- A valid, fast-loading, publicly reachable **Privacy Policy URL** set under
  **App Settings → Basic**.
- A **Terms of Service URL** (recommended).
- Note: Meta's link checker times out quickly and can be blocked by bot
  protection (e.g. Cloudflare "Under Attack" mode). If your privacy page
  fails validation, serve it as a plain static HTML page with no bot
  challenge and confirm it loads in under a couple seconds in an incognito
  window.

---

## Part 2 — Supabase (the database)

1. Go to [supabase.com](https://supabase.com) → **New Project**.
2. Choose an organization, name the project, set a database password (save
   it somewhere safe — you likely won't need it directly, but keep it), pick
   a region close to your users.
3. Once the project finishes provisioning, go to **Project Settings → API**.
4. Copy two values:
   - **Project URL**
   - **service_role secret key** (NOT the "anon public" key — the backend
     needs the secret one for full access; never expose this in a browser)

These two values are what Claude will ask for first when setting up `.env`.

---

## Part 3 — Anthropic (powers the AI reply agents)

1. Go to [console.anthropic.com](https://console.anthropic.com) → **API
   Keys** → **Create Key**.
2. Name it, copy the key immediately (shown once).
3. Make sure the account has billing set up so the key can actually make
   requests.

---

## What to do with all of this

Once you have:

- Supabase Project URL + service_role secret key
- Anthropic API key
- A webhook verify token you've invented
- (later) WhatsApp access token + Phone Number ID + WABA ID

Open this project folder in Claude Code and let it read `CLAUDE.md`. Claude
will ask for the first three, set everything up, and tell you exactly when to
come back and add the WhatsApp number.

## Security notes

- Never share your service_role key, Anthropic key, or WhatsApp access token
  in a screenshot, video, or public repo — treat them like passwords.
- The System User access token doesn't expire on its own, but you can revoke
  and regenerate it any time from Business Settings if it ever leaks.
- Rotate your Supabase database password and API keys if you ever suspect
  they were exposed.
