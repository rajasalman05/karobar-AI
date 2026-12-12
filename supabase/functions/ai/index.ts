// Karobar AI: the only place that talks to the Claude API.
// The API key lives in the ANTHROPIC_API_KEY secret and never reaches the browser.
// Needs a logged-in user (verify_jwt) and spends from a daily allowance per user.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { MAX_BODY_CHARS, buildAnthropicBody, corsHeaders, shapeResponse, upstreamError, validateRequest } from "./logic.ts";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req.headers.get("origin"), Deno.env.get("ALLOWED_ORIGINS") ?? "https://karobar-ai-rho.vercel.app");
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  const err = (status: number, code: string, message: string) => reply(status, { error: { code, message } });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return err(405, "method_not_allowed", "Use POST");

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return err(503, "not_configured", "AI is not set up yet");

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_CHARS) return err(413, "too_large", "Request too large");

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who, error: authError } = await admin.auth.getUser(jwt);
  if (authError || !who?.user) return err(401, "unauthorized", "Please log in again");
  const userId = who.user.id;

  const text = await req.text();
  if (text.length > MAX_BODY_CHARS) return err(413, "too_large", "Request too large");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return err(400, "bad_request", "Body is not JSON");
  }
  const v = validateRequest(parsed);
  if (!v.ok) return err(v.status, v.code, v.message);

  const limit = v.scan ? Number(Deno.env.get("AI_DAILY_SCANS") ?? 15) : Number(Deno.env.get("AI_DAILY_CALLS") ?? 300);
  const { data: allowed, error: takeError } = await admin.rpc("ai_take", {
    p_user: userId,
    p_kind: v.scan ? "scan" : "chat",
    p_limit: limit,
  });
  if (takeError) {
    console.error("ai_take failed", takeError.message);
    return err(500, "internal", "Try again");
  }
  if (!allowed) return err(429, "daily_limit", "Today's AI limit is used up");

  const body = buildAnthropicBody(v, {
    quick: Deno.env.get("AI_MODEL_QUICK") ?? "claude-haiku-5-5",
    default: Deno.env.get("AI_MODEL") ?? "claude-sonnet-5-5",
  });

  let upstream: Response;
  try {
    upstream = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(100_000),
    });
  } catch {
    return err(504, "upstream_timeout", "AI took too long");
  }

  if (!upstream.ok) {
    console.error(JSON.stringify({ u: userId.slice(0, 8), upstream_status: upstream.status }));
    const e = upstreamError(upstream.status);
    return err(e.status, e.code, e.message);
  }

  const out = shapeResponse(await upstream.json());
  console.log(JSON.stringify({ u: userId.slice(0, 8), scan: v.scan, tier: v.tier, usage: out.usage }));
  return reply(200, out);
});
