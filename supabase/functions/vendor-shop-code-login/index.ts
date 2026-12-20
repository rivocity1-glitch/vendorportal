import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const body = await req.json();
    const code = String(body?.shop_code || "").trim().toUpperCase();
    const password = body?.password;
    if (!/^RIVO-[A-Z0-9-]{3,20}$/.test(code) || typeof password !== "string" || !password || password.length > 256) {
      return json({ error: "Invalid shop code or password." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceKey) {
      console.error("Missing required Supabase function secrets.");
      return json({ error: "Login service is temporarily unavailable." }, 500);
    }

    const ip = req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip");
    if (!ip) return json({ error: "Login service could not verify the client network." }, 503);

    const ipHash = await sha256(ip.trim());
    const admin = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: allowed, error: rateLimitError } = await admin.rpc(
      "consume_vendor_login_attempt",
      { p_ip_hash: ipHash },
    );
    if (rateLimitError) {
      console.error("Vendor login rate-limit check failed:", rateLimitError);
      return json({ error: "Login service is temporarily unavailable." }, 503);
    }
    if (allowed !== true) {
      return json({ error: "Too many login attempts. Please wait 15 minutes and try again." }, 429);
    }

    const { data: vendor, error: lookupError } = await admin
      .from("vendors")
      .select("email,status")
      .eq("shop_code", code)
      .maybeSingle();

    if (lookupError || !vendor?.email) {
      return json({ error: "Invalid shop code or password." }, 401);
    }

    // Always verify the password before revealing the account's approval state.
    const auth = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await auth.auth.signInWithPassword({
      email: String(vendor.email).trim().toLowerCase(),
      password,
    });

    if (error || !data.session || !data.user) {
      return json({ error: "Invalid shop code or password." }, 401);
    }

    if (String(vendor.status || "").toLowerCase() !== "approved") {
      await auth.auth.signOut();
      const status = String(vendor.status || "").toLowerCase();
      return json({
        error: status === "pending"
          ? "Your account application is currently pending approval."
          : status === "suspended"
            ? "Your vendor account has been suspended."
            : "Access denied. Please contact vendor support.",
      }, 403);
    }

    await admin.rpc("reset_vendor_login_attempts", { p_ip_hash: ipHash });

    return json({
      session: {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        expires_at: data.session.expires_at,
        expires_in: data.session.expires_in,
        token_type: data.session.token_type,
      },
      user: { id: data.user.id, email: data.user.email },
    });
  } catch (error) {
    console.error("Shop-code login failed:", error);
    return json({ error: "Unable to sign in. Please try again." }, 500);
  }
});
