# Can I Run It?

Check your Windows PC against a game's minimum and recommended requirements. See which components fall short and compare estimated FPS at 1080p, 1440p, and 4K when data is available.

![Games with detected hardware, recent searches, and new Steam releases](docs/screenshots/games.png)

## Get started on Windows

Install 64-bit Python 3.13 on Windows 11 x64. From the project folder, run these commands in PowerShell.

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\scripts\build-windows-launcher.ps1
```

Double-click **CanIRunIt.exe** to open the app in your browser. Keep the launcher in the project folder with `.venv` and `launch.ps1`. Press **Ctrl+C** in the launcher window to stop the server.

<details>
<summary>Other ways to start the app</summary>

Run `.\launch.ps1` to skip the launcher build. If PowerShell blocks scripts, run the server directly and open [127.0.0.1:8000](http://127.0.0.1:8000).

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

</details>

## Check a game

1. In **My PC**, review the detected hardware and choose an install drive to check free space. Save any changes.
2. In **Games**, search by title or paste a Steam store link while online.
3. Open a game to see how each component compares with both tiers in **Requirements**.

![Hades II meeting recommended requirements with an estimated 61 FPS at 1080p Ultra](docs/screenshots/game-results.png)

In **Expected FPS**, switch resolutions to compare graphics presets. These figures are estimates. Set your preferred resolution and FPS target in **Settings** for game cards and library comparisons.

<details>
<summary>Detected hardware and install drive</summary>

![My PC screen with the setup used for game checks, detected hardware, and install drive selection](docs/screenshots/my-pc.png)

</details>

<details>
<summary>Game search suggestions</summary>

![Search suggestions for Hades and Hades II](docs/screenshots/search.png)

</details>

<details>
<summary>FPS estimates by graphics preset</summary>

![Hades II at 1080p with estimates from 117 FPS on Low to 61 FPS on Ultra and a 60 FPS target](docs/screenshots/expected-fps.png)

</details>

## Discover games

**For You** suggests games based on your library and wishlist. Choose **Similar Games** to start with one title, or **Browse All** to filter the catalog by hardware requirements, resolution, preset, and minimum FPS.

![For You recommendations filtered to 1080p Medium and a minimum of 60 FPS](docs/screenshots/discover.png)

Clear **Minimum FPS** to include games without estimates. **Partial data** means the listed checks passed, but some requirements may be missing.

<details>
<summary>Similar Games recommendations</summary>

![Similar Games recommendations for Clair Obscur: Expedition 33](docs/screenshots/similar-games.png)

</details>

<details>
<summary>Browse All filters</summary>

![Browse All with resolution, graphics preset, and minimum FPS filters expanded](docs/screenshots/browse-all.png)

</details>

## My Library and Wishlist

Save games you own in **My Library** or import installed Steam games. Track potential purchases in **Wishlist** and use **Move to library** when you buy one.

Expand **Library performance** to see how many games reach your FPS target across the entire library, even when the list is filtered.

![Library performance showing six of seven games reaching 60 FPS at 1080p](docs/screenshots/library-performance.png)

<details>
<summary>Library cards and filters</summary>

![My Library with seven saved games, compatibility filters, and estimated FPS on game cards](docs/screenshots/my-library.png)

</details>

<details>
<summary>Wishlist and collection controls</summary>

![Wishlist with three games, Move to library buttons, and PC comparison controls](docs/screenshots/wishlist.png)

</details>

## Compare PCs and upgrades

Save your current setup in **My PC**, then try a different CPU, GPU, or RAM configuration or add a gaming laptop. Compare two saved profiles in **My Library** or **Wishlist** to see how compatibility and estimated FPS change for each game.

<details>
<summary>Saved PC profiles</summary>

![Saved PC profiles with laptop and desktop profiles and their available actions](docs/screenshots/pc-profiles.png)

</details>

<details>
<summary>Side-by-side game results</summary>

![PC profile comparison with horizontal game tabs, separate hardware cards, and compatibility and FPS results](docs/screenshots/profile-comparison.png)

</details>

## Settings and local data

Use **Refresh data** in **Settings** to update available online data. Run `.\CanIRunIt.exe -Offline` to use bundled and cached data only. Hardware detection still works offline.

The local database lives at `%LOCALAPPDATA%\CanIRunIt\app.sqlite3`. Set `CANIRUNIT_DATA_DIR` before launch to change the folder.

<details>
<summary>Performance preferences, data sources, and service status</summary>

![Settings with performance preferences, data sources, and app services](docs/screenshots/settings.png)

</details>

<details>
<summary>Optional AI explanations with Groq</summary>

Copy [.env.example](.env.example) to `.env`, set `GROQ_API_KEY`, and restart online. Selecting **Explain results** sends game, hardware, and compatibility details to Groq. Its FPS estimates can differ from the main chart.

![Hades II AI explanation with estimated FPS ranges by preset and resolution](docs/screenshots/ai-explanation.png)

</details>

<details>
<summary>Data sources and attribution</summary>

| Source | Usage |
| --- | --- |
| [FronkonGames Steam Games Dataset](https://huggingface.co/datasets/FronkonGames/steam-games-dataset/tree/3465405ac8e9d9761f886a9163c16d84973791f9) | Steam and Steam Spy tags, genres, developers and review counts for local recommendations. [MIT license](data/steam-metadata-license.txt) |
| [PCGameBenchmarks](https://huggingface.co/datasets/pcgamebenchmarks/pc-game-system-requirements-fps) | Bundled game catalog, GPU scores, and 1080p High reference estimates from the 2026-11-01 snapshot (revision `d3f7aef`). Other presets and resolutions for matching reference GPUs use the [published scaling methodology](https://pcgamebenchmarks.com/methodology). A cap marker or range shows the effect of a capped reference value. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) |
| [Steam Store](https://store.steampowered.com/) | Publisher-supplied requirements fetched on demand and cached for seven days. Steam charts supply new releases and most-played games. |
| [Open GPU Benchmarks](https://opengpubenchmarks.com/license/) | Bundled FPS measurements from release `1.20.0.0` (commit `e054676c28ab`, generated 2026-11-22). [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| [Notebookcheck](https://www.notebookcheck.net/Laptop-Search.8223.0.html) | Online laptop configurations. The [bundled CPU specifications](app/compatibility.py) link to Intel and AMD for physical core counts and maximum clock speeds. |
| [Geekbench Browser](https://browser.geekbench.com/processor-benchmarks) | Bundled single-core reference scores for approximate CPU comparisons. Per-model links are in [data/cpu-reference.csv](data/cpu-reference.csv). |
| [Blender Open Data](https://opendata.blender.org/download/) | Bundled CPU rendering scores derived from the 2026-11-26 CC0 snapshot. Each model has at least three complete Windows CPU-only runs per included release series. Blender 4.5 and 3.6 scores stay on separate scales, with 4.5 preferred. |
| [FPSHQ](https://fpshq.com/en/api-docs/) | Optional online hardware rankings and FPS forecasts. Forecasts are cached for one hour. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

</details>

<details>
<summary>Developer setup and verification</summary>

Run the Python tests from the project directory:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest -q
```

For the optional browser smoke test, start the app with `-Offline -NoBrowser` and set `CANIRUNIT_DATA_DIR` to an empty test directory before launch. With Node.js and Edge installed, run:

```powershell
npm install --no-save --no-package-lock playwright
node tests/browser-smoke.cjs
```

Rebuild the bundled CPU rendering reference from a Blender snapshot with `python -m scripts.build_cpu_reference <snapshot.zip> data/cpu-rendering.csv`. The source archive used for the bundled file has SHA-256 `593c6e77105d6e6162b8a4234fae422294b39cf951ff41fd9f613fb92bc87878`.

</details>
