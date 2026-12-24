import asyncio
import json
import math
import re
import sys
import time
from urllib.parse import urlsplit

import httpx

from .compatibility import (
    GIB, bundled_tier, cpu_identity, device_requirement, gpu_identity, model_options, parse, resolve_requirement_identity, same_vram, slug,
)
from .offline_data import cpu_rendering_scores, publisher_requirements, reference_scores
from .storage import CATALOG_SOURCE

STEAM = "https://store.steampowered.com"
STEAM_CHART = STEAM + "/charts/mostplayed"
STEAM_HEADER = r"(?:[a-f0-9]{40}/)?header(?:_alt_assets_[0-9]+)?\.jpg(?:\?t=[0-9]+)?"
FPSHQ = "https://fpshq.com/api/v1"
BENCHMARK = "https://opengpubenchmarks.com"
CATALOG_DOWNLOAD = CATALOG_SOURCE + "/resolve/main/games.csv"
PRESETS = ("Low", "Medium", "High", "Ultra")
HOUR = 3600
DAY = 24 * HOUR


class ProviderError(Exception):
    pass


def steam_id(url):
    parts = urlsplit(url.strip())
    if parts.scheme not in {"https", "http"} or parts.netloc.lower() != "store.steampowered.com":
        raise ValueError("Enter a Steam store game URL.")
    match = re.fullmatch(r"/app/([1-9][0-9]{0,9})(?:/[^/]*)?/?", parts.path)
    if not match or int(match[1]) > 2**32 - 1:
        raise ValueError("The Steam URL needs a valid game App ID.")
    return match[1]


def num(value):
    if type(value) is int:
        return value if 0 < value <= sys.float_info.max else None
    return value if type(value) is float and math.isfinite(value) and value > 0 else None


def source_url(value, host, fallback):
    if isinstance(value, str):
        try:
            url = urlsplit(value)
            if url.scheme == "https" and url.netloc.lower() == host:
                return value
        except ValueError:
            pass
    return fallback


def steam_payload(raw, identifier):
    if not isinstance(raw, dict):
        raise ProviderError("Steam returned an unexpected response.")
    wrapper = raw.get(identifier)
    if not isinstance(wrapper, dict) or wrapper.get("success") is not True:
        raise ProviderError("Steam did not return a public listing for this App ID.")
    data = wrapper.get("data")
    if not isinstance(data, dict) or str(data.get("steam_appid")) != identifier:
        raise ProviderError("Steam returned an unexpected game.")
    if data.get("type") != "game":
        raise ProviderError("That Steam listing is not a game.")
    req = data.get("pc_requirements")
    req = req if isinstance(req, dict) else {}
    tiers = {key: parse(req.get(key) if isinstance(req.get(key), str) else "") for key in ("minimum", "recommended")}
    name = data.get("name")
    if not isinstance(name, str) or not name.strip():
        raise ProviderError("Steam returned an incomplete game listing.")
    result = {"name": name, "tiers": tiers, "header_art": None}
    header = data.get("header_image")
    if isinstance(header, str):
        prefix = rf"https://shared\.(?:akamai|fastly)\.steamstatic\.com/store_item_assets/steam/apps/{identifier}/"
        match = re.fullmatch(prefix + "(" + STEAM_HEADER + ")", header)
        if match:
            result["header_art"] = match[1]
    return result


def benchmark_payload(raw):
    if not isinstance(raw, dict) or not isinstance(raw.get("records"), list) or not raw["records"]:
        raise ProviderError("Benchmark snapshot was incomplete.")
    metadata = raw.get("metadata")
    if not isinstance(metadata, dict) or metadata.get("synthetic_data") is not False:
        raise ProviderError("Benchmark snapshot did not identify published measurements.")
    return raw


def _bench_title(title):
    return slug(re.sub(r"\s+(?:\(built-in benchmark\)|benchmark tool)$", "", title, flags=re.I))


def measured_rows(data, game, gpu, resolution, cpu):
    wanted = gpu_identity(gpu.get("name"))
    if not wanted:
        return {}
    title = _bench_title(game["name"])
    cpu_model = cpu_identity(cpu)
    expected_form = {"desktop": "desktop", "mobile": "laptop", "integrated": "integrated"}[wanted[1]]
    matches = {}
    for row in data.get("records", []):
        if not isinstance(row, dict) or row.get("synthetic") is not False:
            continue
        if row.get("os") != "windows" or row.get("resolution") != resolution or row.get("game_type") != "game":
            continue
        upscaling = row.get("upscaling")
        metrics = row.get("metrics")
        if metrics is None:
            metrics = {}
        if not isinstance(metrics, dict):
            continue
        if upscaling not in ("", "native", "Native", "off", "Off") or metrics.get("preset_upscaling") or row.get("frame_generation") is not False:
            continue
        if row.get("ray_tracing") or row.get("preset_ray_tracing"):
            continue
        game_name, gpu_name, form = (row.get(key) for key in ("game", "gpu_name", "form_factor"))
        if not all(isinstance(value, str) for value in (game_name, gpu_name, form)):
            continue
        if _bench_title(game_name) != title:
            continue
        if game.get("year") and row.get("game_year") and str(game["year"]) != str(row["game_year"]):
            continue
        if form.casefold() != expected_form or gpu_identity(gpu_name) != wanted:
            continue
        vram_gb = num(row.get("vram_gb"))
        if expected_form != "integrated" and (not vram_gb or not same_vram(gpu.get("vram"), vram_gb * GIB)):
            continue
        preset, avg = row.get("graphics_preset"), num(row.get("avg_fps"))
        if preset not in PRESETS or avg is None:
            continue
        benchmark_cpu = row.get("cpu") if isinstance(row.get("cpu"), str) else None
        details = [gpu_name, benchmark_cpu, row.get("memory_type")]
        if num(row.get("memory_gb")):
            details.append(f'{row["memory_gb"]} GB RAM')
        details.extend([row.get("os_detail") or "Windows", "Native", "Frame generation off"])
        date = row.get("date")
        rank = (bool(cpu_model and cpu_model == cpu_identity(benchmark_cpu)),
                row.get("source") == "official", date if isinstance(date, str) else "")
        if preset not in matches or rank > matches[preset][0]:
            matches[preset] = (rank, {"status": "measured", "fps": avg, "low": num(row.get("p1_low")),
                                     "cpu_match": cpu_model == cpu_identity(benchmark_cpu) if cpu_model and cpu_identity(benchmark_cpu) else None,
                                     "source": "Open GPU Benchmarks", "url": BENCHMARK + "/benchmarks/",
                                     "details": " · ".join(item for item in details if isinstance(item, str) and item)})
    return {preset: result for preset, (_, result) in matches.items()}


REFERENCE_VRAM = {"gtx_1650": 4, "gtx_1660_super": 6, "rtx_3060": 12, "rx_7600": 8, "rtx_4060": 8,
                  "rtx_5060": 8, "rtx_4070": 12, "rx_7800_xt": 16, "rtx_5070": 12, "rtx_4090": 24}
PRESET_FACTORS = {"Low": 1.25, "Medium": 1.0, "High": 0.8, "Ultra": 0.65}
RESOLUTION_FACTORS = {"1080p": 1.0, "1440p": 0.72, "4K": 0.39}
MODEL_METHODOLOGY = "https://pcgamebenchmarks.com/methodology"


def csv_fps(row, gpu, resolution="1080p", preset="High"):
    identity = gpu_identity(gpu.get("name"))
    if not identity:
        return None
    model, form = identity
    column = model.replace(" ", "_")
    if form == "mobile" or (form == "desktop" and not same_vram(gpu.get("vram"), REFERENCE_VRAM.get(column, -1) * GIB)):
        return None
    raw = (row or {}).get(f"fps_1080p_high_{column}")
    try:
        average = num(float(raw))
    except (ValueError, TypeError):
        return None
    if not average:
        return None
    try:
        engine_cap = num(float(row.get("engine_fps_cap") or 0))
    except (ValueError, TypeError):
        engine_cap = None
    cap = min(engine_cap or 360, 360)
    factor = PRESET_FACTORS[preset] / PRESET_FACTORS["High"] * RESOLUTION_FACTORS[resolution]
    estimate = min(cap, round(average * factor))
    details = "Reference GPU estimate. Actual FPS depends on the CPU, game scene and settings."
    result = {"status": "estimated", "fps": estimate, "source": "PCGameBenchmarks",
              "url": source_url(row.get("page_url"), "pcgamebenchmarks.com", CATALOG_SOURCE),
              "details": details}
    if (resolution, preset) != ("1080p", "High"):
        result.update(url=MODEL_METHODOLOGY,
                      details=details + " Scaled from 1080p High using PCGameBenchmarks’ preset and resolution factors.")
    if average >= cap and estimate < cap:
        result["range"] = [estimate, cap]
        result["details"] += " Range reflects uncertainty from the capped model input."
    elif estimate >= cap:
        result["cap"] = True
        result["details"] += " Reached the model or game FPS cap."
    return result


def _items(raw, kind):
    if isinstance(raw, dict):
        raw = raw.get(kind) or raw.get("results") or raw.get("items") or raw.get("data")
        if isinstance(raw, dict):
            raw = raw.get(kind) or raw.get("results") or raw.get("items")
    return raw if isinstance(raw, list) else []


def _item_name(item):
    value = item.get("name") or item.get("title") or item.get("model")
    return value if isinstance(value, str) else ""


def _rankings(hardware):
    output = {"cpu": {}, "gpu": {}}
    for kind in output:
        for item in hardware.get(kind, []):
            if not isinstance(item, dict):
                continue
            name = _item_name(item)
            identity = cpu_identity(name) if kind == "cpu" else gpu_identity(name)
            score = num(item.get("gaming_score" if kind == "cpu" else "bench_score"))
            if identity and score:
                memory = num(item.get("vram_gb") or item.get("memory_gb") or item.get("memory"))
                output[kind].setdefault(identity, []).append({"score": score, "vram": memory * GIB if memory else None})
    return output


def _matching_slug(items, matches):
    slugs = {item["slug"] for item in items if isinstance(item, dict) and matches(item)
             and isinstance(item.get("slug"), str) and re.fullmatch(r"[a-z0-9][a-z0-9-]{0,119}", item["slug"])}
    return next(iter(slugs)) if len(slugs) == 1 else None


class Providers:
    def __init__(self, storage, client, benchmark_snapshot):
        self.storage = storage
        self.client = client
        self.benchmark_snapshot = benchmark_snapshot

    async def get(self, url, params=None):
        try:
            if url.startswith(FPSHQ + "/"):
                # Hardware searches and uncached forecasts can take over 15 seconds.
                timeout = httpx.Timeout(25, connect=5)
                try:
                    response = await self.client.get(url, params=params, timeout=timeout)
                except (httpx.TimeoutException, httpx.ConnectError):
                    response = await self.client.get(url, params=params, timeout=timeout)
            else:
                response = await self.client.get(url, params=params)
            response.raise_for_status()
            return response.json()
        except (httpx.HTTPError, ValueError) as error:
            raise ProviderError("The data provider is unavailable.") from error

    async def cached(self, namespace, key, ttl, loader, *, required_field=None):
        saved, updated = self.storage.get(namespace, key)
        if (saved is not None and time.time() - updated < ttl
                and (required_field is None or required_field in saved)):
            return saved, updated, False
        try:
            data = await loader()
        except ProviderError:
            if saved is None:
                raise
            return saved, updated, True
        return data, self.storage.put(namespace, key, data), False

    async def _steam_chart(self, url):
        # Steam embeds the chart and its store items in the page's initial JSON state.
        response = await self.client.get(url, params={"l": "english"})
        response.raise_for_status()
        script = re.search(r'<script\s[^>]*\bid="valve-ssr-data"[^>]*>(.*?)</script>', response.text, re.DOTALL)
        if script is None:
            raise ValueError("Missing Steam chart data")
        page = json.loads(script[1])
        queries = json.loads(page["renderContext"]["queryData"])["queries"]
        charts = {}
        games = {}
        headers = {}
        for query in queries:
            key = query["queryKey"]
            data = query["state"].get("data")
            if not isinstance(key, list) or not key or not isinstance(data, dict):
                continue
            if isinstance(key[0], str) and key[0].startswith("Charts"):
                charts[key[0]] = (key[1:], data)
            elif key[0] == "StoreItem" and key[2:] == ["default_info"] and data.get("type") == 0:
                appid, name = data.get("appid"), data.get("name")
                if type(appid) is int and 0 < appid <= 2**32 - 1 and isinstance(name, str) and name.strip():
                    games[appid] = name.strip()
            elif key[0] == "StoreItem" and key[2:] == ["include_assets"] and isinstance(key[1], str):
                header = data.get("header")
                if isinstance(header, str) and re.fullmatch(STEAM_HEADER, header):
                    headers[key[1]] = header
        return charts, games, headers

    async def popular_games(self):
        async def load():
            try:
                charts, games, _ = await self._steam_chart(STEAM_CHART)
                ranks = charts["ChartsMostPlayedByConcurrent"][1]["rgRanks"]
                results = []
                seen = set()
                for row in ranks:
                    appid = row["itemKey"].get("appid")
                    players = row.get("nConcurrentInGame")
                    name = games.get(appid)
                    if (type(appid) is int and 0 < appid <= 2**32 - 1 and appid not in seen
                            and isinstance(name, str) and name.strip() and type(players) is int and players >= 0):
                        results.append({"id": str(appid), "name": name.strip(), "players": players})
                        seen.add(appid)
                if not results:
                    raise ValueError("Empty Steam chart")
                return sorted(results, key=lambda game: game["players"], reverse=True)[:10]
            except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError) as error:
                raise ProviderError("Steam recommendations are temporarily unavailable.") from error

        try:
            games, updated, stale = await self.cached("steam-charts", "most-played", 15 * 60, load)
        except ProviderError:
            return {"games": [], "updated": None, "stale": False}
        return {"games": games, "updated": updated, "stale": stale}

    async def monthly_releases(self):
        async def load():
            try:
                charts, games, headers = await self._steam_chart(STEAM + "/charts/")
                (year, month_index), chart = charts["ChartsMonthlyTopReleases"]
                # The chart key uses a zero-based month.
                if type(year) is not int or not 2004 <= year <= 9999 or type(month_index) is not int or not 0 <= month_index <= 11:
                    raise ValueError("Invalid Steam chart month")
                releases = {}
                for row in chart["top_combined_app_and_dlc_releases"]:
                    appid, tier = row.get("appid"), row.get("app_release_rank")
                    if type(appid) is int and appid in games and type(tier) is int and 1 <= tier <= 3:
                        release = {"id": str(appid), "name": games[appid], "tier": tier}
                        if f"app_{appid}" in headers:
                            release["header_art"] = headers[f"app_{appid}"]
                        releases.setdefault(appid, release)
                if not releases:
                    raise ValueError("Empty Steam monthly chart")
                return {"month": f"{year:04d}-{month_index + 1:02d}", "includes_artwork": True,
                        "games": sorted(releases.values(), key=lambda game: game["tier"])[:10]}
            except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError) as error:
                raise ProviderError("Steam monthly releases are temporarily unavailable.") from error

        try:
            data, _, stale = await self.cached("steam-charts", "monthly-releases", DAY, load,
                                              required_field="includes_artwork")
        except ProviderError:
            return {"games": [], "month": None, "stale": False}
        return {"month": data["month"], "games": data["games"], "stale": stale}

    async def steam_game(self, key):
        async def load():
            return steam_payload(await self.get(STEAM + "/api/appdetails", {"appids": key, "l": "english"}), key)

        return await self.cached("steam", key, 7 * DAY, load, required_field="header_art")

    async def steam_header(self, key):
        chart, _ = self.storage.get("steam-charts", "monthly-releases")
        if chart:
            header = next((game.get("header_art") for game in chart["games"] if game["id"] == key), None)
            if header:
                return header
        try:
            game, _, _ = await self.steam_game(key)
        except ProviderError:
            return None
        return game.get("header_art")

    async def game(self, key):
        row = self.storage.game(key)
        if key.isdigit():
            try:
                game, age, stale = await self.steam_game(key)
                enriched = {"id": key, "name": game["name"], "year": row.get("release_year") if row else None,
                            "source": "Steam", "url": STEAM + "/app/" + key, "updated": age,
                            "stale": stale, "partial": False, "row": row}
                if game.get("header_art"):
                    enriched["header_art"] = game["header_art"]
                if any(tier["text"] for tier in game["tiers"].values()) or not row:
                    return {**enriched, "tiers": game["tiers"]}
            except ProviderError:
                if not row:
                    raise
        if not row:
            raise ProviderError("This title is unavailable in the offline catalog.")
        _, updated = self.storage.get("data", "catalog")
        return self.catalog_game(key, row, updated)

    @staticmethod
    def catalog_game(key, row, updated=None):
        publisher = publisher_requirements().get(row["name"]) if not key.isdigit() else None
        if publisher:
            tiers = {name: {**tier, "fields": dict(tier["fields"])} for name, tier in publisher["tiers"].items()}
            return {**publisher, "id": key, "name": row["name"], "year": row.get("release_year"),
                    "row": row, "updated": None, "stale": False, "partial": False, "tiers": tiers}
        return {"id": key, "name": row["name"], "year": row.get("release_year"), "row": row,
                "source": "PCGameBenchmarks", "url": CATALOG_SOURCE, "updated": updated, "stale": False, "partial": True,
                "tiers": {"minimum": bundled_tier(row, "min"), "recommended": bundled_tier(row, "rec")}}

    def rankings(self):
        hardware, _ = self.storage.get("data", "rankings")
        return {**_rankings(hardware or {}), "offline": reference_scores(),
                "cpu_rendering": cpu_rendering_scores()}

    async def rankings_for(self, game, profile):
        current = self.rankings()
        work = {}
        for kind in ("cpu", "gpu"):
            actual = profile.get("cpu") if kind == "cpu" else (profile.get("gpu") or {}).get("name")
            identify = cpu_identity if kind == "cpu" else gpu_identity
            identity = identify(actual)
            if not identity:
                continue
            targets = {}
            for tier in game["tiers"].values():
                requirement = device_requirement(tier["fields"].get(kind, ""), profile)
                for option in model_options(requirement):
                    target = resolve_requirement_identity(kind, identify(option), current)
                    if target and target != identity:
                        targets[target] = None
            if not targets:
                continue
            for lookup in (identity, *targets):
                if lookup not in current[kind]:
                    term = lookup if kind == "cpu" else lookup[0] + (" laptop" if lookup[1] == "mobile" else "")
                    work[kind, lookup] = term

        async def load(kind, term):
            try:
                items = await self._search(term, kind)
            except ProviderError:
                return kind, None
            identity = cpu_identity if kind == "cpu" else gpu_identity
            mapped = _matching_slug(items, lambda item: identity(_item_name(item)) ==
                                   (cpu_identity(term) if kind == "cpu" else gpu_identity(term)))
            if not mapped:
                return kind, None
            async def hardware_details():
                raw = await self.get(f"{FPSHQ}/{kind}/{mapped}")
                value = raw.get(kind) or raw.get("data") or raw if isinstance(raw, dict) else None
                if not isinstance(value, dict) or identity(_item_name(value)) != identity(term):
                    raise ProviderError("FPSHQ returned mismatched hardware.")
                return value
            try:
                value, _, _ = await self.cached("fpshq-hardware", f"{kind}:{mapped}", 7 * DAY, hardware_details)
            except ProviderError:
                return kind, None
            return kind, value

        items = {"cpu": [], "gpu": []}
        for kind, value in await asyncio.gather(*(load(kind, term) for (kind, _), term in list(work.items())[:12])):
            if value:
                items[kind].append(value)
        for kind, values in _rankings(items).items():
            current[kind].update(values)
        return current

    async def _search(self, query, kind):
        async def load():
            response = await self.get(FPSHQ + "/search", {"q": query, "type": kind, "limit": 10})
            if not isinstance(response, dict):
                raise ProviderError("FPSHQ search response was not recognized.")
            return _items(response, kind + "s")
        items, _, _ = await self.cached("fpshq-search", f"{kind}:{query.casefold()}", 7 * DAY, load)
        return items

    async def _fps_slugs(self, game, gpu, cpu):
        identity = gpu_identity(gpu.get("name"))
        if not identity:
            return None, None, None
        game_task = self._search(game["name"], "game")
        gpu_query = identity[0] + (" laptop" if identity[1] == "mobile" else "")
        game_items, gpu_items = await asyncio.gather(game_task, self._search(gpu_query, "gpu"))
        def match_game(item):
            appid = item.get("steam_appid") or item.get("steam_app_id")
            if appid and game["id"].isdigit():
                return str(appid) == game["id"]
            if slug(game["name"]) != slug(_item_name(item)):
                return False
            return not (item.get("year") and game.get("year")) or str(item["year"]) == str(game["year"])

        def match_gpu(item):
            explicit = num(item.get("vram_gb") or item.get("memory_gb") or item.get("memory"))
            named = re.search(r"\b(\d+)\s*gb\b", _item_name(item), re.I)
            explicit = explicit or (int(named[1]) if named else None)
            return gpu_identity(_item_name(item)) == identity and (not explicit or same_vram(gpu.get("vram"), explicit * GIB))

        game_slug = _matching_slug(game_items, match_game)
        gpu_slug = _matching_slug(gpu_items, match_gpu)
        cpu_slug = None
        if game_slug and gpu_slug and cpu_identity(cpu):
            try:
                wanted_cpu = cpu_identity(cpu)
                cpu_items = await self._search(wanted_cpu, "cpu")
                cpu_slug = _matching_slug(cpu_items, lambda item: cpu_identity(_item_name(item)) == wanted_cpu)
                # Intel model searches require the separator used in the provider catalog.
                alternate = re.sub(r"\b(i[3579]) (\d)", r"\1-\2", wanted_cpu)
                if not cpu_slug and alternate != wanted_cpu:
                    cpu_slug = _matching_slug(await self._search(alternate, "cpu"),
                                              lambda item: cpu_identity(_item_name(item)) == wanted_cpu)
            except ProviderError:
                pass
        return game_slug, gpu_slug, cpu_slug

    async def _fpshq(self, slugs, resolution, preset):
        game, gpu, cpu = slugs
        inputs = {"game": game, "gpu": gpu, "res": resolution, "preset": preset.lower()}
        if cpu:
            inputs["cpu"] = cpu

        async def load():
            raw = await self.get(FPSHQ + "/fps", inputs)
            if not isinstance(raw, dict) or raw.get("ok") is not True or not num(raw.get("fps")):
                raise ProviderError("No FPS forecast is available.")
            for field, expected in (("game", game), ("gpu", gpu), ("cpu", cpu)):
                if expected and (not isinstance(raw.get(field), dict) or raw[field].get("slug") != expected):
                    raise ProviderError("FPSHQ returned a mismatched hardware or game identifier.")
            settings = (("resolution", resolution), ("preset", preset))
            if any(not isinstance(raw.get(field), str) or raw[field].casefold() != expected.casefold()
                   for field, expected in settings):
                raise ProviderError("FPSHQ returned mismatched settings.")
            if raw.get("source") not in ("benchmark", "prediction"):
                raise ProviderError("FPSHQ returned unknown provenance.")
            span = raw.get("fps_range")
            span = (span if isinstance(span, list) and len(span) == 2 and all(num(value) for value in span)
                    and span[0] < span[1] else None)
            measured = raw["source"] == "benchmark" and raw.get("basis") in (None, "measured")
            return {"status": "measured" if measured else "estimated", "fps": raw["fps"], "range": span,
                    "low": num(raw.get("fps_1pct_low")), "source": "FPSHQ",
                    "url": source_url(raw.get("url"), "fpshq.com", "https://fpshq.com/en/api-docs/"),
                    "details": "Provider benchmark. Test hardware and rendering settings are unspecified." if measured else
                               "Provider forecast. Rendering settings are unspecified." +
                               ("" if cpu else " CPU model was not used.")}

        key = ":".join([game, gpu, cpu or "", resolution, preset.lower()])
        data, updated, stale = await self.cached("fpshq", key, HOUR, load)
        return {**data, "updated": updated, "stale": stale}

    async def fps(self, game, profile, resolution):
        gpu = profile.get("gpu") or {}
        bench, _ = self.storage.get("data", "benchmarks")
        measured = measured_rows(bench or self.benchmark_snapshot, game, gpu, resolution, profile.get("cpu"))
        slugs = (None, None, None)
        lookup_failed = False
        if len(measured) < len(PRESETS) and gpu:
            try:
                slugs = await self._fps_slugs(game, gpu, profile.get("cpu"))
            except ProviderError:
                lookup_failed = True

        async def row(preset):
            result = measured.get(preset)
            forecast_failed = lookup_failed
            if result is None and all(slugs[:2]):
                try:
                    result = await self._fpshq(slugs, resolution, preset)
                except ProviderError:
                    forecast_failed = True
            if result is None:
                result = csv_fps(game.get("row"), gpu, resolution, preset)
            if result is None:
                if not gpu:
                    reason = "Select an evaluation GPU in My PC."
                elif forecast_failed:
                    reason = "The FPS provider could not complete this lookup. Retry to check again."
                else:
                    reason = "No comparable benchmark or forecast for " + gpu.get("name", "this GPU") + " at this setting."
                result = {"status": "unavailable", "details": reason}
            return {"preset": preset, **result}
        return await asyncio.gather(*(row(preset) for preset in PRESETS))

    async def refresh(self, source=None):
        async def catalog():
            response = await self.client.get(CATALOG_DOWNLOAD)
            response.raise_for_status()
            return self.storage.import_catalog(response.content, response.headers.get("x-repo-commit") or "Upstream snapshot")

        async def benchmarks():
            data = benchmark_payload(await self.get(BENCHMARK + "/api/v1/dashboard.json"))
            self.storage.put("data", "benchmarks", data)
            return data["metadata"].get("release_version")

        async def rankings():
            async def fetch(kind):
                entries = []
                for page in range(1, 11):
                    raw = await self.get(f"{FPSHQ}/{kind}s", {"page": page, "per_page": 100})
                    batch = _items(raw, kind + "s")
                    if not batch and page == 1:
                        raise ProviderError("Hardware rankings are unavailable.")
                    entries.extend(batch)
                    if len(batch) < 100:
                        break
                return entries
            cpus, gpus = await asyncio.gather(fetch("cpu"), fetch("gpu"))
            if not all(_rankings({"cpu": cpus, "gpu": gpus}).values()):
                raise ProviderError("Hardware rankings did not contain usable scores.")
            self.storage.put("data", "rankings", {"cpu": cpus, "gpu": gpus})
            return f"{len(cpus)} CPUs, {len(gpus)} GPUs"

        async def refresh_one(loader):
            try:
                return {"ok": True, "result": await loader()}
            except (ProviderError, httpx.HTTPError, ValueError):
                return {"ok": False, "message": "Refresh failed. Last available data was kept."}
        loaders = {"catalog": catalog, "benchmarks": benchmarks, "rankings": rankings}
        names = (source,) if source else tuple(loaders)
        values = await asyncio.gather(*(refresh_one(loaders[name]) for name in names))
        return dict(zip(names, values))
