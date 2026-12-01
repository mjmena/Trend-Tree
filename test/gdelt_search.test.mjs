import assert from "node:assert/strict";
import test from "node:test";

globalThis.defineComponent = (definition) => definition;
const { default: handle } = await import("../ingestion/tools/search-gdelt-p_WxCppoa/handle_request/entry.js");
const { default: search } = await import("../ingestion/tools/search-gdelt-p_WxCppoa/fetch_search/entry.mjs");

const step = { $: { export() {}, async respond() {} } };
const article = {
  url: "https://example.com/holiday-shopping", title: "Holiday shopping", domain: "example.com",
  language: "English", seendate: "20261201T120000Z",
};

async function runSearch(t, topic, mode, reply) {
  const queries = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    if (new URL(url).hostname !== "api.gdeltproject.org") return new Response("", { status: 503 });
    queries.push(new URL(url).searchParams);
    return reply(queries.length);
  });
  const request = await handle.run.call({ trigger_event: { body: { topic, mode, window_days: 7 } } });
  const result = await search.run.call(request, step);
  return { queries, result };
}

test("a disjunction from an agent becomes a GDELT OR group scoped to US English coverage", async (t) => {
  const { queries, result } = await runSearch(t, '"Black Friday" OR "Cyber Monday"', "ArtRecent",
    () => Response.json({ articles: [article] }));
  assert.equal(queries[0].get("query"), '("Black Friday" OR "Cyber Monday") sourcecountry:US sourcelang:english');
  assert.equal(queries[0].get("mode"), "ArtList");
  assert.equal(queries[0].get("sort"), "DateDesc");
  assert.equal(result.signals[0].URL, article.url);
  assert.equal(JSON.parse(result.signals[0].METADATA).search_topic, '"Black Friday" OR "Cyber Monday"');
});

test("explicit AND and quoted single words preserve the meaning of a real failed agent query", async (t) => {
  const { queries } = await runSearch(t, '"men" AND "makeup" OR "concealer" OR "skin tint"', "ArtList",
    () => Response.json({ articles: [] }));
  assert.equal(queries[0].get("query"), '(men OR concealer OR "skin tint") (makeup OR concealer OR "skin tint") sourcecountry:US sourcelang:english');
});

test("native proximity, exclusions, and exact phrases keep their meaning", async (t) => {
  const { queries } = await runSearch(t, 'near5:"bond repair" ("wash AND go" OR pre-shampoo) -domain:example.org', "ArtList",
    () => Response.json({ articles: [] }));
  assert.equal(queries[0].get("query"), 'near5:"bond repair" ("wash AND go" OR "pre-shampoo") -domain:example.org sourcecountry:US sourcelang:english');
});

test("a provider query rejection is actionable and is not retried", async (t) => {
  let attempts = 0;
  await assert.rejects(runSearch(t, "unusable", "ArtList", () => {
    attempts++;
    return new Response("The specified phrase is too short.");
  }), /GDELT rejected.*too short/i);
  assert.equal(attempts, 1);
});

test("a long provider cooldown is surfaced without another request", async (t) => {
  let attempts = 0;
  await assert.rejects(runSearch(t, "retail", "ArtList", () => {
    attempts++;
    return new Response("Please limit requests", { status: 429, headers: { "Retry-After": "120" } });
  }), /120/);
  assert.equal(attempts, 1);
});

test("a transient 429 observes the provider's cooldown before a successful write payload", async (t) => {
  const delays = [];
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    delays.push(delay);
    queueMicrotask(callback);
  });
  const { queries, result } = await runSearch(t, "holiday shopping", "ArtList", attempt =>
    attempt === 1
      ? new Response("Please limit requests", { status: 429, headers: { "Retry-After": "8" } })
      : Response.json({ articles: [article] }));
  assert.deepEqual(delays, [8000]);
  assert.equal(queries.length, 2);
  assert.deepEqual(JSON.parse(result.signals_json), result.signals);
  assert.equal(result.articles[0].signal_id, result.signals[0].SIGNAL_ID);
});
