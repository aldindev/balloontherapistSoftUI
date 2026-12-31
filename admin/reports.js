// The Statistics and SEO tabs.
const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("en-US");
const dayName = (d, long) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...(long ? { weekday: "short" } : {}) });

export function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}
function table(headings, rows, empty) {
  if (!rows.length) return el("p", { className: "help", textContent: empty });
  const cell = (c, i) => el(i ? "td" : "th", i ? { className: "num" } : { scope: "row" }, c instanceof Node ? c : String(c));
  return el("div", { className: "scroll" }, el("table", {},
    el("thead", {}, el("tr", {}, ...headings.map((h, i) => el("th", { scope: "col", textContent: h, className: i ? "num" : "" })))),
    el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map(cell))))));
}
const card = (title, ...content) => el("section", { className: "card" }, el("h2", { textContent: title }), ...content);

// "/pages/works/page1/x", "x.html" and "x/" are the same page.
const clean = (path) => path.replace(/^https?:\/\/[^/]+/, "").replace(/[?#].*$/, "").replace(/(\/index)?(\.html)?\/?$/, "");
function pageNames(albums) {
  const names = new Map(albums.map((a) => [clean("/" + a.page), a.title]));
  return (path) => { const p = clean(path); return p === "" || p === "/pages" ? "Home page" : names.get(p) ?? p; };
}

function chart(byDay) {
  const max = Math.max(...byDay.map(([, n]) => n));
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].find((s) => max / s <= 4) ?? Math.ceil(max / 4);
  const top = Math.max(step, Math.ceil(max / step) * step);
  const plot = el("div", { className: "plot" });
  for (let v = 0; v <= top; v += step) {
    const line = el("span", { className: "grid-line", textContent: number.format(v) });
    line.style.bottom = `${(v / top) * 100}%`;
    plot.append(line);
  }
  const tip = el("div", { className: "tip", hidden: true });
  const columns = el("div", { className: "columns" });
  for (const [day, n] of byDay) {
    const bar = el("span");
    bar.style.height = `${(n / top) * 100}%`;
    const column = el("div", { className: "column" }, bar);
    column.onpointerenter = () => {
      tip.replaceChildren(el("b", { textContent: `${number.format(n)} ${n === 1 ? "visitor" : "visitors"}` }), dayName(day, true));
      tip.hidden = false;
      const x = column.offsetLeft + column.offsetWidth / 2;
      tip.style.left = `${Math.min(Math.max(x, 60), columns.offsetWidth - 60)}px`;
    };
    columns.append(column);
  }
  columns.onpointerleave = () => { tip.hidden = true; };
  columns.append(tip);
  plot.append(columns);
  plot.setAttribute("role", "img");
  plot.setAttribute("aria-label", "Visitors per day. The same numbers are in the table below.");
  const labels = el("div", { className: "days" }, ...[0, Math.floor((byDay.length - 1) / 2), byDay.length - 1].map((i) => el("span", { textContent: dayName(byDay[i][0]) })));
  return el("div", {}, plot, labels, el("details", {}, el("summary", { textContent: "Show as a table" }), table(["Day", "Visitors"], [...byDay].reverse().map(([d, n]) => [dayName(d, true), number.format(n)]), "")));
}

function tile(label, now, before) {
  const change = before ? Math.round(((now - before) / before) * 100) : null;
  const text = change === null ? "No earlier data to compare" : change === 0 ? "Same as the period before" : `${change > 0 ? "▲" : "▼"} ${Math.abs(change)}% from the period before`;
  return el("div", { className: "card tile" }, el("span", { textContent: label }), el("strong", { textContent: number.format(now) }), el("small", { textContent: text }));
}

// Loads a report and shows the server's own message when Google isn't connected yet.
async function load(box, api, path, draw, { connectGoogle, disconnectGoogle }) {
  const mine = (box.request = Symbol());
  box.replaceChildren(el("p", { className: "help", textContent: "Loading…" }));
  try {
    const data = await api("GET", path);
    if (box.request === mine) box.replaceChildren(...draw(data), el("p", { className: "help" }, "Connected to Google. ", el("button", { type: "button", className: "link", textContent: "Disconnect", onclick: disconnectGoogle })));
  } catch (e) {
    if (box.request !== mine) return;
    const again = el("button", { type: "button", textContent: "Try again", onclick: () => load(box, api, path, draw, { connectGoogle, disconnectGoogle }) });
    const connect = el("button", { type: "button", className: "primary", textContent: "Connect Google", onclick: connectGoogle });
    box.replaceChildren(el("div", { className: "card" }, el("p", { textContent: e.message }), e.code === "connect" ? connect : again));
  }
}

export function showStats({ api, albums, ...google }) {
  const name = pageNames(albums);
  load($("stats"), api, `stats?days=${$("stats-days").value}`, (d) => {
    const views = new Map();
    for (const [path, n] of d.pages) views.set(name(path), (views.get(name(path)) ?? 0) + n);
    const pages = [...views].sort((a, b) => b[1] - a[1]).slice(0, 15);
    const rows = (list) => list.map(([k, n]) => [k === "(direct)" ? "Typed in or unknown" : k === "(not set)" || !k ? "Unknown" : k, number.format(n)]);
    return [
      el("div", { className: "tiles" }, tile("Visitors", d.now.visitors, d.before.visitors), tile("Visits", d.now.visits, d.before.visits), tile("Pages viewed", d.now.views, d.before.views)),
      card("Visitors per day", d.now.visitors ? chart(d.byDay) : el("p", { className: "help", textContent: "No visitors were counted in this period." })),
      card("Most viewed pages", table(["Page", "Views"], rows(pages), "Nothing yet.")),
      el("div", { className: "two" },
        card("Where visitors came from", table(["Source", "Visits"], rows(d.sources), "Nothing yet.")),
        card("Countries", table(["Country", "Visitors"], rows(d.countries), "Nothing yet."))),
      el("p", { className: "help", textContent: "From Google Analytics, up to yesterday. Some browsers block it, so the real numbers are a little higher. Album pages are counted since December 30, 2026." }),
    ];
  }, google);
}

export function showSearch({ api, albums, ...google }) {
  const name = pageNames(albums);
  load($("search"), api, `search?days=${$("search-days").value}`, (d) => {
    const rows = (list, label) => list.map((r) => [label(r.name), number.format(r.clicks), number.format(r.shown), r.position]);
    if (!d.total) return [el("div", { className: "card" }, el("p", { textContent: "Google has no search data for this period yet. A newly added site usually needs a few days." }))];
    return [
      el("div", { className: "tiles" },
        ...[["Clicks from Google", number.format(d.total.clicks)], ["Times shown in Google", number.format(d.total.shown)], ["Average position", d.total.position]].map(([l, v]) => el("div", { className: "card tile" }, el("span", { textContent: l }), el("strong", { textContent: v })))),
      card("What people searched for", table(["Search", "Clicks", "Shown", "Position"], rows(d.queries, (q) => q), "Google hides rare searches, so this can be empty at first.")),
      card("Pages found in Google", table(["Page", "Clicks", "Shown", "Position"], rows(d.pages, name), "Nothing yet.")),
      el("p", { className: "help", textContent: "From Google Search Console, usually two or three days behind. Position 1 is the top result." }),
    ];
  }, google);
}

// ---------- Checks on titles and descriptions ----------
export const TITLE = 60, DESCRIPTION = 155, ENDING = " | Balloon Therapist";
export function problems({ albums, site }) {
  const pages = [
    { name: "Home page", title: site.title, text: site.description },
    ...albums.filter((a) => a.published).map((a) => ({ name: a.title, album: a, title: a.seoTitle + ENDING, text: a.intro })),
  ];
  const list = [];
  const twin = (key) => {
    const seen = new Map();
    for (const p of pages) { const k = p[key].trim().toLowerCase(); seen.set(k, [...(seen.get(k) ?? []), p]); }
    return (p) => seen.get(p[key].trim().toLowerCase()).find((o) => o !== p);
  };
  const sameTitle = twin("title"), sameText = twin("text");
  for (const p of pages) {
    const add = (what) => list.push({ page: p, what });
    if (p.title.length > TITLE) add(`Google title is ${p.title.length} characters${p.album ? " with the site name" : ""}. Over ${TITLE} may be cut off.`);
    if (p.text.length > DESCRIPTION) add(`Description is ${p.text.length} characters. Over ${DESCRIPTION} may be cut off.`);
    if (p.text.length < 70) add(`Description is only ${p.text.length} characters. Aim for 70 to ${DESCRIPTION}.`);
    if (sameTitle(p)) add(`Same Google title as "${sameTitle(p).name}".`);
    if (sameText(p)) add(`Same description as "${sameText(p).name}".`);
  }
  return list;
}
export function showProblems(state, open) {
  const list = problems(state);
  $("seo-problems").replaceChildren(list.length
    ? el("ul", { className: "issues" }, ...list.map(({ page, what }) => el("li", {},
        el("span", {}, el("b", { textContent: page.name }), what),
        el("button", { type: "button", textContent: "Edit", onclick: () => open(page.album) }))))
    : el("p", { textContent: "✓ All titles and descriptions look good." }));
}

// ---------- Check of the public pages ----------
export async function checkPages(albums) {
  const box = $("live-check"), button = $("run-check"), name = pageNames(albums);
  button.disabled = true;
  try {
    const get = async (url) => { const r = await fetch(url, { cache: "no-store" }); return { status: r.status, text: await r.text() }; };
    const map = await get("/sitemap.xml");
    const urls = [...map.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    if (map.status !== 200 || !urls.length) throw new Error("The sitemap could not be read.");
    const bad = [];
    for (const [i, url] of urls.entries()) {
      box.replaceChildren(el("p", { className: "help", textContent: `Checking page ${i + 1} of ${urls.length}…` }));
      const { status, text } = await get(new URL(url).pathname);
      const add = (what) => bad.push([name(url), what]);
      if (status !== 200) { add(`Does not open (error ${status}).`); continue; }
      const d = new DOMParser().parseFromString(text, "text/html");
      if (!d.title.trim()) add("Has no title.");
      if (!d.querySelector('meta[name="description"]')?.content.trim()) add("Has no description.");
      if (d.querySelectorAll("h1").length !== 1) add("Should have exactly one main heading.");
      if (d.querySelector('link[rel="canonical"]')?.getAttribute("href") !== url) add("Its main address doesn't match the sitemap.");
      if (/noindex/i.test(d.querySelector('meta[name="robots"]')?.content ?? "")) add("Tells Google not to list it.");
      const noText = [...d.images].filter((m) => !m.hasAttribute("alt")).length;
      if (noText) add(`${noText} pictures have no description.`);
    }
    box.replaceChildren(
      el("p", { textContent: bad.length ? `${urls.length} pages checked. ${bad.length} to look at:` : `✓ ${urls.length} pages checked. All open and are ready for Google.` }),
      ...(bad.length ? [el("ul", { className: "issues" }, ...bad.map(([p, w]) => el("li", {}, el("span", {}, el("b", { textContent: p }), w))))] : []));
  } catch (e) {
    box.replaceChildren(el("p", { textContent: e instanceof TypeError ? "No connection. Try again." : e.message }));
  } finally { button.disabled = false; }
}
