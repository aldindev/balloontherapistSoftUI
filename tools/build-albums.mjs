// Builds every album page, the album cards on the home page and sitemap.xml
// from data/albums.json. It needs Node.js 18 or newer and nothing else.
//   Run from the project folder:  node tools/build-albums.mjs
//
// Netlify runs this on every deploy, with the albums published from /admin/.
// Once something was published there, edit albums in /admin/, not in data/albums.json.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://balloontherapist.com/";
const read = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const write = (p, text) => {
  mkdirSync(dirname(join(ROOT, p)), { recursive: true });
  writeFileSync(join(ROOT, p), text);
};
const esc = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const encPath = (p) => p.split("/").map(encodeURIComponent).join("/");
// Netlify resizes the photo on request. The originals stay as they are.
const resized = (p, w) => `/.netlify/images?url=${encodeURIComponent("/" + p)}&amp;w=${w}&amp;q=72`;

// Opened from a folder on a PC there is no Netlify, so fall back to the original photo.
const FALLBACK = `onerror="this.onerror=null;this.removeAttribute('srcset');this.src=this.dataset.original"`;
const image = (p, { up, alt, sizes, widths, cls = "", eager = false }) =>
  `<img src="${resized(p, widths[0])}" srcset="${widths.map((w) => `${resized(p, w)} ${w}w`).join(", ")}" sizes="${sizes}" data-original="${up}${encPath(p)}" alt="${esc(alt)}"${eager ? "" : ' loading="lazy"'} decoding="async"${cls ? ` class="${cls}"` : ""} ${FALLBACK} />`;

const { albums: all, site } = JSON.parse(read("data/albums.json"));
const albums = all.filter((a) => a.published);

const card = (a, up, heading) => `            <div class="col-lg-4 col-md-6">
              <div class="card card-blog card-plain">
                <div class="position-relative">
                  <a class="d-block blur-shadow-image" href="${up}${a.page}">
                    ${image(a.cover, { up, alt: a.photoText, widths: [480, 900], sizes: "(min-width: 992px) 360px, (min-width: 768px) 50vw, 100vw", cls: "img-fluid shadow border-radius-lg album-cover" })}
                  </a>
                </div>
                <div class="card-body px-1 pt-3">
                  <a href="${up}${a.page}"><${heading} class="h5">${esc(a.title)}</${heading}></a>
                  <p>${esc(a.summary)}</p>
                </div>
              </div>
            </div>`;

const template = read("tools/album-template.html");
albums.forEach((a, i) => {
  const up = "../".repeat(a.page.split("/").length - 1);
  const photos = a.photos.filter((p) => !a.hidden.includes(p));
  const grid = photos
    .map((file, n) => {
      // "photos/..." was uploaded from the admin page. Anything else is in the album's folder.
      const p = file.startsWith("photos/") ? file : `${a.folder}/${file}`;
      const alt = a.captions?.[file] || `${a.photoText}, photo ${n + 1} of ${photos.length}`;
      return `          <a class="photo" href="${up}${encPath(p)}" data-large="${resized(p, 1600)}">${image(p, { up, alt, widths: [320, 640], sizes: "(min-width: 992px) 25vw, (min-width: 576px) 33vw, 50vw", eager: n < 4 })}</a>`;
    })
    .join("\n");
  const more = [1, 2, 3].map((k) => albums[(i + k) % albums.length]).filter((m, k, list) => m !== a && list.indexOf(m) === k);
  const values = {
    UP: up,
    TITLE: esc(a.title),
    PAGE_TITLE: esc(`${a.seoTitle} | Balloon Therapist`),
    DESCRIPTION: esc(a.intro),
    INTRO: esc(a.intro),
    URL: SITE + a.page,
    COVER_URL: SITE + encPath(a.cover),
    COVER: up + encPath(a.cover),
    COUNT: String(photos.length),
    PHOTOS: grid,
    MORE: more.map((m) => card(m, up, "h3")).join("\n"),
  };
  write(a.page, template.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!(k in values)) throw new Error(`Unknown placeholder ${k}`);
    return values[k];
  }));
});

// Remove pages of albums that are hidden or deleted.
const keep = new Set(albums.map((a) => a.page));
for (const file of readdirSync(join(ROOT, "pages/works"), { recursive: true })) {
  const page = `pages/works/${file.replaceAll("\\", "/")}`;
  if (page.endsWith(".html") && !keep.has(page) && read(page).includes("Made by tools/build-albums.mjs")) unlinkSync(join(ROOT, page));
}

const START = "          <!-- ALBUMS START: made by tools/build-albums.mjs, edit data/albums.json instead -->\n";
const END = "          <!-- ALBUMS END -->\n";
const home = read("index.html");
const from = home.indexOf(START), to = home.indexOf(END);
if (from < 0 || to < 0) throw new Error("Album markers are missing from index.html");
let page = home.slice(0, from) + START + albums.map((a) => card(a, "", "h3")).join("\n") + "\n" + home.slice(to);
// Title and description of the home page, for Google and for sharing.
const setHead = (pattern, text) => {
  if (!pattern.test(page)) throw new Error(`index.html has no match for ${pattern}`);
  page = page.replace(pattern, (_, before, after) => before + esc(text) + after);
};
setHead(/(<title>)[^<]*(<\/title>)/, site.title);
setHead(/(<meta property="og:title" content=")[^"]*(")/, site.title);
setHead(/(<meta name="description" content=")[^"]*(")/, site.description);
setHead(/(<meta property="og:description" content=")[^"]*(")/, site.description);
write("index.html", page);

const newest = albums.map((a) => a.updated).sort().at(-1);
const url = (loc, date) => `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${date}</lastmod>\n  </url>\n`;
write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${url(SITE, newest)}${albums.map((a) => url(SITE + a.page, a.updated)).join("")}</urlset>\n`);
console.log(`Built ${albums.length} albums with ${albums.reduce((n, a) => n + a.photos.length - a.hidden.length, 0)} photos.`);
