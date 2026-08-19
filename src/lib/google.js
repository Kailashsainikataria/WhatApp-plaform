// ============================================================
//  lib/google.js — Google Calendar integration.
//  Uses OAuth so the agent can read free slots and create events
//  on YOUR calendar. Tokens are stored per tenant in cx_integrations.
// ============================================================
import { config } from "../config.js";
import { db } from "../db.js";

// These come from your Google Cloud project (same style as the Sheets setup).
// Put them in .env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || "";
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || "";
const REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || "";
// full calendar scope: needed to BOTH read free/busy availability AND create events
const SCOPE = "https://www.googleapis.com/auth/calendar";

// True only when the Google OAuth credentials have been filled in on the server.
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
  return d; // { access_token, refresh_token, expires_in, ... }
}

// refresh an expired access token using the stored refresh_token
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

// list busy/free for a day range (used by the agent's check_availability)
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

// Format a UTC instant as a friendly IST label, e.g. "Fri, Jul 3, 3:00 PM".
function fmtIST(ms) {
  return new Date(ms).toLocaleString("en-US", {
    timeZone: "Asia/Kolkata", weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true,
  });
}

// Return real free meeting slots from the connected calendar, within IST working
// hours over the next few days. Each slot has an ISO start_time (to book with)
// and a human label (to offer the lead).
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

  // "now" as IST wall-clock fields
  const istNow = new Date(now.getTime() + TZ);
  const slots = [];
  for (let off = 0; off <= days && slots.length < count; off++) {
    const day = new Date(istNow.getTime() + off * 86400000);
    const y = day.getUTCFullYear(), mo = day.getUTCMonth(), da = day.getUTCDate();
    const dow = day.getUTCDay();
    if (dow === 0) continue; // skip Sundays
    for (let h = workStart; h < workEnd && slots.length < count; h++) {
      const startMs = Date.UTC(y, mo, da, h, 0, 0) - TZ; // IST wall time -> real UTC instant
      const endMs = startMs + durationMin * 60000;
      if (startMs <= now.getTime() + 60 * 60000) continue; // at least 1h ahead
      const clash = busy.some(([bs, be]) => startMs < be && endMs > bs);
      if (!clash) slots.push({ start_time: new Date(startMs).toISOString(), label: fmtIST(startMs) });
    }
  }
  return { ok: true, slots };
}

// create a calendar event (used by the agent's book_meeting)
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
