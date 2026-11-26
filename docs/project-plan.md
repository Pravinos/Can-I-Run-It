# Can I Run It? — Project plan

## Goal

Build a personal Windows 11 x64 web app that runs at `http://127.0.0.1:8000`. It scans the local PC, checks a selected game’s minimum and recommended requirements, and shows measured or estimated FPS by resolution and preset. Use Python 3.13 x64, FastAPI, Uvicorn, Jinja2, vanilla JavaScript, and SQLite. A PowerShell launcher starts the app and opens the browser.

Use a clean dark dashboard with **Games**, **My PC**, and **Settings** navigation. The game page starts with minimum and recommended verdicts, followed by the component comparison and FPS table.

## Phase 1 — App shell and Windows hardware scan

Create the FastAPI app, launcher, templates, and local SQLite storage. Implement the scanner with a fixed PowerShell CIM query for CPU, RAM, OS, and storage. Use DXGI through Python `ctypes` for GPU model identifiers and dedicated VRAM. Build **My PC** with rescan, GPU selection, install-drive selection, and hardware overrides.

## Phase 2 — Game catalog and requirements

Bundle a versioned PCGameBenchmarks CSV snapshot and import it into SQLite for offline search. Add Steam URL lookup by App ID. Fetch publisher requirements from Steam `appdetails`, parse the relevant fields, and cache the last successful response. Use the bundled data when live requirements are unavailable. Display provenance and whether the data is partial. [PCGameBenchmarks dataset](https://huggingface.co/datasets/pcgamebenchmarks/pc-game-system-requirements-fps) · [Steam response example](https://store.steampowered.com/api/appdetails?appids=1091500&l=english)

## Phase 3 — Compatibility engine and results page

Build a deterministic engine that compares the selected hardware profile with each requirement tier. Match CPU and GPU models by identity first. Use FPSHQ rankings for approximate comparisons when both models have scores from the same ranking source and their variants are clear. Evaluate alternate models and explicit VRAM, storage, OS, or graphics requirements independently. Build the verdict cards and component table. [FPSHQ hardware datasets](https://fpshq.com/en/data/) · [Publisher requirement example](https://support.cdprojektred.com/en/cyberpunk%20/pc/sp-technical/issue/1556/cyberpunk-2077-system-requirements)

## Phase 4 — FPS by resolution and preset

Build the FPS panel with 1080p selected by default, plus 1440p and 4K. Resolve each preset independently. Prefer compatible Open GPU Benchmarks runs, then FPSHQ results for verified game and hardware identifiers, then the bundled CSV for supported 1080p High combinations. Display the source, settings, and test rig where known. FPSHQ’s published example was accessible during research, while its catalog endpoint could not be verified. Make partial results a normal state. [Open GPU Benchmarks data](https://opengpubenchmarks.com/) · [FPSHQ API](https://fpshq.com/en/api-docs/)

## Phase 5 — Optional Groq assistance

Read `GROQ_API_KEY` from the server environment. Add an on-demand **Explain results** action backed by `openai/gpt-oss-20b` with strict structured output. Let Groq explain existing results and suggest fields from requirement text the parser could not resolve. Validate suggestions against the publisher text before the comparison engine uses them. [Groq structured outputs](https://console.groq.com/docs/structured-outputs) · [Groq free-plan limits](https://console.groq.com/docs/rate-limits)

## Phase 6 — Verification and handoff

Verify a fresh Windows setup, offline workflow, live providers where reachable, and degraded operation using controlled fixtures. Finish the README with install, start, stop, refresh, and optional Groq setup instructions. Document dataset versions, attribution, and provider dependencies.

## Coverage follow-up

Use Riot’s published requirements for League of Legends and add offline hardware comparisons using the GPU companion CSV and a small CPU reference set. Match equivalent reported GPU entries automatically and account for small driver reservations when matching nominal VRAM. For exact reference GPUs, use PCGameBenchmarks’ published scaling factors to extend the 1080p High fallback across presets and resolutions. Display capped model values and ranges explicitly. [Riot Games](https://support.riotgames.com/en-us/league-of-legends/performance/minimum-and-recommended-system-requirements-league-of-legends) · [PCGameBenchmarks methodology](https://pcgamebenchmarks.com/methodology)
