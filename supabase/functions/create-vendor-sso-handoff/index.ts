// Supabase Edge Function: create-vendor-sso-handoff
// STATUS: Source ready for review. NOT deployed to production.
// Generates a short-lived (2 min), single-use random handoff code whose SHA-256 hash
// is stored in private.vendor_sso_handoffs. Zero Supabase access/refresh tokens in URLs.

import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_DESTINATIONS = new Set(["/vendor/verification"]);
const HANDOFF_TTL_SECONDS = 120;

const DEFAULT_ALLOWED_ORIGINS = [
  "https://vendor.rivocity.com",
  "https://rivocity.com",
];

function getAllowedOrigins(): Set<string> {
  const configured = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured]);
}

function resolveCorsHeaders(req: Request): { headers: Record<string, string>; originAllowed: boolean } {
  const origin = req.headers.get("Origin")?.trim().replace(/\/+$/, "") ?? "";
  const allowedOrigins = getAllowedOrigins();
  const baseHeaders: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (!origin) {
    return { headers: baseHeaders, originAllowed: true };
  }
  if (!allowedOrigins.has(origin)) {
    return { headers: baseHeaders, originAllowed: false };
  }
  return {
    headers: { ...baseHeaders, "Access-Control-Allow-Origin": origin },
    originAllowed: true,
  };
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomCode(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req: Request) => {
  const { headers: corsHeaders, originAllowed } = resolveCorsHeaders(req);
  if (!originAllowed) {
    return new Response(JSON.stringify({ error: "Origin not allowed" }), {
      status: 403,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return new Response(JSON.stringify({ error: "Server configuration missing" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Missing authorization header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => ({}));
    const destination =
      typeof body?.destination === "string" && body.destination.trim()
        ? body.destination.trim()
        : "/vendor/verification";

    if (!ALLOWED_DESTINATIONS.has(destination)) {
      return new Response(JSON.stringify({ error: "Invalid destination" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Verify caller identity with their JWT
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: authErr,
    } = await userClient.auth.getUser();
    if (authErr || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Verify caller maps to a real vendor row
    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: vendor, error: vendorErr } = await adminClient
      .from("vendors")
      .select("id")
      .eq("auth_user_id", user.id)
      .maybeSingle();

    if (vendorErr || !vendor) {
      return new Response(JSON.stringify({ error: "Vendor profile not found for user" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const code = randomCode();
    const codeHash = await sha256Hex(code);
    const expiresAt = new Date(Date.now() + HANDOFF_TTL_SECONDS * 1000).toISOString();

    const { error: insertErr } = await adminClient
      .schema("private")
      .from("vendor_sso_handoffs")
      .insert({
        code_hash: codeHash,
        auth_user_id: user.id,
        vendor_id: vendor.id,
        destination,
        expires_at: expiresAt,
      });

    if (insertErr) {
      return new Response(JSON.stringify({ error: "Failed to create handoff" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(
      JSON.stringify({ code, destination, expires_at: expiresAt }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
      },
    );
  } catch {
    return new Response(JSON.stringify({ error: "Unexpected error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
