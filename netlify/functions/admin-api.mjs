import { randomUUID } from "node:crypto";
import { cleanAlbums, cleanSite, gallery, json, liveData, photoStore, Problem, removeUnused, requireAdmin } from "../lib.mjs";

const DRAFT = "draft.json";
const PUBLISHED = "published.json";
const MAX_PHOTO = 5 * 1024 * 1024;

async function readDraft() {
  const entry = await gallery().getWithMetadata(DRAFT, { type: "json" });
  if (entry?.data.site) return { ...entry.data, version: entry.etag };
  const live = await liveData();
  return { albums: entry?.data.albums ?? live.albums, site: live.site, version: entry?.etag ?? null };
}

async function getAlbums() {
  const [draft, published] = await Promise.all([readDraft(), gallery().get(PUBLISHED, { type: "json" })]);
  const live = published?.site ? published : await liveData();
  const same = (key) => JSON.stringify(draft[key]) === JSON.stringify((key === "albums" && published?.albums) || live[key]);
  return json({
    albums: draft.albums,
    site: draft.site,
    version: draft.version,
    unpublished: !same("albums") || !same("site"),
    publishedAt: published?.publishedAt ?? null,
  });
}

async function saveAlbums(req) {
  const body = await req.json().catch(() => null);
  const current = await readDraft();
  // Two tabs or two people: never overwrite a newer save without saying so.
  if ((body?.version ?? null) !== current.version) throw new Problem(409, "These albums were changed somewhere else. Reload the page to get the latest version.");
  const albums = cleanAlbums(body?.albums, current.albums);
  const site = body?.site ? cleanSite(body.site) : current.site;
  const result = await gallery().setJSON(DRAFT, { albums, site }, current.version ? { onlyIfMatch: current.version } : { onlyIfNew: true });
  if (!result.modified) throw new Problem(409, "These albums were changed somewhere else. Reload the page to get the latest version.");
  return json({ albums, site, version: result.etag ?? (await readDraft()).version });
}

async function addPhoto(req) {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_PHOTO) throw new Problem(413, "That photo is too large.");
  const data = await req.arrayBuffer();
  const head = new Uint8Array(data, 0, Math.min(3, data.byteLength));
  if (data.byteLength > MAX_PHOTO) throw new Problem(413, "That photo is too large.");
  if (head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) throw new Problem(415, "That file is not a JPEG photo.");
  const key = `${randomUUID()}.jpg`;
  await photoStore().set(key, data, { metadata: { uploaded: Date.now() } });
  return json({ photo: `photos/${key}` }, 201);
}

async function publish() {
  const hook = process.env.BUILD_HOOK_URL;
  if (!hook?.startsWith("https://api.netlify.com/build_hooks/")) throw new Problem(503, "BUILD_HOOK_URL is not set in Netlify yet.");
  const store = gallery();
  const [draft, previous] = await Promise.all([readDraft(), store.get(PUBLISHED, { type: "json" })]);
  const publishedAt = new Date().toISOString();
  if (previous) {
    await store.setJSON(`history/${previous.publishedAt}.json`, previous);
    const { blobs } = await store.list({ prefix: "history/" });
    for (const { key } of blobs.sort((a, b) => a.key.localeCompare(b.key)).slice(0, -10)) await store.delete(key);
  }
  await store.setJSON(PUBLISHED, { albums: draft.albums, site: draft.site, publishedAt });
  const res = await fetch(`${hook}?trigger_title=${encodeURIComponent("Published from admin")}`, { method: "POST" });
  if (!res.ok) throw new Problem(502, "Netlify did not start the update. Try Publish again.");
  await removeUnused(draft.albums, previous?.albums).catch((e) => console.error("Cleanup failed", e));
  return json({ publishedAt });
}

const routes = {
  "GET /api/admin/albums": getAlbums,
  "PUT /api/admin/albums": saveAlbums,
  "POST /api/admin/photos": addPhoto,
  "POST /api/admin/publish": publish,
};

export default async (req) => {
  try {
    const handler = routes[`${req.method} ${new URL(req.url).pathname.replace(/\/$/, "")}`];
    if (!handler) throw new Problem(404, "Not found.");
    await requireAdmin(req);
    return await handler(req);
  } catch (error) {
    if (error instanceof Problem) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
};

export const config = { path: ["/api/admin/albums", "/api/admin/photos", "/api/admin/publish"] };
