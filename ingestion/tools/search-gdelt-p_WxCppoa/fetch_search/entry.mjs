// Search GDELT (agent tool) — fetch_search
//
// Single-query call to GDELT DOC API v2. Lifts the rate-limit handling
// + excluded-domain filter from ingestion/gdelt-p_ezCwalz/fetch_source/entry.js.

import crypto from "crypto";
import { docQuery } from "./query.mjs";
import { searchArticleList } from "./article_list.mjs";

const GDELT_DOC_URL = "https://api.gdeltproject.org/api/v2/doc/doc";

const EXCLUDED_DOMAINS = [
  "wnd.com", "breitbart.com", "foxnews.com", "cnn.com", "msnbc.com",
  "dailymail.co.uk", "tmz.com", "dailypolitical.com", "tickerreport.com",
  "aol.com", "finance.yahoo.com", "marketwatch.com", "benzinga.com",
  "seekingalpha.com", "investorplace.com",
];

const RETRY_DELAY_MS = 6_000;
const FETCH_BUDGET_MS = 35_000;

function excludedDomain(domain) {
  return EXCLUDED_DOMAINS.some(d => domain === d || domain.endsWith(`.${d}`));
}

function providerError(message, retryAfterMs) {
  return Object.assign(new Error(message), { retryAfterMs });
}

function retryDelay(header) {
  if (!header) return RETRY_DELAY_MS;
  const seconds = Number(header);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(delay) ? Math.max(RETRY_DELAY_MS, delay) : RETRY_DELAY_MS;
}

async function fetchArticles(params, timeoutMs) {
  let resp;
  let text;
  try {
    resp = await fetch(`${GDELT_DOC_URL}?${params}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; TrendTreeBot/1.0; +https://mcclatchy.com)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    text = (await resp.text()).trim();
  } catch (err) {
    throw providerError(`GDELT connection failed: ${err.cause?.code || err.message}`, RETRY_DELAY_MS);
  }
  if (resp.status === 429 || resp.status === 408 || resp.status >= 500 || /^(please limit requests|too many requests)/i.test(text)) {
    const delay = retryDelay(resp.headers.get("retry-after"));
    throw providerError(`GDELT temporarily unavailable (HTTP ${resp.status}, retry after ${Math.ceil(delay / 1000)}s)`, delay);
  }
  if (!resp.ok) throw new Error(`GDELT returned HTTP ${resp.status}`);
  if (!text.startsWith("{")) {
    if (!text || text.startsWith("<")) throw providerError("GDELT returned no article data", RETRY_DELAY_MS);
    throw Object.assign(new Error(`GDELT rejected the query: ${text.slice(0, 200)}`), { status: 422 });
  }
  const data = JSON.parse(text);
  if (!Array.isArray(data.articles) && Object.keys(data).length) {
    throw new Error("GDELT returned an unrecognized article response");
  }
  return data;
}

async function searchArticles(topic, windowDays, mode) {
  const params = new URLSearchParams({
    query: `${docQuery(topic)} sourcecountry:US sourcelang:english`,
    mode: "ArtList",
    format: "json",
    maxrecords: "75",
    timespan: `${windowDays}d`,
  });
  if (mode === "ArtRecent") params.set("sort", "DateDesc");

  // Reserve time for the published Article List and the warehouse write within the agent call.
  const deadline = Date.now() + FETCH_BUDGET_MS;
  for (let attempt = 1; ; attempt++) {
    const remaining = Math.max(1, deadline - Date.now());
    try {
      return await fetchArticles(params, Math.min(25_000, remaining));
    } catch (err) {
      const delay = err.retryAfterMs;
      if (!delay) throw err;
      if (attempt >= 3 || Date.now() + delay + 5_000 > deadline) {
        try {
          const result = await searchArticleList(topic, windowDays, mode, excludedDomain);
          if (result) return result;
          err.message += ". No verified match from the recent GDELT Article List batches.";
        } catch (archiveError) {
          err.message += `. Article List unavailable: ${archiveError.cause?.code || archiveError.message}`;
        }
        throw err;
      }
      console.warn(`${err.message}. Retrying in ${delay / 1000}s`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
}

export default defineComponent({
  props: {
    topic: { type: "string" },
    window_days: { type: "string" },
    mode: { type: "string" },
  },
  async run({ $ }) {
    const windowDays = Number(this.window_days) || 7;
    const mode = this.mode || "ArtList";

    let data;
    try {
      data = await searchArticles(this.topic, windowDays, mode);
    } catch (err) {
      const retryable = Number.isFinite(err.retryAfterMs);
      await $.respond({
        immediate: true,
        status: retryable ? 503 : (err.status || 502),
        headers: retryable ? { "Retry-After": String(Math.ceil(err.retryAfterMs / 1000)) } : {},
        body: { tool: "ingest_search_gdelt", error: err.message, retryable, persisted_to_snowflake: false },
      });
      throw err;
    }

    const signals = [];
    const articles = [];
    const seenUrls = new Set();

    for (const article of data?.articles || []) {
      const url = article.url || "";
      if (!url || seenUrls.has(url)) continue;
      const articleDomain = (article.domain || "").toLowerCase();
      if (excludedDomain(articleDomain)) continue;
      const lang = (article.language || "").toLowerCase();
      if (lang && lang !== "english") continue;
      seenUrls.add(url);

      const seenDate = article.seendate || "";
      let ts = seenDate;
      if (seenDate && seenDate.length >= 15) {
        ts = `${seenDate.slice(0, 4)}-${seenDate.slice(4, 6)}-${seenDate.slice(6, 8)} ${seenDate.slice(9, 11)}:${seenDate.slice(11, 13)}:${seenDate.slice(13, 15)}`;
      }

      const title = article.title || "";
      const domain = article.domain || "";
      const urlHash = crypto.createHash("md5").update(url).digest("hex");
      const signalId = `gdelt_${urlHash.slice(0, 32)}`;

      signals.push({
        SIGNAL_ID: signalId,
        SOURCE_NAME: "gdelt",
        URL: url,
        SIGNAL_TIMESTAMP: ts,
        SIGNAL_TITLE: title,
        SIGNAL_TEXT: `Source: ${domain} | ${title}`,
        METADATA: JSON.stringify({
          url, domain,
          language: article.language || "",
          image_url: article.socialimage || "",
          search_topic: this.topic,
          ...(data.coverage && { coverage: data.coverage }),
        }),
      });

      articles.push({
        signal_id: signalId,
        title,
        domain,
        url,
        published_at: ts,
        language: article.language || "english",
        image_url: article.socialimage || null,
      });
    }

    console.log(`fetched ${articles.length} GDELT articles for topic='${this.topic.slice(0, 80)}'`);
    $.export("$summary", `${articles.length} articles for "${this.topic.slice(0, 60)}"`);

    return {
      signals,
      signals_json: JSON.stringify(signals),
      articles,
      count: articles.length,
      topic: this.topic,
      ...(data.coverage && { coverage: data.coverage }),
    };
  },
});
