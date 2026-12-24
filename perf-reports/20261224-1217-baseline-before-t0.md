# Performance lab report: Baseline (before T0)

Measured `main` at `01fa2992` on 2026-12-24 12:17 UTC. Status: **invalid: integrity issues**. Each value is the median of 1 runs, shown as *original site → current main*.

**Overall: ×0.99 the original site** (CWV 85%: ×1.00 · Efficiency 15%: ×0.99).

| Group | Weight | Score |
| --- | --- | --- |
| LCP | 25% | ×1.04 |
| FCP | 15% | ×1.00 |
| INP | 15% | ×0.87 |
| TBT | 10% | ×1.13 |
| Speed Index | 10% | ×0.95 |
| CLS | 10% | ×1.00 |
| Transfer KB | 7.5% | ×0.97 |
| API p99 | 7.5% | ×1.00 |

## Pages (Lighthouse mobile, slow 4G, 4× CPU slowdown)

| Metric | / | /shop | /product/terracotta-vessel |
| --- | --- | --- | --- |
| Lighthouse score | 51 → **52** | 50 → **48** | 52 → **54** |
| First Contentful Paint | 3.23 s → **3.22 s** | 3.17 s → **3.17 s** | 3.16 s → **3.16 s** |
| Largest Contentful Paint | 31.01 s → **31.00 s** | 26.46 s → **23.70 s** | 30.75 s → **30.82 s** |
| Speed Index | 9.53 s → **11.60 s** | 15.00 s → **18.35 s** | 9.46 s → **7.32 s** |
| Total Blocking Time | 171 ms → **98 ms** | 137 ms → **189 ms** | 158 ms → **139 ms** |
| Cumulative Layout Shift | 0.163 → **0.163** | 0.184 → **0.184** | 0.163 → **0.163** |
| Server response (TTFB) | 4 ms → **3 ms** | 5 ms → **4 ms** | 3 ms → **4 ms** |
| Transfer size | 13.7 MB → **13.7 MB** | 13.0 MB → **14.1 MB** | 7.3 MB → **7.3 MB** |
| Requests | 28 → **28** | 26 → **28** | 18 → **18** |

## Interaction to Next Paint (4× CPU slowdown; floor 40 ms)

| Flow | Latency |
| --- | --- |
| home | 216 ms → **208 ms** |
| shop | 232 ms → **216 ms** |
| product | 96 ms → **160 ms** |

## Server under load (8 concurrent connections, 15 s)

| Endpoint | p50 | p99 (scored for API) | Req/s |
| --- | --- | --- | --- |
| GET / | 1 ms → **1 ms** | 4 ms → **4 ms** | 4366.0 → **4346.0** |
| GET /api/products | 77 ms → **68 ms** | 161 ms → **177 ms** | 90.1 → **98.8** |
| GET /api/products/terracotta-vessel | 44 ms → **36 ms** | 98 ms → **89 ms** | 163.9 → **191.6** |

## Repeat visits (diagnostic)

| Page | Bytes | Network requests |
| --- | --- | --- |
| / | 12.6 MB → **13.7 MB** | 25 → **27** |
| /shop | 11.8 MB → **13.0 MB** | 23 → **25** |
| /product/terracotta-vessel | 7.3 MB → **7.3 MB** | 17 → **17** |

## QA acceptance suite: 96 passed, 0 failed

All checks pass.

## Rule violations

- the baseline commit is not in this history (force-push or re-initialised repository)
