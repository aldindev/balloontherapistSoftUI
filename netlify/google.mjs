// Read-only access to Google Analytics and Search Console through a service account.
import { createSign } from "node:crypto";
import { Problem } from "./lib.mjs";

const SCOPES = "https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/webmasters.readonly";
let cached = null;

export function account() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT;
  if (!raw) throw new Problem(503, "GOOGLE_SERVICE_ACCOUNT is not set in Netlify yet.");
  try {
    const { client_email: email, private_key: key } = JSON.parse(raw);
    if (!email || !key) throw new Error();
    return { email, key: key.replaceAll("\\n", "\n") };
  } catch {
    throw new Problem(503, "GOOGLE_SERVICE_ACCOUNT is not the complete key file. Paste everything in the file, from { to }.");
  }
}

async function token() {
  if (cached && cached.until > Date.now()) return cached.value;
  const { email, key } = account();
  const now = Math.floor(Date.now() / 1000);
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: email, scope: SCOPES, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  let signature;
  try {
    signature = createSign("RSA-SHA256").update(unsigned).sign(key, "base64url");
  } catch {
    throw new Problem(503, "The private key in GOOGLE_SERVICE_ACCOUNT can't be read. Paste the key file again.");
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("Google sign-in failed", res.status, body.error);
    throw new Problem(503, "Google did not accept the key. It may have been deleted. Create a new one.");
  }
  cached = { value: body.access_token, until: Date.now() + (body.expires_in - 120) * 1000 };
  return cached.value;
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
  if (res.status === 403 || res.status === 404) throw new Problem(503, `${noAccess} ${account().email}`);
  if (res.status === 429) throw new Problem(503, "Google's limit was reached. Try again later.");
  throw new Problem(502, "Google could not answer. Try again in a few minutes.");
}
