# Can I Run It?

Check whether your Windows PC meets a game's minimum and recommended requirements, and see what frame rates to expect at different graphics settings when performance data is available. The app runs on your PC and opens in your browser. You can check your current setup or try a different CPU, GPU or RAM capacity before upgrading.

![Games screen with title search, the selected PC summary, recent searches, and Steam charts](docs/screenshots/games.png)

## Get started on Windows

On a fresh checkout, install 64-bit Python 3.13 on Windows 11 x64. Open PowerShell in the project folder and run:

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\scripts\build-windows-launcher.ps1
```

The build script uses the Windows .NET Framework C# compiler to create **CanIRunIt.exe** in the project folder. The executable includes the [app's lightning icon](scripts/CanIRunIt.ico) and uses the project's `.venv` and `launch.ps1`.

Double-click **CanIRunIt.exe** to open the app in your default browser. You can create a desktop shortcut that points to the executable in the project folder. Keep the launcher window open while you use the app and press **Ctrl+C** there to stop it.

You can also run `.\launch.ps1` to start the app at [127.0.0.1:8000](http://127.0.0.1:8000).

If PowerShell blocks the launcher script, start the server directly and open the address above:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## Check your first game

1. Open **My PC** to confirm the detected hardware and choose the drive where you plan to install the game. Click **Save hardware** after making changes.
2. Open **Games** and search for a title such as **Portal 2**. If your game is missing from the catalog search, paste its Steam store link and click **Search**.
3. Open the game and read the **Minimum** and **Recommended** verdicts. The **Requirements** table shows which parts meet each tier and which need a closer look.
4. Under **Expected FPS**, select **1080p**, **1440p**, or **4K** and compare the graphics presets.
5. Select **Add to library** to keep the game in **My Library** for later.

<details>
<summary>See the My PC screen</summary>

![My PC screen with the setup used for game checks, detected hardware, and install drive selection](docs/screenshots/my-pc.png)

</details>

## What you can do in the app

| Where | What you can do and see |
| --- | --- |
| **Games** | Search the catalog by title or look up a Steam store link. Reopen games from **Recent searches**, or browse **Top new releases on Steam** and **Most played on Steam** when chart data is available. Recent searches are saved in your browser. |
| **My Library** | Reopen games you saved with **Add to library** on the game page. See each game's compatibility verdict and 1080p FPS when available for your current hardware settings. Saved games are kept in the app's local database. Cards distinguish partial requirements, unverified hardware, and unavailable data. |
| **My PC** | See your processor, graphics adapters and dedicated video memory, installed RAM, Windows version, and the free space and type of each detected drive. Pick the GPU and install drive to evaluate, or enter CPU, GPU and RAM overrides to try a potential upgrade. Leave the RAM override blank to use detected system memory. For a GPU override, enter dedicated VRAM to check video memory requirements. Use **Rescan** to read the current hardware again and **Reset overrides** to clear CPU, GPU and RAM overrides. |
| **Game page** | Compare your setup with the game's requirements component by component. Expand the source text to see the original requirements. Use **Change hardware** to edit the setup and return to the game. |
| **Settings** | See which data sources are available and when saved data was updated. Use **Refresh data** online to update the game catalog, FPS benchmarks, and online hardware rankings. If a source fails to refresh, the app keeps its last usable data. Settings also shows the network mode and whether Groq is configured. |

The app scans the Windows PC running the server. Automatic GPU selection starts with the adapter that has the most dedicated video memory. You can choose a different adapter in **My PC**, which is useful if your system has both integrated and dedicated graphics.

## My Library

Save a game from its results page using **Add to library**. The bookmark button changes to **Remove from library**, with a brief animation and confirmation message. Open **My Library** from the navigation to see your saved games together.

![My Library with compatibility, disk-space and FPS filters, sorting, and saved game cards](docs/screenshots/my-library.png)

- Open any card to revisit its full requirements and FPS results using your current hardware settings.
- Cards show **RUNS**, **PLAYABLE**, or **BELOW MIN**; available FPS values are for 1080p, with **≈** identifying estimates. **PARTIAL DATA**, **UNVERIFIED**, and **UNAVAILABLE** distinguish incomplete requirements from unresolved checks and missing data.
- Remove a game with its card's **×** button or **Remove from library** on the game page. An empty library offers **Browse games** to get started again.
- Saved games persist in the local database across browser sessions. **Recent searches** is a separate, browser-local history with its own remove controls.
- Filter your library by compatibility, available disk space, or minimum 1080p FPS. Sort by recently saved, title, or highest 1080p FPS. FPS filters and sorting use the fastest available preset and the lower end of any range. The disk space filter compares the selected drive's free space with the listed minimum space.
- To bring in installed Steam titles, choose **Scan Steam libraries**, select the titles you want, and add them to your library. The scan reads installation manifests on this PC and works offline. Some installed Steam apps may have no compatibility data.

Artwork falls back to a bookmark when a poster cannot load. Loading placeholders, keyboard focus handling, and a retry action keep the library usable while data loads or a request fails.

## Saved PC profiles and upgrade comparisons

In **My PC**, save your hardware settings, then enter a name under **Saved PC profiles** and select **Save current profile**. Save your original setup before changing overrides, then save another profile for a planned upgrade. Profiles persist in the local database and retain their captured CPU, GPU, RAM, Windows details, and disk space.

You can rename or delete profiles, or select **Load overrides** to restore their CPU, GPU, RAM override, and drive settings on this PC. When no RAM override was saved, loading uses detected RAM. Windows details still come from this PC; it does not change the stored snapshot.

In **My Library**, select two profiles under **Compare PC profiles**, choose a resolution, and select **Compare library**. Select a game in the horizontal tabs, or use the previous and next arrows. Each saved game shows minimum and recommended compatibility and Low, Medium, High, and Ultra FPS side by side. Measured and estimated results retain their source labels, CPU-match information, ranges, and model caps. Missing data stays unavailable. Expand **Snapshot details** for the saved date, Windows version, and captured free space. Use the Left and Right arrow keys, Home, or End while focused on a game tab. Loading skeletons appear while results arrive, and game changes use a subtle transition that respects reduced-motion settings. FPS from different sources or benchmark CPUs can vary independently of the hardware change.

![PC profile comparison with horizontal game tabs, separate hardware cards, and compatibility and FPS results](docs/screenshots/profile-comparison.png)

<details>
<summary>See the comparison on mobile</summary>

![Mobile profile comparison with scrollable game tabs and a horizontally scrollable results table](docs/screenshots/profile-comparison-mobile.png)

</details>

![Saved PC profiles with laptop and desktop profiles and their available actions](docs/screenshots/pc-profiles.png)

In **My PC → Saved PC profiles → Add a gaming laptop**, choose **Online catalog · Notebookcheck**, enter a model such as **MSI Cyborg 15 A13VF**, and select **Search laptops**. Select a result to load its specifications, confirm the listed CPU/GPU configuration, adjust installed RAM and Windows if needed, and select **Create laptop profile**. Available install space is optional and stays unknown when blank; advertised SSD capacity is not free space.

Select **Use for game checks** on the saved laptop to use its complete snapshot throughout Games and My Library. **Use this PC** returns to the host's saved hardware settings. Rescanning does not replace an active laptop. Deleting the active laptop returns checks to this PC. Laptop profiles also work in side-by-side comparisons, and saving the current profile while a laptop is active preserves its laptop metadata.

Online search uses [Notebookcheck's public laptop catalog](https://www.notebookcheck.net/Laptop-Search.8223.0.html), with **no account or API key**. Coverage is limited to its listings, and a listed configuration may differ from your regional SKU or upgraded hardware. The review shows the source link and retrieval time. Search results and loaded specs are cached locally; previously retrieved data remains available offline or during an outage and is labeled accordingly. Saved profiles keep their own copy. This is a public website integration, so upstream layout changes or access restrictions can temporarily interrupt live search.

**Starter catalog - Offline** remains available with six manufacturer-verified ASUS, Lenovo and MSI configurations. Mobile GPUs remain distinct from desktop GPUs; unknown capabilities stay unverified and desktop-only FPS estimates are not substituted. GPU power limits are retained when documented, but do not imply that a benchmark was measured at the same power. See [catalog maintenance](docs/laptop-catalog.md) for the online provider and offline catalog details.

## Search and interface

Press **/** to focus search, type a title, then use **↑ / ↓** and **Enter** to open a suggestion. **Escape** closes the suggestions. Pasting a Steam store link displays a detected-link badge and changes the action to **Check this game**.

![Search suggestions for Cyberpunk with game artwork and keyboard-accessible results](docs/screenshots/search.png)

The empty search field cycles through the default hint, game names, and a Steam-link hint with the same gradual typing and erasing animation. Animation pauses while the field is focused or contains text, and the default hint no longer flashes between game names.

The dark interface includes artwork-backed game pages, hover lighting on game cards, animated navigation and page transitions, loading skeletons, and gradual verdict, number, and FPS-bar reveals. Layouts adapt to smaller screens, and animations respect the system's reduced-motion preference.

<details>
<summary>See data sources and service status in Settings</summary>

![Settings showing data-source status, refresh controls, network mode, and Groq availability](docs/screenshots/settings.png)

</details>

## How to read your results

The results page shows the selected setup alongside the game's minimum and recommended requirements. The screenshots below use It Takes Two, a Ryzen 5 5600, and a GeForce GTX 1660 SUPER.

![Current It Takes Two results page with the Ryzen 5 5600 and GTX 1660 SUPER setup](docs/screenshots/game-results.png)

**Requirements** compares your PC with the game's minimum and recommended specs for CPU, GPU, RAM, OS, and storage. GPU checks include listed video memory, and storage checks use the install drive you selected. Graphics APIs and additional notes are outside the compatibility verdict.

- **Meets** means your hardware passed that check. **Below** points to a requirement your hardware falls short of.
- **Matches available requirements** means all listed checks passed for a game with partial catalog data.
- **Unable to verify** means the scan or the available reference data left a check unresolved. See the row for details. An **Approximate** label identifies a comparison based on benchmark scores for different hardware models.

**Expected FPS** shows average frames per second (FPS) for Low, Medium, High, and Ultra at the selected resolution. **Measured** results come from a matching GPU benchmark. A visible CPU label distinguishes matching CPUs, different CPUs, and unknown CPU matches; a different CPU can materially change your FPS. **Estimated** results come from a reference value or forecast. **Unavailable** means the app has no usable result for that combination. Expand a source to see its benchmark settings or estimate details, including 1% low FPS when available.

![It Takes Two at 1080p with estimated FPS by graphics preset and a target FPS marker](docs/screenshots/expected-fps.png)

Online forecasts use the selected profile's GPU and CPU when the provider can match both models. Laptop profiles use their mobile GPU identity. Provider requests allow for slow responses and retry once after a connection timeout. If a lookup still fails, select **Retry FPS lookup** to request fresh results for the current resolution.

The on-screen guide marks 60 FPS or higher as **smooth**, 30–59 FPS as **playable**, and under 30 FPS as **choppy**. **Target FPS** defaults to 60 and accepts any whole number from 1 to 500. The graph marker and preset recommendation follow that target at the selected resolution, using the lower end of FPS ranges. The browser remembers the target across games. Actual FPS can vary with game settings and system conditions.

## Offline mode and local data

Run `.\CanIRunIt.exe -Offline` or `.\launch.ps1 -Offline` from PowerShell to use bundled and previously cached data. You can still scan your hardware, search the bundled catalog, and view checks and FPS results covered by local data. Uncached Steam lookups and charts, online refreshes, and Groq explanations require online mode.

Add `-NoBrowser` to either command to skip opening the browser automatically. The local database is stored at `%LOCALAPPDATA%\CanIRunIt\app.sqlite3`. Set `CANIRUNIT_DATA_DIR` before launching to use a different folder.

## Optional AI explanation

With a Groq API key, select **Explain results** on a game page for a compatibility summary, an AI-estimated FPS grid, and a suggested starting preset when available. The grid covers Low, Medium, High, and Ultra at 1080p, 1440p, and 4K. Groq estimates average FPS using the game, your selected hardware, and compatibility details. The app's FPS data and publisher frame-rate targets are excluded from the request. Estimates assume native resolution with ray tracing, upscaling, and frame generation off. The API key stays on the server.

![Current AI explanation for It Takes Two with a suggested 1080p High starting preset and FPS ranges by resolution](docs/screenshots/ai-explanation.png)

Screenshots were refreshed on 4 December 2026 using the running app and its saved profiles. Results depend on the selected hardware and available data.

Create a `.env` file next to `launch.ps1` using [.env.example](.env.example) as a template. Replace the placeholder with your key:

```dotenv
GROQ_API_KEY=your_groq_key_here
```

Restart the app in online mode. The launcher and direct Uvicorn starts both read the project's `.env`. A `GROQ_API_KEY` set in the server environment takes precedence. [Groq setup](https://console.groq.com/docs/quickstart)

## Data sources and attribution

| Source | Usage |
| --- | --- |
| [PCGameBenchmarks](https://huggingface.co/datasets/pcgamebenchmarks/pc-game-system-requirements-fps) | Bundled game catalog, GPU scores, and 1080p High reference estimates from the 2026-11-01 snapshot (revision `d3f7aef`). Other presets and resolutions for matching reference GPUs use the [published scaling methodology](https://pcgamebenchmarks.com/methodology). A cap marker or range shows the effect of a capped reference value. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0) |
| [Steam Store](https://store.steampowered.com/) | Publisher-supplied requirements fetched on demand and cached for seven days. Steam charts supply new releases and most-played games. |
| [Riot Games](https://support.riotgames.com/en-us/league-of-legends/performance/minimum-and-recommended-system-requirements-league-of-legends) | Publisher requirements and graphics targets for League of Legends. |
| [Open GPU Benchmarks](https://opengpubenchmarks.com/license/) | Bundled FPS measurements from release `1.20.0.0` (commit `e054676c28ab`, generated 2026-11-22). [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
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
