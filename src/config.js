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
