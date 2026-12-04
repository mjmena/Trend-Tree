<!-- Title: Data Contract -->
<!-- Parent: ATLAS Dashboard -->

**Audience:** Engineers consuming the Trend Tree Snowflake tables — the Insights Agent backend and the Trend Hunter B2C feed. (For the plain-English, strategist-facing card reference, see [ATLAS Dashboard — Field Reference](https://mcclatchy.atlassian.net/wiki/x/CgARdw).)

**Purpose:** The full column schema, type, meaning, and an example value for the three dynamic tables the downstream platforms read, plus the nomination provenance view and product-sourcing tables behind the dashboard's commerce columns.

**Source of truth:** the DDL in the Trend-Tree repo — `sql/dt_trend_dashboard.sql`, `sql/dt_trend_daily.sql`, `sql/dt_trend_connections.sql` (+ `sql/fct_trend_connections_ledger.sql`), `sql/task_recompute_content_matches.sql` (+ `sql/fct_trend_content_matches_ledger.sql`), `sql/fct_trend_sourcing_ledger.sql` (+ `sql/fct_trend_sourcing_candidates.sql`), `sql/dim_catalog_product.sql`, `sql/v_editorial_nomination_signals.sql`. This page is the canonical engineer-facing schema reference. **Database:** `MCC_PRESENTATION.TREND_AGENT` · **Account:** `WVB49304-MCCLATCHY_EVAL`. **Last updated:** 2026-11-17.

**Example values are real, pulled 2026-06-08** — mostly from the live trend **Hyper-Tactile Interiors** (`c51f1620-a832-4f13-a443-a7df03bf6a99`). A few fields that are null for that trend (geographic hotspots, macrotrend tags, the social-evidence object) use a populated row from another live trend to show the shape. Column names and types are authoritative.

**Three tables, three questions.** `DT_TREND_DASHBOARD` answers _"what is this trend right now"_ — one row per trend, latest state. `DT_TREND_DAILY` answers _"how did it get here, day by day"_ — one row per `(TREND_ID, DAY)`. `DT_TREND_CONNECTIONS` answers _"which trends relate to each other"_ — one row per undirected trend pair, latest recompute. All three join on `TREND_ID` (`DT_TREND_CONNECTIONS` via `TREND_ID_A` / `TREND_ID_B`).

<ac:structured-macro ac:name="toc"><ac:parameter ac:name="maxLevel">2</ac:parameter><ac:parameter ac:name="exclude">See also</ac:parameter></ac:structured-macro>

---

## DT_TREND_DASHBOARD

One row per trend, joining trend identity, the latest enrichment payload, lifecycle state, and prediction scoring. Dynamic table, `TARGET_LAG = '15 minutes'`, `REFRESH_MODE = AUTO` on `TREND_AGENT_WH`.

**Never** `SELECT *`**.** Select columns explicitly so the \~4 KB/row `TREND_VECTOR_ARCTIC_EMBED_L_V2_0` doesn't ride into payloads that don't need it.

### Identity

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `TREND_ID` | VARCHAR | UUID. Stable across all enrichment and lifecycle runs. Universal join key. | `c51f1620-a832-4f13-a443-a7df03bf6a99` |
| `TREND_NAME` | VARCHAR | Singular canonical display name (ADR-0001, singular-name cutover 2026-05-27). COALESCE starts with singular `TREND_NAME`, then falls back to legacy B2C/B2B and topic. | `Hyper-Tactile Interiors` |
| `TREND_NAME_B2B` | VARCHAR | Retired legacy fallback (dual B2C/B2B scheme retired). Frozen at first enrichment. | `Sensory-First Home Furnishing` |

### Categorization

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `CATEGORY` | VARCHAR | One of 14: `wellness` `food_beverage` `beauty` `fitness` `fashion` `home_living` `sustainability` `consumer_tech` `personal_care` `social_lifestyle` `entertainment` `travel` `parenting` `other`. Frozen at first enrichment. | `home_living` |
| `SUBCATEGORY` | VARCHAR | Snake_case finer classification within the category. | `tactile_maximalism` |
| `CATEGORY_CONFIDENCE` | FLOAT | Enrichment agent's confidence. **0–1 scale** (⚠ not 0–100). | `0.95` |
| `LOW_CONFIDENCE_FLAG` | BOOLEAN | TRUE when `CATEGORY_CONFIDENCE < 0.6`. | `false` |

### Summaries

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `SUMMARY_SHORT` | VARCHAR | 1–2 sentences, action-oriented. Card-preview length. | `Consumers are swapping sleek minimalism for soft-edged interiors, prioritizing tactile materials like bouclé, fluted millwork, and curved furniture to create warm, inviting homes.` |
| `SUMMARY_LONG` | VARCHAR | One paragraph (≤500 chars). Card-detail length. | `Driven by a desire for comfort and authentic self-expression, homeowners are actively rejecting stark, clinical minimalism. Instead, they are investing in tactile and textured interior design, incorporating elements like rounded sofas, fluted wood paneling, and dimensional fabrics such as bouclé and rattan…` |

### Heat & lifecycle

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `HEAT_INDEX` | FLOAT | Smoothed heat, 0–100 (1dp). **The single latest evaluation** — the headline number. Computed only from linked evidence: publisher breadth over the last 21 days (full points at 10 evenly spread publishers), recency, and whether linked-signal flow is accelerating against the trend's own 8–35-day baseline (CRMA-1685). See the HEAT_INDEX field doc. | `68.3` |
| `LIFECYCLE_STATUS` | VARCHAR | Current trajectory. Set by the lifecycle job (Cloud Run `trend-tree-lifecycle`), which runs hourly and re-checks each trend when it is due. Enum below. | `STABLE` |
| `VELOCITY_DIRECTION` | VARCHAR | Back-compat alias for `LIFECYCLE_STATUS` — same value, older name. | `STABLE` |

**Lifecycle stage enum** (expected progression is roughly linear):

| Stage | Meaning |
| --- | --- |
| `NEW` | Just promoted; first 24–48h |
| `GROWING` | Heat increasing; signal volume trending up |
| `STABLE` | Consistent heat; not accelerating or decelerating |
| `DECLINING` | Heat falling; signal volume tapering |
| `DORMANT` | Heat low and flat; signal volume thin |
| `RESURGENT` | Previously dormant; heat spiking again |
| `RETIRED` | Two consecutive retire proposals; signal volume flatlined |

### Cluster size

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `TOTAL_CLUSTER_SIZE` | NUMBER | Distinct signals linked to the trend. | `40` |
| `DISTINCT_SOURCE_COUNT` | NUMBER | Distinct **publisher domains** contributing (four GDELT articles from four publishers = 4). Higher = more credible. | `27` |
| `DISTINCT_PUBLISHER_COUNT` | NUMBER | Alias for `DISTINCT_SOURCE_COUNT` — same value, clearer name. | `27` |
| `ORIGINALLY_SURFACED_AT` | TIMESTAMP | When the trend first appeared in the distillation pipeline. | `2026-04-27T00:39:45Z` |

### Prediction (emergence)

Written daily by the prediction agent. **Additive and isolated** — never read by HEAT_INDEX, LIFECYCLE_STATUS, or any scoring path. See [Prediction (Score / Flag / Eligible)](https://mcclatchy.atlassian.net/wiki/x/GQAjdw).

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `PREDICTION_SCORE` | NUMBER(5,1) | 0–100 emergence signal. Equal-weighted blend of velocity acceleration, low base volume, source-diversity expansion, cluster formation (all WoW). `NULL` for trends < 14 days old. | `76.7` |
| `PREDICTION_FLAG` | VARCHAR | `Emerging` (40–65), `Watchlist` (65–80), `High Potential` (80+). `NULL` below 40 / NULL score. | `Watchlist` |
| `PREDICTION_ELIGIBLE` | BOOLEAN | TRUE = qualifies for the Predictions Queue (heat not peaked + positive acceleration + new publisher/signal in 7d + age ≥ 14d + top-30% percentile). | `true` |

### Source metrics

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `KEY_DATA_POINTS` | ARRAY | **Always an empty array since 2026-09-27.** The gtrends-poller that fed it was removed (CRMA-1313). The column stays so consumers do not break. It used to carry the latest Google Trends interest scalars as `{ source, metric_name, metric_value }` objects. | `[]` |

### Cultural narrative

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `SOCIAL_NARRATIVE` | ARRAY | 3–5 bullets on why this is happening now. Shape: `{ point, evidence_url }`. | `[{"point":"Consumers are openly rejecting 'clinical minimalism' and 'cool greys' in favor of warmth.","evidence_url":"https://bsky.app/profile/livingfinds.com/post/…"}]` |
| `CULTURAL_DRIVERS` | ARRAY | Underlying forces: `{ driver, influence_level }`. Level is `high\|medium\|low`. | `[{"driver":"Desire for emotional grounding and warmth in living spaces after years of sterile minimal designs.","influence_level":"high"}]` |
| `SEASONAL_RELEVANCE` | OBJECT | `{ is_seasonal, peak_months? }`. | `{"is_seasonal":false}` |
| `GEOGRAPHIC_HOTSPOTS` | ARRAY | `{ region, intensity }`. Intensity is `high\|medium\|low`. Empty array when not geographically concentrated (as it is for this trend). | `[{"region":"United States","intensity":"high"},{"region":"United Kingdom","intensity":"medium"}]` _(other trend)_ |

### Evidence pools

The enrichment agent produces a typed pool of links. The dashboard pre-buckets it for direct rendering:

| Column | Type | Contents / best for |
| --- | --- | --- |
| `EVIDENCE` | ARRAY | Full pool, unsplit. When you need all evidence in one pass. |
| `GENERAL_EVIDENCE` | ARRAY | `type IN ('news','commerce')` — hard proof: articles, product pages. |
| `SOCIAL_EVIDENCE` | ARRAY | `type = 'social'` — voice-of-customer: posts with quotes + engagement. |
| `OTHER_EVIDENCE` | ARRAY | `type IN ('reference','search_volume','video','other')` — background. |

**Evidence object shape** (a real `social` entry — `quote` and `engagement` are present only on social):

```json
{
  "url":         "https://bsky.app/profile/livingfinds.com/post/bsky_3b2883ceea068666",
  "type":        "social",
  "source":      "@livingfinds.com",
  "claim":       "Social consensus that limewash is a trending, eco-friendly way to add earthy character to walls.",
  "captured_at": "2026-05-23T14:15:26Z",
  "quote":       "Limewash paint is trending because it's impossibly forgiving — the more uneven, the better. Made from crushed limestone, eco-friendly… Designers say earthy, rooted colors are the 2026 direction.",
  "engagement":  { "likes": 0, "reposts": 0 }
}
```

**Type enum:** `news` · `social` · `commerce` · `reference` · `search_volume` · `video` · `other`.

**Legacy key compatibility:** pre-2026-04-28 rows use `source_url` / `source_type` / `source_name` instead of `url` / `type` / `source`. `COALESCE` both shapes when reading.

### Relationships & embedding

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `RELATED_TRENDS` | ARRAY | Top-5 semantically similar trends, cosine desc. Shape: `{ trend_id, trend_name, category, similarity }`. Threshold ≥ 0.65; empty array if none. | `[{"trend_id":"971f85f1-…","trend_name":"Silk & Subtract","category":"home_living","similarity":0.6911}]` |
| `MACROTREND_TAGS` | ARRAY | Higher-level theme labels the trend rolls into. Often null (rebuild pending). | `["Frictionless On-The-Go"]` _(other trend)_ |
| `TREND_VECTOR_ARCTIC_EMBED_L_V2_0` | VECTOR(FLOAT, 1024) | Canonical trend embedding (`snowflake-arctic-embed-l-v2.0`), latest enrichment vector scoped to live `FCT_TRENDS`. `NULL` if no enrichment vector. Powers the Trend Hunter B2C feed recommender (distances / clusters / per-user aggregate vectors). The 768-dim GSC space is **not** exposed. | `[0.0123, -0.0456, …]` (1024 floats) |

**Embedding ownership (Trend Hunter B2C).** McClatchy owns this canonical vector space; Trend Hunter builds the per-user vector as an aggregate of these trend vectors so it lives in our space by construction. The model is encoded in the column name; the underlying ledger column stays `TREND_VECTOR`. A model swap will be signalled by a **new** model-encoded column added alongside this one (its `_ARCTIC_EMBED_L_V2_0` suffix is the version marker), with notice to Trend Hunter and a coexistence cutover window before the old column is retired — never a silent swap under the same name. Re-embeds under the same model (e.g. the ADR-0003 embed-recipe change) stay in this space and keep this column. See [ADR-0006](../adr/0006-trend-tree-owns-canonical-1024-dim-trend-vector-space.md).

### Content match

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `NEAREST_CONTENT` | ARRAY | Top-5 nearest published-content matches (McClatchy's own coverage), cosine desc. Shape: `{ content_id, headline, published_date, score }`. `NULL` if nothing cleared the match threshold (an under-covered trend) or the trend is newer than the latest recompute — never an empty-but-present array. | `[{"content_id":316756311,"headline":"Dollar Store's protein snacks are starting to win over budget-conscious shoppers…","published_date":"2026-07-08","score":0.677}]` |

**Separate vector space from `TREND_VECTOR_ARCTIC_EMBED_L_V2_0` above.** `NEAREST_CONTENT` is powered by a 768-dim `snowflake-arctic-embed-m-v1.5` companion vector (trend name + short summary), cosined against the data team's existing `MCC_RAW.STORY_DATA.CUE_CONTENT_VECTORS.KEY_WORDS_VECTOR` — the same space the data team already embeds published content into, reused as-is (no content re-embedding). This is deliberately isolated from the 1024-dim `arctic-embed-l-v2.0` internal trend-identity space; the two are never compared. Recomputed daily by the `MARKETING_TASK_RECOMPUTE_CONTENT_MATCHES` Snowflake task (CRMA-452) into `FCT_TREND_CONTENT_MATCHES_LEDGER`, which this dashboard reads for the latest generation only (same "latest `CHAIN_ID`" pattern as `DT_TREND_CONNECTIONS`). Calibrated cosine threshold **0.60**, rolling content window **180 days**, top **5** matches per trend — see `sql/task_recompute_content_matches.sql` for the calibration readout.

This is the vector-match **substrate** only — it does not yet feed a Content Gap metric or an AI Match % score (those are separate, forward-looking fields).

### Product sourcing

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `SOURCING_STATUS` | VARCHAR | State of the **latest** sourcing run for this trend. One of `not_sourced` (no run has ever been recorded), `running` (a run is in flight — or crashed mid-run: a `running` header is only superseded when the next poll tick opens a new run, so don't treat it as a state that always resolves on its own), `matched` (the selector picked at least one product), `no_match` (the run completed and nothing cleared the bar), `failed` (the run errored; the poller retries it on the next tick). **Never `NULL`** — a trend with no header reads `not_sourced`, so "never sourced" and "sourced, found nothing" are always distinguishable in one `SELECT`. | `matched` |
| `SOURCED_PRODUCTS` | ARRAY | The selector's **picks** from that latest run, `SEMANTIC_SCORE` desc. Shape: `{ tier, catalog_product_id, product_handle, product_title, product_type, vendor, product_url, price_at_match, image_url_at_match, available_at_match, semantic_score, reasoned_fit, reasoned_fit_rationale }`. `NULL` (not `[]`) when the latest run picked nothing — and also while a re-source is in flight, because a new header opens as `running` with no candidate rows yet, so a previously matched trend's products blank out until that run completes. Matches `NEAREST_CONTENT` / `RELATED_TRENDS`' null-when-absent convention. Every key is always present, explicitly `null` when unset — the entry shape does not vary row to row. | `[{"tier":"shopify","product_handle":"lip-jelly-hydrating-peptide-lip-treatment-…","product_title":"Lip Jelly: Hydrating Peptide Lip Treatment…","vendor":"Beauty Care Bag","semantic_score":0.4989,"reasoned_fit":"strong","reasoned_fit_rationale":"A peptide-infused lip treatment formulated with a bouncy, hydrating jelly texture…"}]` |
| `SOURCED_AT` | TIMESTAMP | When that latest sourcing run completed, so staleness is visible. `NULL` while a run is still `running`, and `NULL` for a trend that has never been sourced. | `2026-08-21T13:20:54Z` |

**Picks only — rejects are not here.** A run shows the selector a pool of retrieval candidates and it picks a subset; `SOURCED_PRODUCTS` carries only `SELECTED = TRUE`. The shown-but-rejected candidates stay in `FCT_TREND_SOURCING_CANDIDATES`, where they are retrieval-calibration evidence (replaying `SEMANTIC_SCORE` against actual selector outcomes is how the threshold gets re-tuned) — read them from the ledger, not from the dashboard.

**Two independent judgements, never blended.** `semantic_score` is retrieval geometry — `VECTOR_COSINE_SIMILARITY` between the trend's `TREND_VECTOR` and the product's embed vector, reproducible from stored data. `reasoned_fit` is the selector model's verdict, an enum (`strong` / `partial` / `weak`), never a number. They are separate fields by design; do not combine them into a single relevance score. Ordering is on `semantic_score` alone.

**Latest run, per trend.** These three columns read the most recent header in `FCT_TREND_SOURCING_LEDGER` for the trend — a per-trend `ROW_NUMBER`, not a global generation like `NEAREST_CONTENT`'s `CHAIN_ID`, because sourcing runs are per-trend and independent. A `failed` retry therefore supersedes an earlier `matched` run (the row reads `failed` with `SOURCED_PRODUCTS = NULL`) until the trend is successfully re-sourced. Inherits the table's 15-minute lag.

**`tier` is part of product identity.** `catalog_product_id` is only unique within `(TIER, CATALOG_PRODUCT_ID)`, so the tier rides on each entry rather than becoming a fourth column. `shopify` is the only tier live today; the multi-tier contract (see `docs/prd/trend-to-product-sourcing.md`) adds tiers as new header rows, not new columns. **Today these columns surface exactly one header per trend.** The shape for more than one tier is decided (CRMA-780) and ships before any second tier goes live: the same three columns, with `SOURCED_PRODUCTS` a single merged list of at most 5 picks — ordered by tier preference, then `semantic_score` within a tier — `SOURCING_STATUS` reading `matched` whenever any tier matched, and `SOURCED_AT` the most recent tier completion. Entry shape does not change. Full rule: "Dashboard exposure across tiers" in `docs/prd/trend-to-product-sourcing.md`.

**The `_AT_MATCH` fields are frozen snapshots, not live data.** `price_at_match` / `image_url_at_match` / `available_at_match` are what the catalog said when the match was made; a consumer that needs current price or stock must hydrate it live. They — and `product_url` — come from `DIM_CATALOG_PRODUCT`, which the daily catalog sync fills from the storefront feed (CRMA-1328). `product_url` is the storefront product page. `price_at_match` is the lowest price among the product's available variants, or the lowest price of all variants when none is available — read it as "from $X". `image_url_at_match` is the featured image, `null` when the product has no image. `available_at_match` is `true` when any variant is available. Products matched before the first sweep that carried these fields keep `null` in all four; those rows are not backfilled.

### Timestamps & provenance

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `ENRICHED_AT` | TIMESTAMP | When the current enrichment payload was written. | `2026-05-27T04:06:37Z` |
| `LAST_LIFECYCLE_EVAL_AT` | TIMESTAMP | When lifecycle last evaluated this trend. | `2026-06-08T09:10:12Z` |
| `RETIREMENT_REASON` | VARCHAR | Why a RETIRED trend was retired. `NULL` otherwise. | `null` |
| `TREND_SOURCE` | VARCHAR | Provenance of the trend row. | `fct_trends` |
| `TREND_ORIGIN` | VARCHAR | How the trend entered the pipeline: `DISCOVERED` (promoted from clustered signals) or `EDITORIAL` (nominated by an editor). Read from the category on the trend's `PROMOTE_NEW` row in `FCT_PROMOTION_LEDGER`; never null, and it never changes after promotion. A nomination that merges into an existing discovered trend leaves that trend `DISCOVERED`. No score (`HEAT_INDEX`, `PREDICTION_SCORE`) reads it. | `DISCOVERED` |

### Deprecated columns

Kept while the front end migrates. **New work should target the replacement columns.**

| Deprecated | Replacement | Notes |
| --- | --- | --- |
| `SOCIAL_PROOF` | `GENERAL_EVIDENCE` | NULL on new-shape rows |
| `VOICE_OF_CUSTOMER` | `SOCIAL_EVIDENCE` | NULL on new-shape rows |
| `VIBE_SHIFT` | `SUMMARY_SHORT` | NULL on new-shape rows |
| `TOP_SIGNALS` | `EVIDENCE` (first 5 news/commerce/social) | Legacy shape: `{ title, url, source }` |
| `NAME_CANDIDATES_CONSIDERED` / `NAME_REVIEWER` | — | Naming-audit metadata; not for display |

---

## DT_TREND_DAILY

One clean row per `(TREND_ID, DAY)` of trend history — the time-series companion to the dashboard. Backs the Trend Hunter B2C `score_timeseries` graph, `week_high` / `week_low`, and the week-over-week momentum badge. Dynamic table, `TARGET_LAG = '18 hours'`, `REFRESH_MODE = FULL` on `TREND_AGENT_WH`. One row per trend per day since its first activity (≈580 trends as of 2026-11). No backfill job — Snowflake builds full history on creation.

_Example values below are the_ `2026-06-08` _row for the same trend (_`Hyper-Tactile Interiors`_)._

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `TREND_ID` | VARCHAR | Grain part. Join key to `FCT_TRENDS` / `DT_TREND_DASHBOARD`. | `c51f1620-a832-4f13-a443-a7df03bf6a99` |
| `DAY` | DATE | Grain part. One row per calendar day from the trend's first activity through `CURRENT_DATE`. Dense — no day skipped, so the 7-day `LAG` is exactly one week. | `2026-06-08` |
| `HEAT_INDEX` | NUMBER(\_,1) | Daily **MAX** of the smoothed heat, carry-forward gap-filled. Never null on/after the first lifecycle eval. | `69.6` |
| `SIGNAL_COUNT` | NUMBER | Cumulative distinct signals linked as of this day (each attributed to its first-link day). Monotonic, backfill-immune. | `40` |
| `SOURCE_COUNT` | NUMBER | Same, for distinct **publisher domains** (not source-platform names). | `27` |
| `NEW_SIGNALS_TODAY` | NUMBER | Distinct signals whose first link landed on this day (`0` on quiet days). | `0` |
| `HEAT_WOW_PCT` | NUMBER(\_,1) | **Velocity-as-percent** — first difference over 7 days: `(HEAT − LAG(HEAT,7)) / LAG(HEAT,7) × 100`. `NULL` in first 7 days and when the 7-day-ago value was 0. | `13.0` |
| `SIGNAL_WOW_PCT` | NUMBER(\_,1) | Same formula on `SIGNAL_COUNT`. | `8.1` |

`HEAT_INDEX` **here ≠** `DT_TREND_DASHBOARD.HEAT_INDEX`**, on purpose.** This is the daily **MAX** of the hourly smoothed series (the graph line); the dashboard's is the single **latest evaluation** (the headline). They differ within a day by design — e.g. for `Hyper-Tactile Interiors` on 2026-06-08 the dashboard reads **68.3** while this table reads **69.6**. Trend Hunter sources the headline from the dashboard, the graph line from here.

`HEAT_WOW_PCT` **≠** `INPUT_ACCELERATION`**.** `HEAT_WOW_PCT` is a _first_ difference ("how fast"); the prediction ledger's `INPUT_ACCELERATION` is a _second_ difference ("speeding up or slowing down"). Keep them separate.

`week_high` / `week_low` and `score_timeseries` are **documented queries** over this table, not stored columns — pure trailing windows with no drift risk:

```sql
-- score_timeseries: the heat graph line for one trend
SELECT DAY, HEAT_INDEX
FROM MCC_PRESENTATION.TREND_AGENT.DT_TREND_DAILY
WHERE TREND_ID = :trend_id
ORDER BY DAY;

-- week_high / week_low: trailing-7-day heat band, per day
SELECT DAY, HEAT_INDEX,
       MAX(HEAT_INDEX) OVER (ORDER BY DAY ROWS BETWEEN 6 PRECEDING AND CURRENT ROW) AS WEEK_HIGH,
       MIN(HEAT_INDEX) OVER (ORDER BY DAY ROWS BETWEEN 6 PRECEDING AND CURRENT ROW) AS WEEK_LOW
FROM MCC_PRESENTATION.TREND_AGENT.DT_TREND_DAILY
WHERE TREND_ID = :trend_id
ORDER BY DAY;
```

---

## DT_TREND_CONNECTIONS

One row per **undirected** trend pair — the cross-trend similarity surface backing the Insights Agent **Connections** page (formerly "Collections"). Dynamic table, `TARGET_LAG = '15 minutes'`, `REFRESH_MODE = AUTO` on `TREND_AGENT_WH`. Exposes **only the latest recompute generation**; the append-only history lives in `FCT_TREND_CONNECTIONS_LEDGER` underneath.

This replaces Atlas's in-container `trend_correlations` table (which embedded trend text with MiniLM-384 and ran the cosine matrix in-process). Edges are now computed pipeline-side over the higher-quality 1024-dim `snowflake-arctic-embed-l-v2.0` trend vectors and recomputed daily by the `MARKETING_TASK_RECOMPUTE_CONNECTIONS` Snowflake task (each run reads the latest vector per trend, so new and re-enriched trends are picked up automatically).

**Many-to-many:** a trend id appears as `TREND_ID_A` or `TREND_ID_B` in up to **8** rows (`MAX_EDGES_PER_TREND`, keeping the highest-scoring edges) — a single trend can participate in many connections.

_Example values below are a real cross-category edge from the 2026-06-10 recompute: **Crock Awakening** (food_beverage) ↔ **Fibermaxxing** (wellness)._

| Column | Type | What it is | Example value |
| --- | --- | --- | --- |
| `TREND_ID_A` | VARCHAR | Lower trend id of the undirected pair (`TREND_ID_A < TREND_ID_B`, no self-pairs). Join key to `DT_TREND_DASHBOARD`. | `9ff11688-d2f6-4747-a321-4adb756b125e` |
| `TREND_ID_B` | VARCHAR | Higher trend id of the pair. Join key to `DT_TREND_DASHBOARD`. | `a2676910-edb2-41f5-8bfa-6b4fce5d1b7d` |
| `SCORE` | FLOAT | `VECTOR_COSINE_SIMILARITY` of the two trends' latest vectors, 4dp. Higher = more similar. | `0.5915` |
| `CATEGORY_A` | VARCHAR | Frozen `FCT_TRENDS.CATEGORY` of `TREND_ID_A` (the 14-value enum above). | `food_beverage` |
| `CATEGORY_B` | VARCHAR | Frozen `FCT_TRENDS.CATEGORY` of `TREND_ID_B`. | `wellness` |

**Category-aware thresholds.** An edge is kept when `SCORE ≥ 0.62` for same-category pairs, or `SCORE ≥ 0.45` for cross-category pairs (a lower bar so the prized cross-category connections — e.g. wellness ↔ food_beverage — surface while same-category noise is suppressed). These are calibrated for the arctic-1024 space and are **not** Atlas's old MiniLM-384 constants (0.55 / 0.38).

```sql
-- All connections for one trend (it can sit on either side of the pair)
SELECT TREND_ID_A, TREND_ID_B, SCORE, CATEGORY_A, CATEGORY_B
FROM MCC_PRESENTATION.TREND_AGENT.DT_TREND_CONNECTIONS
WHERE :trend_id IN (TREND_ID_A, TREND_ID_B)
ORDER BY SCORE DESC;

-- Cross-category connections only (the cross-pollination view)
SELECT * FROM MCC_PRESENTATION.TREND_AGENT.DT_TREND_CONNECTIONS
WHERE CATEGORY_A <> CATEGORY_B
ORDER BY SCORE DESC;
```

> **Isolated from `RELATED_TRENDS`.** `DT_TREND_DASHBOARD.RELATED_TRENDS` (top-5, flat ≥ 0.65) and `DT_TREND_CONNECTIONS` (category-aware, capped, undirected) are computed separately for now and may differ; reconcile deliberately rather than assume they match.

---

## V_EDITORIAL_NOMINATION_SIGNALS

For submission, polling and preview behavior, see the [editorial nomination API](editorial-nomination-api.md). The [workflow guide](editorial-nomination-workflow.md) explains the user-visible outcomes and origin rules.

**Deployed 2026-11-17.** This secure view exposes one row per accepted
`(NOMINATION_ID, SIGNAL_ID)` association from the durable nomination receipt.
Repeated canonical URLs within a nomination collapse to one row. Two nominations
that supply the same URL retain separate rows, even if they target the same trend.
Dropped URLs are excluded. Only nominations with receipts appear; this change
does not backfill earlier nominations from signal metadata.

| Column | Type | Null | What it is |
| --- | --- | --- | --- |
| `NOMINATION_ID` | VARCHAR | no | The accepted nomination's identity. |
| `SIGNAL_ID` | VARCHAR | no | The canonical URL retained at acceptance. Uses the existing signal identity; the signal need not exist in `FCT_SIGNALS` yet. |
| `STATUS` | VARCHAR | no | Current nomination outcome: `pending`, `created`, `merged`, `resurgent`, or `failed`. Applies to the nomination, not to an individual URL's ingestion state. |
| `TREND_ID` | VARCHAR | yes | The nomination's known target, or SQL `NULL` while unknown. A failed nomination can retain its target after partial completion; a target alone does not prove success. |
| `ACCEPTED_AT` | TIMESTAMP_LTZ | no | Original receipt creation time. Retries and result updates leave it unchanged. |

Read `MCC_PRESENTATION.TREND_AGENT.V_EDITORIAL_NOMINATION_SIGNALS` directly;
it reflects the stored receipt without the dashboard's dynamic-table refresh lag.
An association records a supplied URL. It does not prove signal ingestion,
supporting/attributed linkage, completed promotion, or dashboard visibility.
Use `STATUS` for the nomination outcome and the corresponding signal/link tables
when those downstream facts matter.

`METADATA.nomination_id` remains the first-ingestion provenance on a signal first
written by editorial ingest. Existing signals keep their original `SOURCE_NAME`
and metadata when another nomination supplies their URL. A URL first ingested
by discovery can therefore appear here while retaining its discovery source
and having no nomination ID in its signal metadata. No signal is duplicated or
retagged, and merging a nomination leaves the target's `TREND_ORIGIN` unchanged.

The view exposes only the five columns above. The private request, editorial
brief, `nominated_by`, dropped URLs and error details are absent. Its owner needs
access to the receipt in `MCC_RAW.MARKETING_DEV`; ATLAS's `TH_APIROLE` receives
`SELECT` on the view, without a grant on the receipt. The deployed owner is
`MARKETING_ENGINEER`; its view reads and the role grants/inheritance were checked
in the [production release](../runbooks/editorial-nomination-outcomes-2026-11-17.md).
Direct ATLAS-client verification remains an integration handoff.

---

## Product-sourcing tables

The dashboard's `SOURCING_STATUS` / `SOURCED_PRODUCTS` / `SOURCED_AT` columns are a projection of the latest row in these tables. Read them directly when you need run history, the candidates a run rejected, or the catalog itself. They are **not** dynamic tables — writes land immediately, without the dashboard's 15-minute lag.

Written by the **ecomm agent**, a Cloud Run service (`trend-tree-ecomm-agent`, `mcc-crm-automations` / `us-east4`) via `PROC_SOURCING_APPLY`. Cloud Scheduler job `trend-tree-ecomm-poll` calls `POST /poll` every 15 minutes for a batch of 25 trends, oldest enrichment first; `POST /source {trend_id}` sources a single trend on demand.

### FCT_TREND_SOURCING_LEDGER

One row per sourcing run — the header. Append-only. The trend's current sourcing state is the latest row for that `TREND_ID`, ordered `STARTED_AT DESC NULLS LAST, SOURCING_RUN_ID DESC`.

| Column | Type | Null | What it is |
| --- | --- | --- | --- |
| `SOURCING_RUN_ID` | VARCHAR | no | Run identity. Joins to `FCT_TREND_SOURCING_CANDIDATES`. |
| `TREND_ID` | VARCHAR | no | The trend sourced. |
| `TIER` | VARCHAR | no | Which catalog this run searched. `shopify` is the only live tier. |
| `STARTED_AT` | TIMESTAMP_NTZ | no | Run open time. **This is the ordering key for "latest run"**, not `COMPLETED_AT` — a `running` row has no completion time. |
| `COMPLETED_AT` | TIMESTAMP_NTZ | yes | Run close time. Surfaces as the dashboard's `SOURCED_AT`. |
| `STATUS` | VARCHAR | no | `running` / `matched` / `no_match` / `failed`. Surfaces as `SOURCING_STATUS` (which adds `not_sourced` for trends with no row here at all). |
| `ERROR_MESSAGE` | VARCHAR | yes | Populated on `failed`. |
| `SEMANTIC_THRESHOLD` | FLOAT | yes | The retrieval floor this run used. Recorded per run so a threshold change is auditable against outcomes. |
| `CANDIDATE_COUNT` | NUMBER | yes | How many products the run showed the selector. |
| `SELECTED_COUNT` | NUMBER | yes | How many it picked. `0` on `no_match`. |
| `SELECTOR_NOTE` | VARCHAR | yes | The selector's own comment on the run. |
| `MODEL_USED` | VARCHAR | yes | Model that judged fit. |
| `EMBED_DOC_VERSION` | VARCHAR | yes | Version of the embedding-document recipe. Changes here invalidate score comparisons across runs. |
| `COMPUTATION_VERSION` | VARCHAR | yes | Version of the sourcing logic. |
| `AGENT_SESSION_ID` | VARCHAR | yes | Correlates a run to its agent session and cost rows. |

### FCT_TREND_SOURCING_CANDIDATES

One row per product a run considered — **including the ones it rejected**. This is the retrieval-calibration evidence: replaying `SEMANTIC_SCORE` against actual `SELECTED` outcomes is how the threshold gets re-tuned.

| Column | Type | Null | What it is |
| --- | --- | --- | --- |
| `SOURCING_CANDIDATE_ID` | VARCHAR | no | Row identity. |
| `SOURCING_RUN_ID` | VARCHAR | no | The run that considered this product. |
| `TREND_ID` | VARCHAR | no | Denormalized from the header for direct filtering. |
| `TIER` | VARCHAR | no | Catalog the product came from. |
| `CATALOG_PRODUCT_ID` | VARCHAR | no | Product identity **within its tier** — unique only as `(TIER, CATALOG_PRODUCT_ID)`. |
| `PRODUCT_HANDLE` | VARCHAR | yes | Catalog slug. |
| `PRODUCT_TITLE` | VARCHAR | yes | Display title at match time. |
| `PRODUCT_TYPE` | VARCHAR | yes | Catalog's own type string. May be empty, not just null. |
| `VENDOR` | VARCHAR | yes | Seller. |
| `PRODUCT_URL` | VARCHAR | yes | Storefront product page, from `DIM_CATALOG_PRODUCT.PRODUCT_URL` (CRMA-1328). |
| `PRICE_AT_MATCH` | NUMBER(10,2) | yes | Frozen snapshot of the catalog `PRICE` at match time, not live price. |
| `IMAGE_URL_AT_MATCH` | VARCHAR | yes | Frozen snapshot of the catalog `IMAGE_URL`. |
| `AVAILABLE_AT_MATCH` | BOOLEAN | yes | Frozen snapshot of the catalog `AVAILABLE`. The four presentation fields are null only for products matched before the first sync that carried them. |
| `SEMANTIC_SCORE` | FLOAT | yes | `VECTOR_COSINE_SIMILARITY` between the trend vector and the product vector. Reproducible from stored data. |
| `REASONED_FIT` | VARCHAR | yes | Selector verdict: `strong` / `partial` / `weak`. Never a number, never blended with `SEMANTIC_SCORE`. NULL for rejects. |
| `REASONED_FIT_RATIONALE` | VARCHAR | yes | One sentence justifying the verdict. |
| `SELECTED` | BOOLEAN | yes | `TRUE` for picks. Only these reach `SOURCED_PRODUCTS`. |
| `CATALOG_PAYLOAD` | VARIANT | yes | The raw catalog record as read, for replay. |
| `CREATED_AT` | TIMESTAMP_NTZ | yes | Row write time. |

**A `no_match` run persists zero candidate rows.** The rejected products it read leave no trace — the branch returns an empty candidate list. So absence of rows here does not mean the run saw nothing, and `no_match` runs contribute no calibration evidence today. A `matched` run, by contrast, records every reject with `SELECTED = FALSE`.

### DIM_CATALOG_PRODUCT

The product catalog the agent searches. One row per `(TIER, CATALOG_PRODUCT_ID)`.

| Column | Type | What it is |
| --- | --- | --- |
| `TIER` | VARCHAR | Catalog this product belongs to. Half of the identity key. |
| `CATALOG_PRODUCT_ID` | VARCHAR | Product identity within the tier. |
| `TITLE` | VARCHAR | Product title. |
| `VENDOR` | VARCHAR | Seller. |
| `PRODUCT_TYPE` | VARCHAR | Catalog's own type string. |
| `TAGS` | VARCHAR | Catalog tags. |
| `EMBED_DOC` | VARCHAR | The text actually embedded — what retrieval matches against. |
| `EMBED_DOC_HASH` | VARCHAR | Hash of `EMBED_DOC`; lets a sync skip re-embedding unchanged products. |
| `EMBED_DOC_VERSION` | VARCHAR | Recipe version behind `EMBED_DOC`. |
| `PRODUCT_VECTOR` | VECTOR | The product embedding. Nearest-neighbour target for a trend's vector. |
| `CATALOG_STATUS` | VARCHAR | Whether the product is still live in the catalog. |
| `FIRST_SEEN_AT` | TIMESTAMP_NTZ | First sync that saw this product. |
| `LAST_SEEN_AT` | TIMESTAMP_NTZ | Most recent sync that saw it. **Drives the freshness gate** — a run declines when the catalog's newest `LAST_SEEN_AT` is more than 7 days old. |
| `UPDATED_AT` | TIMESTAMP_NTZ | Last write to this row. |
| `PRODUCT_URL` | VARCHAR | Storefront product page. |
| `PRICE` | NUMBER(10,2) | Lowest price among available variants, else lowest of all variants (read as "from $X"). |
| `IMAGE_URL` | VARCHAR | Featured image; NULL when the product has no images. |
| `AVAILABLE` | BOOLEAN | TRUE when any variant is available. |

**Synced daily.** The Cloud Run job `trend-tree-catalog-sync` sweeps the storefront `products.json` feed at 09:00 UTC (Scheduler `trend-tree-catalog-sync-daily`). Each sweep advances `LAST_SEEN_AT`, overwrites the presentation columns, and soft-delists products it no longer sees. While the sync is healthy, the 7-day freshness gate stays open.

---

## See also

* [ATLAS Dashboard — Field Reference](https://mcclatchy.atlassian.net/wiki/x/CgARdw) — plain-English, strategist-facing version of the dashboard fields.
* [Prediction (Score / Flag / Eligible)](https://mcclatchy.atlassian.net/wiki/x/GQAjdw) — emergence scoring deep dive.
