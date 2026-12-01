import { gunzipSync } from "node:zlib";
import { queryClauses } from "./query.mjs";

const dataBucket = "https://storage.googleapis.com/data.gdeltproject.org";
const archive = `${dataBucket}/gdeltv3/gal/`;
const outletCountries = `${dataBucket}/blog/2018-news-outlets-by-country-may2018-update/MASTER-GDELTDOMAINSBYCOUNTRY-MAY2018.TXT`;
let countries;

async function loadCountries(signal) {
  if (countries) return countries;
  const response = await fetch(outletCountries, { signal });
  if (!response.ok) throw new Error(`GDELT outlet lookup returned HTTP ${response.status}`);
  const lookup = new Map();
  for (const line of (await response.text()).trim().split("\n")) {
    const [domain, code] = line.split("\t", 2);
    if (domain && code) lookup.set(domain.toLowerCase(), code.trim());
  }
  if (!lookup.size) throw new Error("GDELT outlet lookup was empty");
  countries = lookup;
  return countries;
}

function countryFor(host, lookup) {
  for (let domain = host; domain.includes("."); domain = domain.slice(domain.indexOf(".") + 1)) {
    if (lookup.has(domain)) return lookup.get(domain);
  }
}

function literalMatcher(topic) {
  const clauses = queryClauses(topic);
  if (!clauses.some(clause => clause.every(token => !token.startsWith("-")))) return null;
  const groups = [];
  for (const clause of clauses) {
    const terms = [];
    for (const token of clause) {
      const negative = token.startsWith("-");
      const literal = (negative ? token.slice(1) : token).replace(/^"(.*)"$/u, "$1");
      if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M}'’ \-]*$/u.test(literal)) return null;
      const phrase = literal.trim().replace(/\s+/gu, "\\s+");
      const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${phrase}(?![\\p{L}\\p{N}])`, "iu");
      terms.push(text => pattern.test(text) !== negative);
    }
    groups.push(terms);
  }
  return text => groups.every(terms => terms.some(matches => matches(text)));
}

async function readBatch(minute, signal) {
  const stamp = new Date(minute).toISOString().replace(/[-:]/g, "").replace("T", "").slice(0, 12);
  const response = await fetch(`${archive}${stamp}00.gal.json.gz`, { signal });
  if (!response.ok) throw new Error(`GDELT Article List returned HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const data = bytes[0] === 0x1f && bytes[1] === 0x8b
    ? gunzipSync(bytes, { maxOutputLength: 32 * 1024 * 1024 })
    : bytes;
  return data.toString("utf8").trimEnd().split("\n").filter(Boolean).map(line => JSON.parse(line));
}

export async function searchArticleList(topic, days, mode, excludedDomain) {
  const matches = literalMatcher(topic);
  if (!matches) return null;
  const signal = AbortSignal.timeout(12_000);
  const feed = await fetch(`${archive}feed.rss`, { signal });
  if (!feed.ok) throw new Error(`GDELT Article List feed returned HTTP ${feed.status}`);
  const now = Date.now();
  const feedMinutes = new Set();
  for (const match of (await feed.text()).matchAll(/<pubDate>([^<]+)<\/pubDate>/g)) {
    const minute = Date.parse(match[1]);
    if (minute <= now && minute >= now - 3_600_000) feedMinutes.add(minute);
  }
  const current = [...feedMinutes].sort((a, b) => b - a).slice(0, 3);
  if (!current.length) return null;
  // The feed can announce a quarter-hour release before its gzip objects are available.
  const minutes = [...new Set([...current, ...current.map(time => time - 15 * 60_000)])];
  const reads = await Promise.allSettled(minutes.map(minute => readBatch(minute, signal)));
  const batches = reads.flatMap((read, index) =>
    read.status === "fulfilled" ? [{ minute: minutes[index], rows: read.value }] : []);
  if (!batches.length) throw new Error(`No published GDELT article batch available: ${reads[0].reason?.message}`);
  const candidates = new Map();
  for (const { rows } of batches) {
    for (const row of rows) {
      const timestamp = Date.parse(row.date);
      if (row.lang !== "en" || !row.title || !Number.isFinite(timestamp) ||
          timestamp < now - days * 86_400_000 || timestamp > now || candidates.has(row.url)) continue;
      if (!matches(`${row.title} ${row.desc || ""}`)) continue;
      if (!URL.canParse(row.url)) continue;
      const { hostname, protocol } = new URL(row.url);
      if (!["https:", "http:"].includes(protocol) || excludedDomain(hostname)) continue;
      candidates.set(row.url, { row, hostname, timestamp, titleMatch: matches(row.title) });
    }
  }
  if (!candidates.size) return null;
  const lookup = await loadCountries(signal);
  const results = [...candidates.values()].filter(item => countryFor(item.hostname, lookup) === "US");
  if (!results.length) return null;
  results.sort((a, b) => (mode === "ArtRecent" ? 0 : Number(b.titleMatch) - Number(a.titleMatch)) || b.timestamp - a.timestamp);
  return {
    articles: results.slice(0, 75).map(({ row, hostname, timestamp }) => ({
      url: row.url, title: row.title, domain: hostname, language: "English", socialimage: row.image,
      seendate: new Date(timestamp).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z"),
    })),
    coverage: {
      dataset: "gdelt_article_list", complete_window: false, searched_fields: ["title", "description"],
      batch_minutes_utc: batches.map(batch => new Date(batch.minute).toISOString()),
      source_country_lookup: outletCountries,
    },
  };
}
