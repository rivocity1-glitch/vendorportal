// Supabase Edge Function: redeem-vendor-sso-handoff
// STATUS: Source ready for review. NOT deployed to production.
// Atomically redeems a single-use, 2-minute handoff code by SHA-256 hash and returns
// a one-time Supabase Auth email OTP hashed_token so the website can call verifyOtp().
// Zero access/refresh tokens are ever transmitted in URLs.

import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_DESTINATIONS = new Set(["/vendor/verification"]);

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
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(JSON.stringify({ error: "Server configuration missing" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => ({}));
    const code = typeof body?.code === "string" ? body.code.trim().toLowerCase() : "";
    if (!/^[0-9a-f]{64}$/.test(code)) {
      return new Response(JSON.stringify({ error: "Invalid handoff code" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const codeHash = await sha256Hex(code);
    const nowIso = new Date().toISOString();
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // Atomic single-use redemption: only succeeds once and only before expiry
    const { data: handoff, error: updateErr } = await adminClient
      .schema("private")
      .from("vendor_sso_handoffs")
      .update({ consumed_at: nowIso })
      .eq("code_hash", codeHash)
      .is("consumed_at", null)
      .gt("expires_at", nowIso)
      .select("id, auth_user_id, vendor_id, destination")
      .maybeSingle();

    if (updateErr || !handoff) {
      return new Response(JSON.stringify({ error: "Handoff code is invalid, expired, or already used" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!ALLOWED_DESTINATIONS.has(handoff.destination)) {
      return new Response(JSON.stringify({ error: "Invalid destination" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Re-verify vendor ownership matches auth_user_id
    const { data: vendor } = await adminClient
      .from("vendors")
      .select("id, auth_user_id")
      .eq("id", handoff.vendor_id)
      .eq("auth_user_id", handoff.auth_user_id)
      .maybeSingle();

    if (!vendor) {
      return new Response(JSON.stringify({ error: "Vendor ownership mismatch" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: authUser, error: userErr } = await adminClient.auth.admin.getUserById(
      handoff.auth_user_id,
    );
    if (userErr || !authUser?.user?.email) {
      return new Response(JSON.stringify({ error: "Associated auth account unavailable" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Generate a one-time hashed token for client-side verifyOtp({ token_hash, type: 'email' })
    const { data: linkData, error: linkErr } = await adminClient.auth.admin.generateLink({
      type: "magiclink",
      email: authUser.user.email,
    });

    if (linkErr || !linkData?.properties?.hashed_token) {
      return new Response(JSON.stringify({ error: "Failed to issue verification token" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(
      JSON.stringify({
        token_hash: linkData.properties.hashed_token,
        type: "magiclink",
        destination: handoff.destination,
        vendor_id: handoff.vendor_id,
      }),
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
