# Laptop configuration catalog

The My PC picker defaults to Notebookcheck's public online laptop search. `app/laptop_catalog.py` fetches the canonical `https://www.notebookcheck.net/Laptop-Search.8223.0.html` page with `model` and `lang=2` parameters. Search is explicit (submit or Enter), requires at least three characters and returns at most 20 listings. Selecting a result loads its specification page. No API credentials, AI extraction, or search-engine API is used.

This is an HTML integration, not an official supported API. It depends on `table#search`, `.specs_whole`, and labeled `.specs_element` rows. The adapter rejects pages without a single unambiguous supported CPU and mobile/integrated GPU. It uses linked component names rather than guessing from titles or descriptive text. Unknown RAM requires the user to enter it; missing VRAM, OS and storage type stay unknown. A catalog configuration is not presented as an exact regional SKU or a manufacturer verification.

Network requests stay on the backend, use fixed source hosts, bounded response sizes and timeouts, and do not follow redirects. Detail URLs must have appeared in a source search and pass the hostname/path allowlist. No source HTML or scripts are sent to the browser. Search errors receive a one-minute network cooldown; concurrent requests are serialized and successful responses cached. Parser errors are reported without inventing a configuration.

SQLite cache namespaces:

| Namespace | Freshness | Maximum records |
| --- | --- | --- |
| `laptop-search` | 6 hours | 100 |
| `laptop-candidates` | Discovered URLs for detail lookup | 2,000 |
| `laptop-details` | 7 days | 500 |

Offline mode makes no catalog network requests. Previously retrieved results and details can be reused after their freshness window if the source is unavailable; the response and UI label them as stale and retain the original retrieval timestamp. Saved profiles are independent of these caches. Creation requires either a bundled ID or a previously loaded detail record, never arbitrary client-supplied component names or URLs.

`data/laptops.json` is the separate offline starter catalog. The initial six entries were checked against linked manufacturer specifications on 2026-12-01. Its search uses brand, model, full product code, CPU, GPU and region; punctuation and case are ignored. Results are limited to 30.

To extend the catalog:

1. Find a manufacturer specification for an exact regional product code. A family page listing several possible CPUs and GPUs is insufficient unless it explicitly maps them to the product code.
2. Add a stable, unique `id`, brand, model, SKU, region, canonical CPU and GPU names, installed RAM, dedicated VRAM, supplied Windows version, and source URL. NVIDIA mobile names must include `Laptop GPU` so desktop performance is never substituted.
3. Record a documented GPU power limit in `tgp_w`, including Dynamic Boost when the source includes it. Use `null` when unspecified; do not infer it from the charger wattage or another configuration.
4. Verify all configurations before advancing the catalog-wide `verified_on` date. Preserve existing IDs because they identify configurations across releases.
5. Run `python -m pytest -q` and `node tests/laptops-browser-smoke.cjs` against a fresh isolated fixture server (default port 8018). Update the browser's expected catalog count when extending coverage.

Only component facts and provenance are persisted, not product descriptions, images, reviews or manuals. The bundled manufacturer source URLs are attribution links only. The online adapter fetches allowlisted Notebookcheck search/detail pages on demand. Any future paid feed should first be checked for coverage and data-storage terms; an unavailable feed must not remove bundled configurations or saved snapshots.

Creation accepts only a catalog ID plus the user's profile name, RAM, Windows version and optional available space. CPU/GPU data and provenance come from the server catalog. The profile stores a copy of the configuration and its source date, so later catalog changes cannot silently change saved hardware. Unknown firmware, DirectX support, OS build, CPU feature flags and free disk space are not borrowed from the host.

Activation stores a profile ID separately from host hardware settings. All evaluation endpoints resolve the active laptop centrally. Rescans update the detected inventory only. Returning to the host clears the selection; a missing/deleted active profile falls back to the host. Existing desktop profiles retain their original override-restoration behavior.

Run `python -m pytest -q` for deterministic mocked-provider, parser, offline-cache and profile tests. `tests/online-laptops-browser-smoke.cjs` is an opt-in live check against an isolated test server, default port 8019 (`CANIRUNIT_SMOKE_URL` overrides it). It searches MSI Cyborg 15 A13VF, reviews the specs, creates/activates a profile, and checks mobile layout, failures and the offline fallback. Do not run mutation smoke tests against a user's real profile database.
