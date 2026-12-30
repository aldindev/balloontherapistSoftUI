// Sign-in through Netlify Identity. The password goes straight to Netlify and is never stored.
const API = "/.netlify/identity";
const KEY = "bt-admin-session";
let session = null;
try { session = JSON.parse(localStorage.getItem(KEY)); } catch { /* start signed out */ }

function keep(value) {
  session = value && { access: value.access_token, refresh: value.refresh_token, expires: Date.now() + value.expires_in * 1000 };
  try { session ? localStorage.setItem(KEY, JSON.stringify(session)) : localStorage.removeItem(KEY); } catch { /* works until the tab closes */ }
}

async function call(path, options = {}) {
  const res = await fetch(API + path, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error_description || body.msg || "Could not reach the sign-in service."), { status: res.status });
  return body;
}
const post = (path, body) => call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const grant = (fields) => call("/token", { method: "POST", body: new URLSearchParams(fields) });

export const signedIn = () => Boolean(session);
export const signIn = async (email, password) => keep(await grant({ grant_type: "password", username: email, password }));
export const forgot = (email) => post("/recover", { email });
export const acceptInvite = async (token, password) => keep(await post("/verify", { type: "signup", token, password }));
export async function resetPassword(token, password) {
  if (token) keep(await post("/verify", { type: "recovery", token }));
  await call("/user", { method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access}` }, body: JSON.stringify({ password }) });
}
export async function signOut() {
  const token = session?.access;
  keep(null);
  if (token) await call("/logout", { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
}
let refreshing = null;
export async function accessToken() {
  if (!session) return null;
  if (session.expires - Date.now() > 60_000) return session.access;
  refreshing ??= grant({ grant_type: "refresh_token", refresh_token: session.refresh })
    .then(keep, (e) => { if (e.status) keep(null); else throw e; })
    .finally(() => { refreshing = null; });
  await refreshing;
  return session?.access ?? null;
}
