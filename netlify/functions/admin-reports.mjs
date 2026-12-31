import { json, Problem, requireAdmin } from "../lib.mjs";
import { google } from "../google.mjs";

const HOSTS = ["balloontherapist.com", "www.balloontherapist.com"];
const SEARCH_SITE = "sc-domain:balloontherapist.com";

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const todayIn = (timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

async function stats(days) {
  const property = (process.env.GA_PROPERTY_ID ?? "").trim();
  if (!/^\d+$/.test(property)) throw new Problem(503, "GA_PROPERTY_ID is not set in Netlify yet. It is a number, not the G- code.");
  const dateRanges = [{ startDate: `${days}daysAgo`, endDate: "yesterday" }];
  // Leave out local tests and Netlify preview addresses.
  const dimensionFilter = { filter: { fieldName: "hostName", inListFilter: { values: HOSTS } } };
  const metric = (...names) => names.map((name) => ({ name }));
  const top = (dimension, name, limit) => ({ dateRanges, dimensionFilter, dimensions: [{ name: dimension }], metrics: metric(name), orderBys: [{ metric: { metricName: name }, desc: true }], limit });
  const { reports } = await google(
    `https://analyticsdata.googleapis.com/v1beta/properties/${property}:batchRunReports`,
    {
      requests: [
        { dateRanges: [{ ...dateRanges[0], name: "now" }, { startDate: `${days * 2}daysAgo`, endDate: `${days + 1}daysAgo`, name: "before" }], dimensionFilter, metrics: metric("activeUsers", "sessions", "screenPageViews") },
        { dateRanges, dimensionFilter, dimensions: [{ name: "date" }], metrics: metric("activeUsers"), limit: 400 },
        top("pagePath", "screenPageViews", 200),
        top("country", "activeUsers", 10),
        top("sessionSource", "sessions", 10),
      ],
    },
    "The connected Google account can't open this website in Google Analytics. Connect the account that can.",
  );
  const [totals, daily, pages, countries, sources] = reports;
  const pairs = (r) => (r.rows ?? []).map((x) => [x.dimensionValues[0].value, Number(x.metricValues[0].value)]);
  const range = (name) => {
    const row = (totals.rows ?? []).find((x) => x.dimensionValues.at(-1).value === name);
    const [visitors = 0, visits = 0, views = 0] = (row?.metricValues ?? []).map((m) => Number(m.value));
    return { visitors, visits, views };
  };
  // Google leaves out days without visitors, so put them back as zero.
  const found = new Map(pairs(daily));
  const yesterday = addDays(todayIn(totals.metadata?.timeZone ?? "UTC"), -1);
  const byDay = Array.from({ length: days }, (_, i) => {
    const day = addDays(yesterday, i - days + 1);
    return [day, found.get(day.replaceAll("-", "")) ?? 0];
  });
  return { days, now: range("now"), before: range("before"), byDay, pages: pairs(pages), countries: pairs(countries), sources: pairs(sources) };
}

async function search(days) {
  const endDate = new Date().toISOString().slice(0, 10);
  const ask = (dimensions, rowLimit) =>
    google(
      `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(SEARCH_SITE)}/searchAnalytics/query`,
      { startDate: addDays(endDate, -days - 2), endDate, dimensions, rowLimit },
      "The connected Google account can't open this website in Search Console. Connect the account that can.",
    );
  const [total, queries, pages] = await Promise.all([ask([], 1), ask(["query"], 25), ask(["page"], 25)]);
  const row = (r) => ({ name: r.keys?.[0] ?? "", clicks: r.clicks, shown: r.impressions, position: Math.round(r.position * 10) / 10 });
  return { days, total: total.rows?.[0] ? row(total.rows[0]) : null, queries: (queries.rows ?? []).map(row), pages: (pages.rows ?? []).map(row) };
}

export default async (req) => {
  try {
    await requireAdmin(req);
    const url = new URL(req.url);
    const days = Number(url.searchParams.get("days") ?? 28);
    if (![7, 28, 90].includes(days)) throw new Problem(400, "That period is not available.");
    return json(await (url.pathname.includes("/stats") ? stats(days) : search(days)));
  } catch (error) {
    if (error instanceof Problem) return json({ error: error.message, code: error.code }, error.status);
    console.error(error);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
};

export const config = { path: ["/api/admin/stats", "/api/admin/search"], method: "GET" };
