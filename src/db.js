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
// Every query is scoped to this tenant. When you go multi-client later,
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
