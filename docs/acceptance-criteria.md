# Acceptance criteria

| ID | Acceptance criterion |
|---|---|
| 1.1 | After setup on Windows 11 x64, the launcher starts the server at 127.0.0.1:8000 and opens the browser. An occupied port produces an actionable error. |
| 1.2 | My PC shows CPU, installed RAM, OS and architecture, all detected GPUs, dedicated VRAM, and free space on the selected drive. Partial results explicitly mark unavailable values. |
| 1.3 | A dual-GPU profile uses the selected adapter. Changing drives evaluates the selected drive. Rescanning preserves valid choices. Manual overrides are labeled and resettable. |
| 1.4 | Bind to loopback, reject unexpected hosts, and prevent cross-origin triggering of work or state changes. |
| 2.1 | A fresh offline launch can search titles and release years, use keyboard selection, and open stable game URLs. |
| 2.2 | A supported Steam store URL resolves by numeric App ID, even outside the snapshot. Invalid URLs and unsupported Steam content have clear messages. Construct provider URLs from the ID. |
| 2.3 | The Cyberpunk 2077 fixture yields distinct tiers. Preserve publisher text and source links. Render publisher text safely and keep missing values unknown. |
| 2.4 | Steam cache lasts seven days. Failures keep last good data with its age. CSV-only coverage is labeled Partial data. Failed refresh preserves the last usable catalog. |
| 3.1 | Each tier shows component details. A mandatory failure yields Below requirements. An unresolved mandatory check yields Unable to verify when no failure is confirmed. A verified passing tier yields Meets requirements. Missing recommended data gets its own message. |
| 3.2 | A qualifying listed alternative satisfies its component. Preserve mobile and VRAM variants, keep ambiguous matches unresolved, and label score comparisons approximate. |
| 3.3 | Cover insufficient RAM, VRAM and disk space, SSD requirements, unsupported OS and unknown graphics features. Hardware choices update the verdict. Show publisher preset and FPS only when specified. |
| 4.1 | Start at 1080p with four preset rows. Resolution changes independently reload FPS. Earlier requests cannot overwrite newer selections. |
| 4.2 | Test benchmark, FPSHQ, exact-reference CSV and unavailable paths. Exclude incompatible benchmark settings and identify sources and test context. |
| 4.3 | Preserve ranges and use textual Measured, Estimated and Unavailable labels. For an exact reference GPU, scale bundled 1080p High values to other settings using the published factors and display any model cap. |
| 4.4 | Cache FPSHQ for one hour by game, GPU, optional CPU, resolution and preset. Retain usable rows during failure and show age on stale results after restart. |
| 5.1 | A configured key enables on-demand Groq. The key stays on the server, only relevant input is sent, and core features work without a key. |
| 5.2 | Malformed or unsupported AI suggestions leave verified values intact. AI prose cannot overwrite verdicts or FPS. Failure is shown within the explanation panel. |
| 6.1 | Follow README setup from a fresh checkout, complete the normal Windows flow, and repeat offline using bundled data. |
| 6.2 | Verify keyboard focus and narrow layouts, textual statuses, empty search, partial scan, missing data, loading and stale results. |
| 6.3 | Automated fixture tests pass. Document attribution, versions, Windows hardware exercised, live providers verified, and remaining gaps. |
