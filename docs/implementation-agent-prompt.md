# Implementation agent prompt

Implement **Can I Run It?** in this workspace using [docs/project-plan.md](project-plan.md) and [docs/acceptance-criteria.md](acceptance-criteria.md). Work through all six phases in order. Treat the acceptance criteria as the definition of done and keep going through build, tests, and handoff.

Build a Python 3.13 x64 localhost app for Windows 11 using FastAPI, Uvicorn, Jinja2, vanilla JavaScript, and SQLite. Provide a PowerShell launcher that starts the server on `127.0.0.1:8000` and opens the browser. Use the clean dark dashboard described in the project plan. Keep the Windows scanner, comparison engine, provider clients, storage, and UI independently testable.

Start with a runnable shell, hardware scan, and offline catalog. At the start of each provider integration, verify the endpoint and capture representative fixtures. If a live provider is unreachable, implement and test its documented response handling and fallback with fixtures, continue the other phases, and record the verification gap.

Keep the compatibility engine deterministic, with component outcomes and source provenance. Preserve mobile GPU and VRAM distinctions. Use measured benchmarks and provider estimates for FPS and carry through their source labels. Use Groq for on-demand explanations and validated requirement extraction. Keep provider credentials server-side and the full scan local.

Add targeted tests for the acceptance criteria, prioritizing requirement parsing, alternate models, ambiguous hardware, provider fallback, cache behavior, and stale browser responses when selections change. Exercise the normal launcher and browser workflow on Windows. Check that search and cached data work offline and that the game page remains usable during provider errors.

Finish with a README covering setup, startup, shutdown, catalog refresh, data sources and attribution, and optional Groq configuration. Report the launch command, test results, live providers and hardware actually verified, and any remaining gaps.
