// Read-only access to Google Analytics and Search Console, given once by an admin with "Connect Google".
import { createHash, randomBytes } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { Problem } from "./lib.mjs";

const SCOPES = ["https://www.googleapis.com/auth/analytics.readonly", "https://www.googleapis.com/auth/webmasters.readonly"];
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const WAIT = 10 * 60 * 1000;

const store = () => getStore({ name: "google", consistency: "strong" });
const hash = (text) => createHash("sha256").update(text).digest("base64url");
const form = (url, fields) => fetch(url, { method: "POST", body: new URLSearchParams(fields) });
const callback = () => `${process.env.URL}/api/admin/google/callback`;
// The admin page shows the Connect button for these.
const connect = (message) => Object.assign(new Problem(503, message), { code: "connect" });

function client() {
  const id = (process.env.GOOGLE_CLIENT_ID ?? "").trim(), secret = (process.env.GOOGLE_CLIENT_SECRET ?? "").trim();
  if (!id || !secret) throw new Problem(503, "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set in Netlify yet.");
  return { id, secret };
}

// Step 1: the address of Google's permission page, and a one-time code that ties the answer to this browser.
export async function startConnect() {
  const { id } = client();
  const state = randomBytes(32).toString("base64url"), verifier = randomBytes(48).toString("base64url");
  await store().setJSON("pending", { state: hash(state), verifier, until: Date.now() + WAIT });
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: id, redirect_uri: callback(), response_type: "code", scope: SCOPES.join(" "),
    access_type: "offline", prompt: "consent select_account", state,
    code_challenge: hash(verifier), code_challenge_method: "S256",
  })}`;
  return { url, state };
}

// Step 2: Google sends the browser back here. Returns a word that the admin page turns into a message.
export async function finishConnect(params, cookieState) {
  const { id, secret } = client();
  const state = params.get("state") ?? "";
  const pending = await store().get("pending", { type: "json" });
  if (!state || state !== cookieState || !pending || pending.state !== hash(state)) return "expired";
  await store().delete("pending");
  if (pending.until < Date.now()) return "expired";
  if (params.get("error")) return "cancelled";
  const res = await form(TOKEN_URL, {
    grant_type: "authorization_code", code: params.get("code") ?? "", client_id: id, client_secret: secret,
    redirect_uri: callback(), code_verifier: pending.verifier,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.refresh_token) {
    console.error("Google connect failed", res.status, body.error);
    return body.error === "invalid_client" ? "secret" : "failed";
  }
  // Google lets people untick each permission.
  const given = String(body.scope).split(" ");
  if (!SCOPES.every((s) => given.includes(s))) return "permissions";
  await store().setJSON("connection", { refresh: body.refresh_token, since: new Date().toISOString() });
  return "connected";
}

export async function disconnect() {
  const saved = await store().get("connection", { type: "json" });
  await store().delete("connection");
  if (saved) await form("https://oauth2.googleapis.com/revoke", { token: saved.refresh }).catch(() => {});
}

async function newToken(refresh) {
  const { id, secret } = client();
  const res = await form(TOKEN_URL, { grant_type: "refresh_token", refresh_token: refresh, client_id: id, client_secret: secret });
  const body = await res.json().catch(() => ({}));
  if (res.ok) return { value: body.access_token, until: Date.now() + (body.expires_in - 120) * 1000 };
  console.error("Google sign-in failed", res.status, body.error);
  if (body.error === "invalid_grant") throw connect("The connection to Google has ended. Connect it again.");
  if (body.error === "invalid_client") throw new Problem(503, "Google did not accept GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET. Check both in Netlify.");
  throw new Problem(502, "Google could not answer. Try again in a few minutes.");
}

let cached = null;
async function token() {
  client();
  const saved = await store().get("connection", { type: "json" });
  if (!saved) throw connect("Connect your Google account to see this. The admin can only read the reports, not change anything.");
  if (cached?.refresh !== saved.refresh || cached.until < Date.now()) {
    // Reports that load together share one request.
    const mine = (cached = { refresh: saved.refresh, until: Infinity, promise: newToken(saved.refresh) });
    mine.promise.then((t) => { mine.until = t.until; }, () => { if (cached === mine) cached = null; });
  }
  return (await cached.promise).value;
}

export async function google(url, body, noAccess) {
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  console.error("Google API error", res.status, data.error?.message);
  if (/has not been used|is disabled/i.test(data.error?.message ?? "")) throw new Problem(503, "This Google API is not turned on yet in Google Cloud.");
  if (res.status === 401) { cached = null; throw connect("The connection to Google has ended. Connect it again."); }
  if (res.status === 403 || res.status === 404) throw connect(noAccess);
  if (res.status === 429) throw new Problem(503, "Google's limit was reached. Try again later.");
  throw new Problem(502, "Google could not answer. Try again in a few minutes.");
}
