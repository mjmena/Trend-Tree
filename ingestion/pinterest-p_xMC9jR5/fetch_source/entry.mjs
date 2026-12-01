const feedUrl = "https://api.pinterest.com/v5/trends/keywords/US/top/growing?limit=50";

function weeklyChange(rate) {
  if (!Number.isFinite(rate)) return "";
  if (rate === 10001) return " Search volume grew by over 10,000% week over week.";
  if (rate === -10001) return " Pinterest reported a decrease beyond its displayed range.";
  return ` The week-over-week change in searches was ${rate}%.`;
}

export default defineComponent({
  props: {
    pinterest: { type: "app", app: "pinterest" },
  },
  async run({ $ }) {
    const token = this.pinterest?.$auth?.oauth_access_token;
    if (!token) throw new Error("Pinterest Trends needs a connected business account");
    const response = await fetch(feedUrl, {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`Pinterest Trends returned HTTP ${response.status}`);
    const { trends } = await response.json();
    if (!Array.isArray(trends)) throw new Error("Pinterest Trends response has no keyword list");

    const observedAt = new Date().toISOString();
    const seen = new Set();
    const signals = [];
    for (const [index, trend] of trends.entries()) {
      if (typeof trend?.keyword !== "string") continue;
      const keyword = trend.keyword.trim().replace(/\s+/g, " ");
      const term = keyword.normalize("NFC").toLowerCase();
      if (!term || seen.has(term)) continue;
      seen.add(term);
      const detail = new URL("https://trends.pinterest.com/detail/");
      detail.search = new URLSearchParams({ country: "US", terms: term }).toString();
      const rank = index + 1;
      signals.push({
        SIGNAL_ID: detail.href,
        URL: detail.href,
        SOURCE_NAME: "pinterest",
        SIGNAL_TITLE: keyword,
        SIGNAL_TIMESTAMP: observedAt,
        SIGNAL_TEXT: `Pinterest ranked “${keyword}” #${rank} among growing US search queries.${weeklyChange(trend.pct_growth_wow)}`,
        METADATA: JSON.stringify({
          url: detail.href, source_url: feedUrl, keyword, region: "US", trend_type: "growing",
          observed_at: observedAt, rank,
          pct_growth_wow: trend.pct_growth_wow ?? null,
          pct_growth_mom: trend.pct_growth_mom ?? null,
          pct_growth_yoy: trend.pct_growth_yoy ?? null,
        }),
      });
    }
    if (trends.length && !signals.length) throw new Error("Pinterest Trends returned no usable keywords");
    $.export("$summary", `${signals.length} US Pinterest search trends`);
    return { signals, signals_json: JSON.stringify(signals), count: signals.length, errors: [] };
  },
});
