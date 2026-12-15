// share-invite: share a trip with an email that has no account yet.
// Verifies the caller owns the trip, sends a Supabase invite email, and adds the new user to the trip.
// Runs on Supabase's servers; the admin key comes from the function's built-in environment and never reaches the app.
import { createClient } from "jsr:@supabase/supabase-js@2";

const SITE_URL = "https://jsh3592709.github.io/travel-studio/";
const ALLOWED_ORIGIN = "https://jsh3592709.github.io";
const DAILY_LIMIT = 5;

const cors = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );

    // 1) who is asking?
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u, error: uErr } = await admin.auth.getUser(token);
    if (uErr || !u?.user) return json({ error: "not signed in" }, 401);
    const me = u.user;

    // 2) validate input
    const body = await req.json().catch(() => ({}));
    const tripId = String(body.tripId || "");
    const email = String(body.email || "").trim().toLowerCase();
    const role = body.role === "editor" ? "editor" : "viewer";
    if (!tripId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "bad input" }, 400);
    if (email === (me.email || "").toLowerCase()) return json({ error: "that is you" }, 400);

    // 3) only the trip owner can invite
    const { data: trip } = await admin.from("trips").select("owner").eq("id", tripId).maybeSingle();
    if (!trip || trip.owner !== me.id) return json({ error: "only the owner can share this trip" }, 403);

    // 4) cap invites per person
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const { count } = await admin.from("invite_log").select("id", { count: "exact", head: true })
      .eq("inviter", me.id).gte("created_at", since);
    if ((count ?? 0) >= DAILY_LIMIT) return json({ error: "invite limit reached" }, 429);

    // 5) send the invite (creates the account; they set a password from the email link)
    const { data: inv, error: invErr } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: SITE_URL });
    if (invErr || !inv?.user) {
      const msg = String(invErr?.message || "invite failed");
      if (/already/i.test(msg)) return json({ error: "already has an account" }, 409);
      if (/rate limit/i.test(msg)) return json({ error: "email rate limit" }, 429);
      return json({ error: msg }, 400);
    }

    // 6) give them the trip and log it
    await admin.from("trip_members").upsert({ trip_id: tripId, user_id: inv.user.id, role });
    await admin.from("invite_log").insert({ inviter: me.id, email, trip_id: tripId });
    return json({ ok: true });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
