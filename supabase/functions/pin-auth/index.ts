// supabase/functions/pin-auth/index.ts
// Same behaviour as before, but with fewer sequential round trips on login:
//   before: claim -> getUserById -> profiles -> shops -> generateLink -> verifyOtp -> update  (7 in a row)
//   now:    claim -> [getUserById + profiles + shops] -> generateLink -> verifyOtp            (4 in a row)
import { createClient } from "npm:@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL")!;
const secretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
const secretKey: string = secretKeys
  ? JSON.parse(secretKeys).default
  : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const pepper = Deno.env.get("PIN_PEPPER")!;

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, secretKey, options);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const hex = (buf: ArrayBuffer) =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

const sha256 = async (text: string) =>
  hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

// Imported once per instance instead of on every request
const hmacKey = pepper
  ? crypto.subtle.importKey("raw", new TextEncoder().encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  : null;

// Keyed with a server-only pepper, so a leaked table cannot be brute-forced on its own
async function hashPin(deviceId: string, pin: string) {
  return hex(await crypto.subtle.sign("HMAC", await hmacKey!, new TextEncoder().encode(`${deviceId}:${pin}`)));
}

// Owners have a supervisor profile. Shop terminals are auth users whose id is the shop id.
// Both lookups run at the same time.
async function canUsePin(userId: string) {
  const [{ data: profile }, { data: shop }] = await Promise.all([
    admin.from("profiles").select("role").eq("id", userId).maybeSingle(),
    admin.from("shops").select("id").eq("id", userId).maybeSingle(),
  ]);
  return profile?.role === "supervisor" || !!shop;
}

// Run after the response is sent, so the person does not wait for it
const inBackground = (work: PromiseLike<unknown>) => {
  const p = Promise.resolve(work).catch((e) => console.error("background task failed:", e));
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(p);
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!pepper) return reply({ error: "server_error" }, 500);

  try {
    const { action, pin, deviceId, deviceSecret } = await req.json();

    // Sent by the PIN screen to wake this function. Does nothing else.
    if (action === "warmup") return reply({ ok: true });

    const validPin = typeof pin === "string" && /^\d{4}$/.test(pin);

    // ── Register: needs a signed-in owner or shop ──
    if (action === "register") {
      const token = req.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
      const { data: { user } } = await admin.auth.getUser(token);
      if (!user || !(await canUsePin(user.id))) return reply({ error: "unauthorized" }, 401);
      if (!validPin) return reply({ error: "bad_request" }, 400);

      const id = crypto.randomUUID();
      const secret = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
      const { error } = await admin.from("pin_devices").insert({
        id,
        user_id: user.id,
        secret_hash: await sha256(secret),
        pin_hash: await hashPin(id, pin),
      });
      if (error) throw error;
      return reply({ deviceId: id, deviceSecret: secret });
    }

    if (typeof deviceId !== "string" || typeof deviceSecret !== "string") {
      return reply({ error: "bad_request" }, 400);
    }
    const secretHash = await sha256(deviceSecret);

    if (action === "remove") {
      await admin.from("pin_devices").delete().eq("id", deviceId).eq("secret_hash", secretHash);
      return reply({ ok: true });
    }

    // ── Login: device secret + PIN, no existing session needed ──
    if (action !== "login" || !validPin) return reply({ error: "bad_request" }, 400);

    const { data: rows, error: claimError } = await admin.rpc("claim_pin_attempt", {
      p_device_id: deviceId,
      p_secret_hash: secretHash,
    });
    if (claimError) throw claimError;
    const device = rows?.[0];
    if (!device) return reply({ error: "revoked" });

    const remove = () => admin.from("pin_devices").delete().eq("id", deviceId);

    if (device.pin_hash !== (await hashPin(deviceId, pin))) {
      const left = 5 - device.attempts;
      if (left <= 0) {
        await remove();
        return reply({ error: "revoked" });
      }
      return reply({ error: "wrong_pin", attemptsLeft: left });
    }

    // The user record and the permission check no longer wait for each other
    const [{ data: { user } }, allowed] = await Promise.all([
      admin.auth.admin.getUserById(device.user_id),
      canUsePin(device.user_id),
    ]);
    const banned = (user as { banned_until?: string } | null)?.banned_until;
    if (!user?.email || (banned && new Date(banned) > new Date()) || !allowed) {
      await remove();
      return reply({ error: "revoked" });
    }

    // Mint a brand new session. generateLink does not send an email.
    const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email: user.email });
    if (linkError) throw linkError;

    // Separate client, so the admin client never picks up a user session
    const { data: auth, error: otpError } = await createClient(url, secretKey, options).auth.verifyOtp({
      type: "email",
      token_hash: link.properties.hashed_token,
    });
    if (otpError || !auth.session) throw otpError ?? new Error("No session returned");

    inBackground(
      admin.from("pin_devices").update({ attempts: 0, last_used_at: new Date().toISOString() }).eq("id", deviceId),
    );

    return reply({ accessToken: auth.session.access_token, refreshToken: auth.session.refresh_token });
  } catch (err) {
    console.error("pin-auth failed:", err);
    return reply({ error: "server_error" }, 500);
  }
});
