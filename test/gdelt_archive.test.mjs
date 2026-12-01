import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";

globalThis.defineComponent = definition => definition;
const { default: search } = await import("../ingestion/tools/search-gdelt-p_WxCppoa/fetch_search/entry.mjs");
const minute = new Date();
minute.setUTCSeconds(0, 0);
const time = minute.toISOString();
const example = { url: "https://news.example.com/story", title: "Families swap pantry staples", domain: "news.example.com", lang: "en", date: time };
const topic = '"pantry staples" OR "skincare branding"';

async function outage(t, articles, keyword = topic, missingStamp) {
  const replies = [];
  const requests = [];
  t.mock.method(globalThis, "fetch", async url => {
    const path = new URL(url);
    requests.push(path);
    if (path.hostname === "api.gdeltproject.org") return new Response("Please limit requests", { status: 429, headers: { "Retry-After": "120" } });
    if (path.pathname.endsWith("feed.rss")) return new Response(`<rss><channel><item><pubDate>${minute.toUTCString()}</pubDate></item></channel></rss>`);
    if (path.pathname.endsWith(".TXT")) return new Response("example.com\tUS\tUnited States\nexample.ca\tCA\tCanada\n");
    if (missingStamp && path.pathname.includes(missingStamp)) return new Response("", { status: 404 });
    if (path.pathname.endsWith(".gal.json.gz")) return new Response(gzipSync(articles.map(a => JSON.stringify(a)).join("\n")));
    throw new Error("Unexpected data source");
  });
  const result = search.run.call({ topic: keyword, window_days: 1, mode: "ArtList" }, {
    $: { export() {}, async respond(reply) { replies.push(reply); } },
  });
  return { result, requests, replies };
}

test("an unavailable full search can return current matching GDELT bulk articles with explicit coverage", async (t) => {
  const cases = [example, example, { ...example, url: "https://unknown.test/a" },
    { ...example, url: "https://news.example.ca/a" }, { ...example, lang: "fr", url: "https://example.com/fr" },
    { ...example, url: "https://example.com/unrelated", title: "An unrelated story" },
    { ...example, url: "https://example.com/old", date: "2019-01-01T00:00:00Z" }];
  const { result, requests } = await outage(t, cases);
  const data = await result;
  assert.equal(requests.filter(u => u.hostname === "api.gdeltproject.org").length, 1);
  assert.equal(data.count, 1);
  assert.equal(data.signals[0].URL, example.url);
  assert.equal(data.coverage.dataset, "gdelt_article_list");
  assert.equal(data.coverage.complete_window, false);
  assert.equal(JSON.parse(data.signals[0].METADATA).coverage.dataset, "gdelt_article_list");
  const { default: respond } = await import("../ingestion/tools/search-gdelt-p_WxCppoa/respond/entry.js");
  const body = await respond.run.call({ fetch_result: data, upsert_result: [{ MERGE_EXTERNAL_SIGNALS: { signals: 1 } }] }, { $: { async respond() {} } });
  assert.deepEqual(body.coverage, data.coverage);
  assert.equal(body.persisted_to_snowflake, true);
});

test("an empty bulk batch retains the full-search failure and produces no write payload", async (t) => {
  const { result, replies } = await outage(t, [{ ...example, title: "An unrelated story" }]);
  await assert.rejects(result, /temporarily unavailable/);
  assert.equal(replies[0].status, 503);
  assert.equal(replies[0].body.persisted_to_snowflake, false);
});

test("advanced DOC filters cannot be silently relaxed in limited coverage", async (t) => {
  const { result, requests } = await outage(t, [example], 'near5:"pantry staples"');
  await assert.rejects(result, /temporarily unavailable/);
  assert.equal(requests.length, 1);
});

test("an exclusion alone cannot fill a failed search with unrelated archive articles", async (t) => {
  const { result, requests } = await outage(t, [example], "-fashion");
  await assert.rejects(result, /temporarily unavailable/);
  assert.equal(requests.length, 1);
});

test("a just-announced file still publishing does not hide an available previous release", async (t) => {
  const stamp = time.replace(/[-:]/g, "").replace("T", "").slice(0, 12);
  const { result } = await outage(t, [example], topic, stamp);
  const data = await result;
  assert.equal(data.count, 1);
  assert.deepEqual(data.coverage.batch_minutes_utc, [new Date(minute.getTime() - 15 * 60_000).toISOString()]);
});
