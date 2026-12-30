import { getStore } from "@netlify/blobs";

export const gallery = () => getStore({ name: "gallery", consistency: "strong" });
export const photoStore = () => getStore({ name: "photos", consistency: "strong" });

export const json = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Asks Netlify Identity who owns the token, then checks the ADMIN_EMAILS list.
// Being signed in is not enough, so an open sign-up page can't let anyone in.
export async function requireAdmin(req) {
  const token = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!token) throw new Problem(401, "Please sign in.");
  const admins = (process.env.ADMIN_EMAILS ?? "").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
  if (!admins.length) throw new Problem(503, "ADMIN_EMAILS is not set in Netlify yet.");
  const res = await fetch(`${process.env.URL}/.netlify/identity/user`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Problem(401, "Your session has ended. Please sign in again.");
  const user = await res.json();
  if (!user.confirmed_at || !admins.includes(String(user.email).toLowerCase())) {
    throw new Problem(403, "This account is not an admin of this site.");
  }
  return user;
}

const PAGE = /^pages\/works\/(?:page\d+\/)?[a-z0-9]+(?:-[a-z0-9]+)*\.html$/;
const REPO_PHOTO = /^[\w .()#-]+\.(?:jpe?g|png|webp)$/i;
export const UPLOAD = /^photos\/[0-9a-f-]{36}\.jpg$/;
const REPO_PATH = /^(?:pages\/works|assets\/img)(?:\/[\w .()#-]+)+$/;
const noDots = (p) => !p.split("/").some((s) => s === "." || s === "..");

const text = (value, name, max, required = true) => {
  if (typeof value !== "string") throw new Problem(400, `${name} must be text.`);
  const v = value.replace(/\s+/g, " ").trim();
  if (required && !v) throw new Problem(400, `${name} is empty.`);
  if (v.length > max) throw new Problem(400, `${name} is longer than ${max} characters.`);
  return v;
};

// Returns a clean copy that holds only known fields. Throws if anything looks wrong.
export function cleanAlbums(albums, previous = []) {
  if (!Array.isArray(albums) || !albums.length || albums.length > 200) throw new Problem(400, "The album list is not valid.");
  const today = new Date().toISOString().slice(0, 10);
  const before = new Map(previous.map((a) => [a.page, a]));
  const pages = new Set();
  return albums.map((a) => {
    const title = text(a?.title, "Album name", 80);
    const page = String(a.page);
    if (!PAGE.test(page) || pages.has(page)) throw new Problem(400, `"${title}" has a page address that is not valid or already used.`);
    pages.add(page);
    const folder = String(a.folder ?? "");
    if (folder && !(REPO_PATH.test(folder) && noDots(folder))) throw new Problem(400, `"${title}" has a folder that is not valid.`);
    if (!Array.isArray(a.photos) || a.photos.length > 1000) throw new Problem(400, `"${title}" has too many photos.`);
    const photos = [...new Set(a.photos.map(String))];
    for (const p of photos) {
      if (!UPLOAD.test(p) && !(folder && REPO_PHOTO.test(p))) throw new Problem(400, `"${title}" has a photo name that is not valid.`);
    }
    const hidden = (Array.isArray(a.hidden) ? a.hidden : []).filter((p) => photos.includes(p));
    const captions = {};
    for (const [p, c] of Object.entries(a.captions ?? {})) {
      if (photos.includes(p) && String(c).trim()) captions[p] = text(c, "Photo description", 200);
    }
    const cover = String(a.cover ?? "");
    if (cover && !UPLOAD.test(cover) && !(REPO_PATH.test(cover) && noDots(cover))) throw new Problem(400, `"${title}" has a cover that is not valid.`);
    const published = a.published === true;
    if (published && !cover) throw new Problem(400, `"${title}" needs a cover photo before it can be shown.`);
    if (published && photos.length === hidden.length) throw new Problem(400, `"${title}" has no visible photos, so it can't be shown.`);
    const clean = {
      title, page, folder, cover,
      seoTitle: text(a.seoTitle, `Google title of "${title}"`, 70, published),
      photoText: text(a.photoText, `Photo text of "${title}"`, 120, published),
      summary: text(a.summary, `Short text of "${title}"`, 250, published),
      intro: text(a.intro, `Description of "${title}"`, 400, published),
      updated: "", published, hidden, captions, photos,
    };
    const old = before.get(page);
    const same = old && JSON.stringify({ ...clean, updated: "" }) === JSON.stringify({ ...clean, ...pick(old, clean), updated: "" });
    clean.updated = same ? old.updated : today;
    return clean;
  });
}
const pick = (old, like) => Object.fromEntries(Object.keys(like).map((k) => [k, old[k] ?? (k === "captions" ? {} : k === "hidden" ? [] : "")]));

export const cleanSite = (site) => ({
  title: text(site?.title, "Home page title", 70),
  description: text(site?.description, "Home page description", 300),
});

// What the public site shows now, for the first visit before anything was saved here.
export async function liveData() {
  const res = await fetch(`${process.env.URL}/data/albums.json`);
  if (!res.ok) throw new Problem(502, "Could not read the current albums.");
  return res.json();
}

const uploadsIn = (albums) => (albums ?? []).flatMap((a) => [...a.photos, a.cover]).filter((p) => UPLOAD.test(p));
// Deletes uploaded files that neither the new, the previous nor the draft version uses.
export async function removeUnused(...versions) {
  const used = new Set(versions.flatMap(uploadsIn));
  const store = photoStore();
  const { blobs } = await store.list();
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  for (const { key } of blobs) {
    if (used.has(`photos/${key}`)) continue;
    const info = await store.getMetadata(key);
    // Leave new files alone: they may belong to an edit that isn't saved yet.
    if (Number(info?.metadata?.uploaded ?? 0) < dayAgo) await store.delete(key);
  }
}
