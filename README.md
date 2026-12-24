# Can I Run It?

Check whether your Windows PC meets a game's minimum and recommended requirements. When performance data is available, compare expected frame rates at 1080p, 1440p, and 4K. The app runs locally in your browser, detects your hardware and free disk space, and helps you find similar games that fit your hardware. Check how much of your library reaches 60 FPS or compare PC profiles before upgrading.

![Games with detected hardware, recent searches, and new Steam releases](docs/screenshots/games.png)

## Get started on Windows

On a fresh checkout, install 64-bit Python 3.13 on Windows 11 x64. Open PowerShell in the project folder and run:

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\scripts\build-windows-launcher.ps1
```

The build script uses the Windows .NET Framework C# compiler to create **CanIRunIt.exe** in the project folder. The executable includes the [app's lightning icon](scripts/CanIRunIt.ico) and uses the project's `.venv` and `launch.ps1`.

Double-click **CanIRunIt.exe** to open the app in your default browser. You can create a desktop shortcut that points to the executable in the project folder. Keep the launcher window open while you use the app and press **Ctrl+C** there to stop it.

If you move the project and Python in `.venv` stops working, rename the old `.venv` folder and rerun the setup commands above from the new location.

You can also run `.\launch.ps1` to start the app at [127.0.0.1:8000](http://127.0.0.1:8000).

If PowerShell blocks the launcher script, start the server directly and open the address above:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## Check your first game

1. Open **My PC** to confirm the detected hardware and choose the drive where you plan to install the game. Click **Save hardware** after making changes.
2. Open **Games** and search for a title such as **Hades**. If it’s missing from the catalog, paste its Steam store link and select **Check this game** in online mode.
3. Open the game and read the **Minimum** and **Recommended** verdicts. The **Requirements** table shows which parts meet each tier and which need a closer look.
4. Under **Expected FPS**, select **1080p**, **1440p**, or **4K** and compare the graphics presets.
5. Select **Add to library** to save the game or **Add to wishlist** to track a game you’re considering.

<details>
<summary>See the My PC screen</summary>

![My PC screen with the setup used for game checks, detected hardware, and install drive selection](docs/screenshots/my-pc.png)

</details>

## What you can do in the app

| Where | What you can do and see |
| --- | --- |
| **Games** | Search by title or paste a Steam store link. **Recent searches** lists games you’ve opened. Browse **Top new releases on Steam** and **Most played on Steam** when chart data is available. |
| **Game page** | Compare your hardware against each requirement, review available FPS by resolution and preset, and save the game to **My Library** or **Wishlist**. |
| **Discover** | Find games like your favorites, get suggestions from your library and wishlist, or browse by hardware requirements and FPS. |
| **My Library** | Open the [Library Performance Dashboard](#library-performance-dashboard) to see how many games reach your FPS target. Filter saved games by compatibility, free disk space, or FPS at your preferred resolution. Import installed Steam titles or compare two saved PC profiles across your library. |
| **Wishlist** | Check games before you buy, compare saved PCs, and move games into your library. |
| **My PC** | Review detected hardware, choose an install drive, simulate an upgrade, and manage saved desktop and laptop profiles. |
| **Settings** | Save your preferred resolution and FPS target. Check source versions, update times, network mode, and Groq availability. Use **Refresh data** online to update the catalog, FPS benchmarks, and online hardware scores. A failed refresh keeps the last usable data. |

The app scans the Windows PC running the server for CPU, GPU, dedicated video memory, RAM, Windows version, and local drive information. Automatic GPU selection uses the adapter with the most dedicated video memory. In **My PC**, you can choose a different adapter or simulate an upgrade with CPU, GPU, and RAM overrides. Leave the RAM override blank to use detected RAM. You can also specify dedicated video memory and DirectX support for an overridden GPU. Select **Rescan** to refresh detection or **Reset overrides** to clear simulated values.

## Performance preferences

Choose **Settings** > **Performance preferences** to save a resolution and target FPS in this browser. The defaults are 1080p and 60 FPS. Changing resolution on a game page updates the saved resolution. Each game page starts at 60 FPS and changes to its target apply only to that page. Game cards use the highest preset that reaches the target or the fastest available preset when none reaches it.

The saved target guides game cards, library analysis, PC comparisons, and Discover. **My Library** and **Wishlist** show all saved games until you apply a filter. **Discover** starts with the target as a minimum FPS filter.

## Discover games for your PC

| Mode | How it works |
| --- | --- |
| **For You** | Opens by default when you have saved games. Recommendations draw from both My Library and Wishlist, counting each game once. |
| **Similar Games** | Pick a saved title or search the catalog for a game to match. |
| **Browse All** | Opens by default with an empty collection. Search the catalog, including games you already saved. |

Choose **Minimum** or **Recommended** requirements for your selected PC. Open **More filters** to change the resolution, graphics preset (default **High**), or minimum FPS. Select **Find games** to apply your choices. These changes apply only to Discover.

![For You recommendations filtered to 1080p Medium and a minimum of 60 FPS](docs/screenshots/discover.png)

<details>
<summary>See Similar Games and Browse All</summary>

![Similar Games recommendations for Clair Obscur: Expedition 33](docs/screenshots/similar-games.png)

![Browse All with resolution, graphics preset, and minimum FPS filters expanded](docs/screenshots/browse-all.png)

</details>

Personalized cards explain the connection to a game you picked or saved. Choose **More like this** to explore a suggestion, **Add to wishlist** to save it, or **Not interested** to hide it from both recommendation modes. **Restore hidden games** clears all dismissals on this PC. Choose **Find more games** to continue through the ranked list.

Matching runs locally using a bundled snapshot of Steam metadata. It prioritizes distinctive shared gameplay tags and genres, then considers the developer and review counts. Saved and hidden games are excluded. The app checks available requirements, including cached Steam requirements when available, and favors recommended hardware matches and games reaching your target within each page. **Genre** narrows personalized results.

The bundled index covers 14,401 catalog games. Saved games without metadata cannot contribute to similarity. Catalog updates may introduce new titles outside the index. To rebuild it, pass the downloaded FronkonGames CSV path to `scripts/build_recommendations.py`. The app needs no account or external AI service for recommendations.

In **Browse All**, each request checks up to 120 titles and returns up to 12 matches. Continue to check more titles even if the first batch is empty.

**Partial data** means all listed checks for the selected tier pass, but requirements may be missing. Discover uses catalog FPS estimates. Clear **Minimum FPS** to include games without estimates, especially for laptop GPUs. Open a game to see its full results, which may include additional sources.

## My Library and Wishlist

**My Library** and **Wishlist** are separate collections saved on this PC. A game can appear in both. Open either collection to see compatibility and FPS at your preferred resolution for the active setup. Select a game to see its full results.

![My Library with seven saved games, compatibility filters, and estimated FPS on game cards](docs/screenshots/my-library.png)

![Wishlist with three games, Move to library buttons, and PC comparison controls](docs/screenshots/wishlist.png)

Choose **Move to library** on a wishlist entry to save it in My Library and remove it from Wishlist. To keep it in both, open the game and choose **Add to library** instead.

### Library Performance Dashboard

Open **My Library** and expand **Library performance** above the search field. The dashboard checks your entire library against the active PC, even when the game list is filtered. The header shows the resolution and FPS target used for the check.

The dashboard reports how many games meet minimum requirements and what percentage of games with FPS data reach your target. The colored bar covers the full library. For example, if six games reach 60 FPS, one falls short, and three have no estimates, the dashboard reports **86%** (6 of 7) and the bar includes all ten games.

| Select a count | Games shown |
| --- | --- |
| **At or above target** | The fastest available preset reaches your target at the selected resolution. |
| **Below target** | Even the fastest available preset falls short. |
| **No FPS data** | No measured or estimated FPS is available at this resolution. These games are excluded from the percentage. |
| **Needs disk space** | The selected drive has less free space than the game requires. This separate check can overlap any FPS group. |

For an FPS range, the dashboard uses the lower end. Selecting a count replaces the current search and filters. Select it again or choose **Clear filters** to see the full library.

![Library performance showing six of seven games reaching 60 FPS at 1080p](docs/screenshots/library-performance.png)

<details>
<summary>See the dashboard on mobile</summary>

![Library performance counts and filters on a narrow screen](docs/screenshots/library-performance-mobile.png)

</details>

The dashboard adapts to narrow screens and uses the same motion settings as Discover. Enable reduced motion in your system settings to minimize transitions.

### Find a saved game

- Search by title or select a compatibility verdict. On desktop, the counts show how many games match each verdict. Select **List view** to switch between cards and a compact list.
- Open **More filters** to check free disk space or set a minimum FPS. **Clear filters** restores the full collection.

- Cards show **RUNS**, **PLAYABLE**, **NEEDS SPACE**, or **BELOW MIN**. **NEEDS SPACE** means storage is the only known minimum failure. Other checks can still be unverified. The **≈** symbol marks an FPS estimate. **PARTIAL DATA**, **UNVERIFIED**, and **UNAVAILABLE** identify incomplete requirements, unresolved checks, and missing data.
- Remove a game with its card's **×** button or **Remove from library** on the game page. Saved games persist in the local database. **Recent searches** stays in the browser and has its own remove controls.
- Sort by recently saved, title, or highest FPS at your preferred resolution. FPS filters and sorting use the fastest available preset and the lower end of any range. The disk space filter compares the selected drive's free space with the listed minimum space.

### Import installed Steam games

In **My Library**, select **Import from Steam**, then **Scan Steam libraries**, select the titles you want, and add them to your library. The scan reads installation manifests on this PC and works offline. Some installed Steam apps may have no compatibility data.

## Saved PC profiles and upgrade comparisons

In **My PC**, save your hardware settings, then enter a name under **Saved PC profiles** and select **Save current profile**. Save your original setup before changing overrides, then save another profile for a planned upgrade. Profiles persist in the local database and retain their captured CPU, GPU, RAM, Windows details, and disk space.

You can rename or delete a profile. **Load overrides** applies its CPU, GPU, RAM override, and drive settings to this PC. The app uses this PC’s Windows details and falls back to detected RAM if the profile was saved without a RAM override. Comparisons use the saved snapshot.

Open **My Library** or **Wishlist** and select **Compare PCs**. Choose a **Baseline**, a **Candidate**, and a resolution. Select **Compare library** or **Compare wishlist** to check the games in that collection. Use the game tabs or the previous and next arrows to see minimum and recommended verdicts and Low, Medium, High, and Ultra FPS side by side. Check the FPS source and benchmark CPU labels when interpreting a difference. Expand **Snapshot details** to see when each profile was saved, its Windows version, and its captured free space.

![PC profile comparison with horizontal game tabs, separate hardware cards, and compatibility and FPS results](docs/screenshots/profile-comparison.png)

<details>
<summary>See the comparison on mobile</summary>

![Mobile profile comparison with scrollable game tabs and a horizontally scrollable results table](docs/screenshots/profile-comparison-mobile.png)

</details>

![Saved PC profiles with laptop and desktop profiles and their available actions](docs/screenshots/pc-profiles.png)

### Gaming laptop profiles

In **My PC → Saved PC profiles → Add a gaming laptop**, choose **Notebookcheck · Online**, enter a model such as **MSI Cyborg 15 A13VF**, and select **Search laptops**. Open a result to confirm its CPU and GPU, adjust installed RAM and Windows if needed, and select **Create laptop profile**. Enter the free space on the planned install drive if you know it.

Select **Use for game checks** on the saved laptop to use its complete snapshot throughout Games, My Library, and Wishlist. **Use this PC** returns to the host's saved hardware settings. Rescanning does not replace an active laptop. Deleting the active laptop returns checks to this PC. Laptop profiles also work in side-by-side comparisons, and saving the current profile while a laptop is active preserves its laptop metadata.

Online search uses [Notebookcheck's public laptop catalog](https://www.notebookcheck.net/Laptop-Search.8223.0.html), with **no account or API key**. Coverage is limited to its listings, and a listed configuration may differ from your regional SKU or upgraded hardware. The review shows the source link and retrieval time. Search results and loaded specs are cached locally; previously retrieved data remains available offline or during an outage and is labeled accordingly. Saved profiles keep their own copy. This is a public website integration, so upstream layout changes or access restrictions can temporarily interrupt live search.

**Starter catalog · Offline** includes six manufacturer-verified ASUS, Lenovo, and MSI configurations. The app matches mobile GPUs by model and leaves unknown capabilities unverified. Saved profiles include the GPU power limit when the source lists one. See the [catalog maintenance guide](docs/laptop-catalog.md) for provider and catalog details.

## Search shortcuts

Press **/** to focus search, type a title, then use **↑ / ↓** and **Enter** to open a suggestion. **Escape** closes the suggestions. The layout adapts to smaller screens and respects the system’s reduced-motion preference.

<details>
<summary>See the Hades search suggestions</summary>

![Search suggestions for Hades and Hades II](docs/screenshots/search.png)

</details>

## How to read your results

The Hades II detail page shows the overall result, the minimum and recommended verdicts, and a component-by-component comparison. The source link next to the game title takes you to the requirements provider.

![Hades II meeting recommended requirements with an estimated 61 FPS at 1080p Ultra](docs/screenshots/game-results.png)

**Requirements** compares your PC with the game's minimum and recommended specs for CPU, GPU, RAM, OS, and storage. GPU checks include listed video memory. For requirements such as **Quad Core 2.4 GHz**, the app checks physical core count and clock speed. When detected values are missing, it can use imported laptop specs or published values for the six starter CPUs. A listed maximum clock is a peak rating.

**Storage** compares required space with free space on the selected drive. For example, 150 GB free passes a 60 GB requirement even when the listing says **60 SSD GB**. Drive type does not affect the verdict. Missing capacity or free space leaves the check unverified.

Standalone graphics API and additional notes fields are excluded from the verdict.

- **Meets** means your hardware passed that check. **Below** points to a requirement your hardware falls short of.
- **Matches available requirements** means all listed checks passed for a game with partial catalog data.
- **Unable to verify** means the scan or the available reference data left a check unresolved. See the row for details. An **Approximate** label identifies a comparison based on benchmark scores for different hardware models.

**Expected FPS** shows average frames per second (FPS) for Low, Medium, High, and Ultra at the selected resolution. **Measured** results come from a matching GPU benchmark. A visible CPU label distinguishes matching CPUs, different CPUs, and unknown CPU matches; a different CPU can materially change your FPS. **Estimated** results come from a reference value or forecast. **Unavailable** means the app has no usable result for that combination. Expand a source to see its benchmark settings or estimate details, including 1% low FPS when available.

![Hades II at 1080p with estimates from 117 FPS on Low to 61 FPS on Ultra and a 60 FPS target](docs/screenshots/expected-fps.png)

The app uses matching GPU measurements first, then available online forecasts or bundled reference estimates. Laptop profiles use their mobile GPU identity. If the panel offers **Retry FPS lookup**, select it to check the current resolution again.

Select **Compare presets** in the game summary to jump to **Expected FPS**. Choose **30**, **60**, **120**, or **144** for a quick target, or enter your own.

The on-screen guide marks 60 FPS or higher as **smooth**, 30–59 FPS as **playable**, and under 30 FPS as **choppy**. **Target FPS** defaults to 60 and accepts any whole number from 1 to 500. The graph marker and preset recommendation follow that target at the selected resolution, using the lower end of FPS ranges. The browser remembers the resolution across games. Actual FPS can vary with game settings and system conditions.

## Offline mode and local data

Run `.\CanIRunIt.exe -Offline` or `.\launch.ps1 -Offline` from PowerShell to use bundled and previously cached data. You can still scan your hardware, search the bundled catalog, and view checks and FPS results covered by local data. Uncached Steam lookups and charts, online refreshes, and Groq explanations require online mode.

Add `-NoBrowser` to either command to skip opening the browser automatically. The local database is stored at `%LOCALAPPDATA%\CanIRunIt\app.sqlite3`. Set `CANIRUNIT_DATA_DIR` before launching to use a different folder.

<details>
<summary>See data sources and service status in Settings</summary>

![Settings with performance preferences, data sources, and app services](docs/screenshots/settings.png)

</details>

## Optional AI explanation

With a Groq API key, select **Explain results** on a game page for a compatibility summary, an AI-estimated FPS grid, and a suggested starting preset when available. The grid covers Low, Medium, High, and Ultra at 1080p, 1440p, and 4K. Groq estimates average FPS using the game, your selected hardware, and compatibility details. The app's FPS data and publisher frame-rate targets are excluded from the request. Estimates assume native resolution with ray tracing, upscaling, and frame generation off. The API key stays on the server.

![Hades II AI explanation with estimated FPS ranges by preset and resolution](docs/screenshots/ai-explanation.png)

The **Hades II** example shows how AI estimates can differ from the main FPS chart. At 1080p Ultra, the chart estimates 61 FPS while the AI suggests 25–40 FPS. Both are estimates.

Create a `.env` file next to `launch.ps1` using [.env.example](.env.example) as a template. Replace the placeholder with your key:

```dotenv
GROQ_API_KEY=your_groq_key_here
```

Restart the app in online mode. The launcher and direct Uvicorn starts both read the project's `.env`. A `GROQ_API_KEY` set in the server environment takes precedence. [Groq setup](https://console.groq.com/docs/quickstart)

## Data sources and attribution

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
