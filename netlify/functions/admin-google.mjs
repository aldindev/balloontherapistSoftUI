// Connects and disconnects the Google account that the reports are read with.
import { json, Problem, requireAdmin } from "../lib.mjs";
import { disconnect, finishConnect, startConnect } from "../google.mjs";

const COOKIE = "__Host-bt-google";
const cookie = (value, seconds) => `${COOKIE}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;

export default async (req) => {
  // Google sends the browser here without the admin's login, so the one-time code and cookie are checked instead.
  if (new URL(req.url).pathname.endsWith("/callback")) {
    let result = "failed";
    if (req.method === "GET") {
      const state = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(req.headers.get("cookie") ?? "")?.[1];
      result = await finishConnect(new URL(req.url).searchParams, state).catch((e) => { console.error(e); return "failed"; });
    }
    return new Response(null, { status: 302, headers: { Location: `/admin/#google=${result}`, "Set-Cookie": cookie("", 0), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  }
  try {
    await requireAdmin(req);
    if (req.method === "POST") {
      const { url, state } = await startConnect();
      const res = json({ url });
      res.headers.set("Set-Cookie", cookie(state, 600));
      return res;
    }
    if (req.method === "DELETE") { await disconnect(); return json({ ok: true }); }
    throw new Problem(405, "Not allowed.");
  } catch (error) {
    if (error instanceof Problem) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
};

export const config = { path: ["/api/admin/google", "/api/admin/google/callback"] };
