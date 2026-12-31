import * as auth from "./session.js";
import { checkPages, DESCRIPTION, ENDING, showProblems, showSearch, showStats, TITLE } from "./reports.js?v=3";

const $ = (id) => document.getElementById(id);
const views = ["loading", "sign-in", "set-password", "app"];
const show = (id) => views.forEach((v) => { $(v).hidden = v !== id; });

let albums = [];
let site = { title: "", description: "" };
let version = null;
let dirty = false;        // edits not saved yet
let unpublished = false;  // saved edits not on the website yet
let busy = false;
let uploading = 0;
let current = null;       // album being edited
let photo = null;         // photo open in the dialog

// ---------- Messages ----------
let timer;
function say(text, bad = false) {
  const m = $("message");
  // An open dialog covers the page, so show the message inside it.
  (document.querySelector("dialog[open]") ?? document.body).append(m);
  m.textContent = text;
  m.className = bad ? "bad" : "";
  m.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { m.hidden = true; }, bad ? 9000 : 4000);
}
function ask(text, yes, { input = false } = {}) {
  $("ask-text").textContent = text;
  $("ask-yes").textContent = yes;
  $("ask-label").hidden = !input;
  $("ask-input").value = "";
  const d = $("ask");
  d.returnValue = "";
  d.showModal();
  if (input) $("ask-input").focus();
  return new Promise((done) => {
    d.onclose = () => done(d.returnValue === "yes" ? (input ? $("ask-input").value.trim() : true) : null);
  });
}
$("ask-yes").onclick = () => $("ask").close("yes");
$("ask-no").onclick = () => $("ask").close();
$("ask-input").onkeydown = (e) => { if (e.key === "Enter") $("ask").close("yes"); };

// ---------- Server ----------
async function api(method, path, body, type = "application/json") {
  const token = await auth.accessToken();
  if (!token) { show("sign-in"); throw new Error("Please sign in again."); }
  let res;
  try {
    res = await fetch(`/api/admin/${path}`, {
      method, body: type === "application/json" && body ? JSON.stringify(body) : body,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": type } : {}) },
    });
  } catch { throw new Error("No connection. Check your internet and try again."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Something went wrong. Please try again."), { status: res.status, code: data.code });
  return data;
}

function status() {
  $("state").textContent = busy ? "Working…" : uploading ? "Uploading photos…" : dirty ? "Changes not saved" : unpublished ? "Draft saved, not on the website yet" : "Everything is on the website";
  $("save").disabled = busy || uploading > 0 || !dirty;
  $("publish").disabled = busy || uploading > 0 || (!dirty && !unpublished);
}
const changed = () => { dirty = true; status(); };

async function save() {
  // Edits made while the save is running must stay marked as unsaved.
  const sent = JSON.stringify([albums, site]);
  const result = await api("PUT", "albums", { albums, site, version });
  version = result.version;
  unpublished = true;
  dirty = JSON.stringify([albums, site]) !== sent;
}
async function run(work, done) {
  if (busy) return;
  busy = true; status();
  try { await work(); if (done) say(done); } catch (e) { say(e.message, true); } finally { busy = false; status(); }
}
$("save").onclick = () => run(save, "Draft saved.");
$("publish").onclick = async () => {
  if (!(await ask("Publish your changes? Visitors will see them in about a minute.", "Publish"))) return;
  run(async () => {
    if (dirty) await save();
    await api("POST", "publish");
    unpublished = false;
  }, "Published. The website will update in about a minute.");
};
addEventListener("beforeunload", (e) => { if (dirty || uploading) e.preventDefault(); });

// ---------- Pictures ----------
const fullPath = (album, p) => (p.startsWith("photos/") ? p : `${album.folder}/${p}`);
const sized = (path, w) => `/.netlify/images?url=${encodeURIComponent("/" + path)}&w=${w}&q=70`;
function picture(path, w) {
  const img = new Image();
  img.loading = "lazy"; img.alt = ""; img.src = sized(path, w);
  return img;
}
function button(text, onclick, label) {
  const b = document.createElement("button");
  b.type = "button"; b.textContent = text; b.onclick = onclick;
  if (label) b.setAttribute("aria-label", label);
  return b;
}
const move = (list, from, to) => list.splice(to, 0, ...list.splice(from, 1));

function sortable(listElement, getList, redraw) {
  let from = null;
  const item = (e) => e.target.closest("li");
  listElement.ondragstart = (e) => { from = [...listElement.children].indexOf(item(e)); item(e).classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", ""); };
  listElement.ondragover = (e) => { if (from === null) return; e.preventDefault(); listElement.querySelector(".over")?.classList.remove("over"); item(e)?.classList.add("over"); };
  listElement.ondrop = (e) => {
    if (from === null) return;
    e.preventDefault();
    const to = [...listElement.children].indexOf(item(e));
    if (to >= 0 && to !== from) { move(getList(), from, to); changed(); }
    from = null; redraw();
  };
  listElement.ondragend = () => { from = null; listElement.querySelectorAll(".over, .dragging").forEach((x) => x.classList.remove("over", "dragging")); };
}

// ---------- Album list ----------
function drawAlbums() {
  $("albums").replaceChildren(...albums.map((a, i) => {
    const li = document.createElement("li");
    li.draggable = true;
    let cover;
    if (a.cover) cover = picture(a.cover, 200);
    else { cover = document.createElement("span"); cover.className = "no-cover"; }
    const open = button("", () => openAlbum(a));
    open.className = "open";
    const small = document.createElement("small");
    const n = a.photos.length - a.hidden.length;
    small.textContent = `${n} ${n === 1 ? "photo" : "photos"}${a.published ? "" : " · Hidden from the website"}`;
    open.append(a.title, small);
    const step = (d) => { move(albums, i, i + d); changed(); drawAlbums(); $("albums").children[i + d].querySelector(d < 0 ? ".up" : ".down").focus(); };
    const up = button("↑", () => step(-1), `Move ${a.title} up`); up.className = "move up"; up.disabled = i === 0;
    const down = button("↓", () => step(1), `Move ${a.title} down`); down.className = "move down"; down.disabled = i === albums.length - 1;
    li.append(cover, open, up, down);
    return li;
  }));
}
sortable($("albums"), () => albums, drawAlbums);

$("new-album").onclick = async () => {
  const title = await ask("What is the new album called?", "Create", { input: true });
  if (!title) return;
  const base = title.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "album";
  let slug = base;
  for (let n = 2; albums.some((a) => a.page === `pages/works/${slug}.html`) || slug === "page1"; n++) slug = `${base}-${n}`;
  const album = {
    title, page: `pages/works/${slug}.html`, folder: "", cover: "", seoTitle: `${title} Balloon Decorations`.slice(0, 70),
    photoText: `${title} balloon decorations`, summary: "", intro: "", updated: "", published: false, hidden: [], captions: {}, photos: [],
  };
  albums.unshift(album);
  changed();
  openAlbum(album);
};

// ---------- Google connection ----------
const answers = {
  connected: "Google is connected.",
  cancelled: "Google was not connected, because it was cancelled.",
  permissions: "Google was not connected. Tick both boxes on Google's page: Analytics and Search Console.",
  expired: "That took too long, so Google was not connected. Please try again.",
  secret: "Google did not accept GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET. Check both in Netlify.",
  failed: "Google could not be connected. Please try again.",
};
async function connectGoogle(e) {
  if (dirty || uploading) return say("Save your draft first. Connecting opens Google's page here.", true);
  const b = e.currentTarget;
  b.disabled = true;
  try { location.assign((await api("POST", "google")).url); } catch (err) { b.disabled = false; say(err.message, true); }
}
async function disconnectGoogle() {
  if (!(await ask("Disconnect Google? The statistics and Google searches stop showing here.", "Disconnect"))) return;
  run(async () => {
    await api("DELETE", "google");
    openTab(document.querySelector("[data-tab][aria-current]").dataset.tab);
  }, "Google is disconnected.");
}

// ---------- Tabs ----------
const tabs = { albums: "list-view", stats: "stats-view", seo: "seo-view" };
function openTab(name) {
  current = null;
  $("album-view").hidden = true;
  for (const [t, view] of Object.entries(tabs)) {
    $(view).hidden = t !== name;
    const b = document.querySelector(`[data-tab="${t}"]`);
    if (t === name) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  if (name === "albums") drawAlbums();
  if (name === "stats") showStats({ api, albums, connectGoogle, disconnectGoogle });
  if (name === "seo") { fillSite(); drawProblems(); showSearch({ api, albums, connectGoogle, disconnectGoogle }); }
  scrollTo(0, 0);
}
document.querySelectorAll("[data-tab]").forEach((b) => { b.onclick = () => openTab(b.dataset.tab); });
$("stats-days").onchange = () => showStats({ api, albums, connectGoogle, disconnectGoogle });
$("search-days").onchange = () => showSearch({ api, albums, connectGoogle, disconnectGoogle });
$("run-check").onclick = () => checkPages(albums);

function count(id, length, best) {
  $(id).textContent = `${length} characters. ${length > best ? `Google may cut it off after about ${best}.` : `Good, up to about ${best}.`}`;
}
const siteForm = $("site-form");
function countSite() { count("site-title-count", site.title.length, TITLE); count("site-description-count", site.description.length, DESCRIPTION); }
function fillSite() { siteForm.elements.title.value = site.title; siteForm.elements.description.value = site.description; countSite(); }
const drawProblems = () => showProblems({ albums, site }, (album) => {
  if (album) { openTab("albums"); openAlbum(album); } else siteForm.elements.title.focus();
});
siteForm.onsubmit = (e) => e.preventDefault();
siteForm.oninput = (e) => { site[e.target.name] = e.target.value; countSite(); drawProblems(); changed(); };

// ---------- One album ----------
const form = $("album-form");
const fields = ["title", "summary", "intro", "seoTitle", "photoText"];
function countAlbum() {
  count("intro-count", current.intro.length, DESCRIPTION);
  $("seoTitle-count").textContent = `"${ENDING.trim()}" is added at the end. ${current.seoTitle.length + ENDING.length} characters in total, best up to about ${TITLE}.`;
}
function openAlbum(a) {
  current = a;
  a.captions ??= {};
  for (const f of fields) form.elements[f].value = a[f];
  form.elements.published.checked = a.published;
  countAlbum();
  $("album-heading").textContent = a.title;
  $("upload-state").textContent = "";
  $("list-view").hidden = true; $("album-view").hidden = false;
  drawPhotos();
  scrollTo(0, 0); $("album-heading").focus();
}
function closeAlbum() {
  current = null;
  $("album-view").hidden = true; $("list-view").hidden = false;
  drawAlbums(); scrollTo(0, 0);
}
$("back").onclick = closeAlbum;
form.onsubmit = (e) => e.preventDefault();
form.oninput = (e) => {
  const { name, value, checked } = e.target;
  if (name === "published") {
    const missing = !current.cover ? "Add a photo first." : ["summary", "intro", "seoTitle", "photoText"].some((f) => !current[f].trim()) ? "Fill in all the text boxes first." : "";
    if (checked && missing) { e.target.checked = false; return say(missing, true); }
    current.published = checked;
  } else current[name] = value;
  if (name === "title") $("album-heading").textContent = value;
  countAlbum();
  changed();
};
$("delete-album").onclick = async () => {
  if (uploading) return say("Wait until the photos have finished uploading.", true);
  if (!(await ask(`Delete "${current.title}"? It leaves the website when you publish. To keep it for later, hide it instead.`, "Delete"))) return;
  albums.splice(albums.indexOf(current), 1);
  changed(); closeAlbum();
};

function drawPhotos() {
  $("photos").replaceChildren(...current.photos.map((p, i) => {
    const li = document.createElement("li");
    li.draggable = true;
    const hidden = current.hidden.includes(p), cover = current.cover === fullPath(current, p);
    if (hidden) li.className = "is-hidden";
    const b = button("", () => openPhoto(p), `Photo ${i + 1}${cover ? ", cover" : ""}${hidden ? ", hidden" : ""}`);
    b.append(picture(fullPath(current, p), 240));
    li.append(b);
    if (hidden || cover) {
      const s = document.createElement("span");
      s.className = "badge"; s.textContent = [cover && "Cover", hidden && "Hidden"].filter(Boolean).join(" · ");
      li.append(s);
    }
    return li;
  }));
}
sortable($("photos"), () => current.photos, drawPhotos);

// ---------- Photo dialog ----------
function openPhoto(p) {
  photo = p;
  const i = current.photos.indexOf(p), hidden = current.hidden.includes(p);
  $("photo-title").textContent = `Photo ${i + 1} of ${current.photos.length}`;
  const src = sized(fullPath(current, p), 1200);
  if (!$("photo-large").src.endsWith(src)) $("photo-large").src = src;
  $("photo-caption").value = current.captions[p] ?? "";
  $("photo-hide").textContent = hidden ? "Show" : "Hide";
  $("photo-cover").disabled = current.cover === fullPath(current, p);
  $("photo-first").disabled = $("photo-left").disabled = i === 0;
  $("photo-right").disabled = i === current.photos.length - 1;
  if (!$("photo-dialog").open) $("photo-dialog").showModal();
}
const act = (work) => () => { work(); changed(); drawPhotos(); if (current.photos.includes(photo)) openPhoto(photo); else $("photo-dialog").close(); };
const at = () => current.photos.indexOf(photo);
$("photo-caption").oninput = (e) => { if (e.target.value.trim()) current.captions[photo] = e.target.value; else delete current.captions[photo]; changed(); };
$("photo-cover").onclick = act(() => { current.cover = fullPath(current, photo); });
$("photo-hide").onclick = act(() => { current.hidden = current.hidden.includes(photo) ? current.hidden.filter((p) => p !== photo) : [...current.hidden, photo]; });
$("photo-first").onclick = act(() => move(current.photos, at(), 0));
$("photo-left").onclick = act(() => move(current.photos, at(), at() - 1));
$("photo-right").onclick = act(() => move(current.photos, at(), at() + 1));
$("photo-remove").onclick = async () => {
  if (!(await ask("Remove this photo from the album? To keep it for later, hide it instead.", "Remove"))) return;
  act(() => {
    const wasCover = current.cover === fullPath(current, photo);
    current.photos.splice(at(), 1);
    current.hidden = current.hidden.filter((p) => p !== photo);
    delete current.captions[photo];
    if (wasCover) {
      const next = current.photos.find((p) => !current.hidden.includes(p));
      current.cover = next ? fullPath(current, next) : "";
      if (!next) { current.published = false; form.elements.published.checked = false; }
    }
  })();
};
$("photo-done").onclick = () => $("photo-dialog").close();

// ---------- Upload ----------
// Shrinks the photo in the browser. This also drops hidden data such as the GPS location.
async function shrink(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error(`${file.name} can't be read here. Save it as JPG first.`); }
  const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.85));
  if (!blob) throw new Error(`${file.name} could not be prepared.`);
  return blob;
}
async function upload(files) {
  if (!files.length) return;
  if (uploading) return say("Wait until the current photos have finished uploading.", true);
  const album = current, failed = [];
  let done = 0;
  uploading = files.length; status();
  const report = (t) => { if (current === album) $("upload-state").textContent = t; };
  for (const file of files) {
    report(`Uploading ${done + failed.length + 1} of ${files.length}…`);
    try {
      const { photo: p } = await api("POST", "photos", await shrink(file), "image/jpeg");
      album.photos.push(p);
      album.cover ||= p;
      done++; changed();
      if (current === album) drawPhotos();
    } catch (e) {
      failed.push(e.message);
      if (e.status === 401 || e.status === 403) break;
    }
  }
  uploading = 0; status();
  report(`${done} of ${files.length} uploaded.${failed.length ? " " + [...new Set(failed)].join(" ") : ""}`);
  if (done) run(save, "Photos added and draft saved.");
}
$("files").onchange = (e) => { const files = [...e.target.files]; e.target.value = ""; upload(files); };
const drop = $("drop");
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
drop.ondragleave = () => drop.classList.remove("over");
drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); upload([...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"))); };

// ---------- Sign in ----------
async function start() {
  if (!auth.signedIn()) return show("sign-in");
  show("loading");
  try {
    const data = await api("GET", "albums");
    ({ albums, site, version, unpublished } = data);
    dirty = false; status(); closeAlbum(); openTab(answer ? "stats" : "albums"); show("app");
    if (answer) say(answers[answer] ?? answers.failed, answer !== "connected");
    answer = null;
  } catch (e) {
    if (e.status === 401 || e.status === 403) await auth.signOut();
    show("sign-in"); say(e.message, true);
  }
}
const submit = (id, work) => {
  $(id).onsubmit = async (e) => {
    e.preventDefault();
    const b = e.target.querySelector(".primary");
    b.disabled = true;
    try { await work(e.target.elements); e.target.reset(); await start(); } catch (err) { say(err.message, true); } finally { b.disabled = false; }
  };
};
submit("sign-in-form", (f) => auth.signIn(f.email.value.trim(), f.password.value));
const [, kind, token] = /^#(invite|recovery|confirmation)_token=([\w-]+)/.exec(location.hash) ?? [];
let answer = /^#google=(\w+)$/.exec(location.hash)?.[1] ?? null;
if (kind || answer) history.replaceState(null, "", location.pathname);
let verified = false;
submit("set-password-form", async (f) => {
  if (kind === "invite") return auth.acceptInvite(token, f.password.value);
  // The link works once. If only the password was refused, try again without it.
  const first = !verified;
  verified = true;
  try { await auth.resetPassword(first ? token : null, f.password.value); } catch (e) { if (first && !auth.signedIn()) verified = false; throw e; }
});
$("forgot").onclick = async () => {
  const email = $("sign-in-form").elements.email;
  if (!email.reportValidity()) return;
  try { await auth.forgot(email.value.trim()); } catch (e) { if (e.status !== 404) return say(e.message, true); }
  say("If that email has an account, a link to set a new password is on its way.");
};
$("sign-out").onclick = async () => {
  if ((dirty || uploading) && !(await ask("You have changes that are not saved. Sign out anyway?", "Sign out"))) return;
  dirty = false; await auth.signOut(); show("sign-in");
};
if (kind === "invite" || kind === "recovery") show("set-password"); else start();
