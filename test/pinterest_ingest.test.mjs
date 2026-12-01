import assert from "node:assert/strict";
import test from "node:test";

globalThis.defineComponent = definition => definition;
const { default: collector } = await import("../ingestion/pinterest-p_xMC9jR5/fetch_source/entry.mjs");
const step = { $: { export() {} } };
const connected = { pinterest: { $auth: { oauth_access_token: "fixture-token" } } };

function mockSource(t, response) {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url: String(url), options });
    return response.clone();
  });
  return requests;
}

test("the official growing-keywords feed produces verifiable, stable US search signals", async (t) => {
  const requests = mockSource(t, Response.json({ trends: [
    { keyword: "Summer Nails", pct_growth_wow: 30, pct_growth_mom: 100, pct_growth_yoy: 10 },
    { keyword: "  summer nails  ", pct_growth_wow: 30 },
    { keyword: "Shell crafts", pct_growth_wow: 10001 },
  ] }));
  const first = await collector.run.call(connected, step);
  const second = await collector.run.call(connected, step);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, "https://api.pinterest.com/v5/trends/keywords/US/top/growing?limit=50");
  assert.equal(requests[0].options.headers.Authorization, "Bearer fixture-token");
  assert.deepEqual(first.signals.map(s => s.SIGNAL_ID), second.signals.map(s => s.SIGNAL_ID));
  assert.equal(first.count, 2);
  const [nails, crafts] = first.signals;
  assert.equal(nails.SOURCE_NAME, "pinterest");
  assert.equal(nails.SIGNAL_TITLE, "Summer Nails");
  assert.equal(nails.URL, nails.SIGNAL_ID);
  const metrics = JSON.parse(nails.METADATA);
  assert.equal(metrics.rank, 1);
  assert.equal(metrics.pct_growth_wow, 30);
  assert.equal(metrics.region, "US");
  assert.equal(JSON.parse(crafts.METADATA).rank, 3);
  assert.match(crafts.SIGNAL_TEXT, /over 10,000%/);
  assert.deepEqual(JSON.parse(first.signals_json), first.signals);
});

test("an inaccessible feed fails before Snowflake can interpret it as an empty pull", async (t) => {
  mockSource(t, new Response("not authorized", { status: 403 }));
  await assert.rejects(collector.run.call(connected, step), /403/);
});

test("a missing Pinterest connection never sends an anonymous request", async (t) => {
  const requests = mockSource(t, Response.json({ trends: [] }));
  await assert.rejects(collector.run.call({}, step), /Pinterest.*connect/i);
  assert.equal(requests.length, 0);
});
