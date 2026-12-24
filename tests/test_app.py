import copy
import json
import sqlite3
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.compatibility import GIB, cpu_identity, evaluate, gpu_identity, parse
from app.hardware import _unique_pci_adapters, selected_profile
from app.main import ORIGIN, ROOT, Suggestion, create_app, validate_suggestions, verdict_status
from app.offline_data import cpu_rendering_scores, reference_scores
from app.providers import Providers, csv_fps, measured_rows, steam_payload
from app.steam_library import installed_apps
from app.storage import Storage

HEADERS = {"X-Requested-With": "CanIRunIt", "Origin": ORIGIN}
CYBERPUNK = "1091500"
GPU = {"id": "nvidia", "name": "NVIDIA GeForce RTX 4060", "vram": 8 * GIB, "dx12": True}
PROFILE = {"cpu": "AMD Ryzen 5 1600 Six-Core Processor", "gpu": GPU,
           "ram": 32 * GIB, "arch": "64-bit", "os": "Windows 11 Pro",
           "drive": {"id": "C:", "free": 100 * GIB, "media": "SSD"}}
INVENTORY = {**PROFILE, "errors": [], "gpus": [GPU, {"id": "igpu", "name": "Radeon 780M", "vram": 0}],
             "drives": [PROFILE["drive"], {"id": "D:", "free": 200 * GIB, "media": "HDD"}]}
STEAM_FIXTURE = json.loads((Path(__file__).parent / "fixtures/cyberpunk-requirements.json").read_bytes())


def client(tmp_path, handler=None, groq_key="", offline=False):
    transport = httpx.MockTransport(handler) if handler else None
    app = create_app(tmp_path / "app.sqlite3", transport, scanner=lambda: copy.deepcopy(INVENTORY),
                     groq_key=groq_key, offline=offline)
    return TestClient(app, base_url=ORIGIN, headers=HEADERS)


def use_gpu(web):
    response = web.put("/api/pc", json={"gpu_id": "nvidia", "drive_id": "C:"})
    assert response.status_code == 200, response.text


def test_steam_scan_and_selective_import(tmp_path):
    steam, secondary = tmp_path / "Steam", tmp_path / "Second library"
    (steam / "steamapps").mkdir(parents=True)
    escaped = str(secondary).replace("\\", "\\\\")
    (steam / "steamapps/libraryfolders.vdf").write_text(f'"libraryfolders"\n{{\n "1"\n {{\n "path" "{escaped}"\n }}\n}}', encoding="utf-8")

    def manifest(root, appid, name, flags):
        (root / f"steamapps/common/{name}").mkdir(parents=True)
        (root / f"steamapps/appmanifest_{appid}.acf").write_text(
            f'"AppState"\n{{\n "appid" "{appid}"\n "name" "{name}"\n "installdir" "{name}"\n "StateFlags" "{flags}"\n}}', encoding="utf-8-sig")

    manifest(steam, "620", "Portal 2", 4)
    manifest(secondary, "400", "Portal", 4)
    manifest(secondary, "500", "Still Downloading", 2)
    scanner = lambda: installed_apps([steam])
    assert scanner() == [{"id": "400", "name": "Portal"}, {"id": "620", "name": "Portal 2"}]
    app = create_app(tmp_path / "app.sqlite3", offline=True, steam_scanner=scanner)
    with TestClient(app, base_url=ORIGIN, headers=HEADERS) as web:
        path = "/api/steam-installed"
        assert all(not game["saved"] for game in web.get(path).json()["games"])
        assert web.post(path + "/import", json={"appIds": ["620", "500"]}).status_code == 422
        assert web.post(path + "/import", json={"appIds": ["620"]}).json() == {"added": 1}
        assert web.post(path + "/import", json={"appIds": ["620"]}).json() == {"added": 0}
        assert [game["id"] for game in web.get("/api/library").json()["games"]] == ["620"]
        assert [game["saved"] for game in web.get(path).json()["games"]] == [False, True]


def test_storage_only_failure_and_mixed_failures():
    tiers = {"recommended": {"status": "missing"}}
    for ram, expected in ((8, "space"), (48, "below")):
        tier = evaluate(parse(f"Memory: {ram} GB\nStorage: 150 GB"), PROFILE, {}, False)
        tiers["minimum"] = tier
        assert verdict_status(tiers) == expected
        if ram == 48:
            assert next(row for row in tier["rows"] if row["key"] == "ram")["shortfall"] == 16 * GIB


def test_performance_preferences_use_resolution_and_target(tmp_path, monkeypatch):
    async def fps(self, game, profile, resolution):
        return [{"preset": preset, "status": "estimated", "fps": value if resolution == "1080p" else value // 2}
                for preset, value in (("High", 120), ("Ultra", 80))]

    monkeypatch.setattr(Providers, "fps", fps)
    with client(tmp_path, offline=True) as web:
        for resolution, target, preset, value in [("1080p", 60, "ultra", 80), ("4K", 60, "high", 60),
                                                  ("4K", 30, "ultra", 40), ("1080p", 100, "high", 120)]:
            prefs = {"resolution": resolution, "target": target}
            detail = web.get(f"/api/games/{CYBERPUNK}/result", params=prefs).json()
            assert detail["headlineFps"]["fps"] == value
            for path in ("/api/verdicts", "/api/library/metrics"):
                item = web.post(path, json={**prefs, "appIds": [CYBERPUNK]}).json()["results"][0]
                assert (item["resolution"], item["preset"], item["fps"]) == (resolution, preset, value)
        assert web.post("/api/verdicts", json={"target": 501, "appIds": [CYBERPUNK]}).status_code == 422


def test_local_recommendations_and_feedback(tmp_path):
    with client(tmp_path, offline=True) as web:
        use_gpu(web)
        path = "/api/discover?mode=personal"
        assert not web.get(path).json()["games"]
        assert web.put("/api/library/" + CYBERPUNK).is_success
        assert web.put("/api/wishlist/1145360").is_success
        assert web.put("/api/wishlist/" + CYBERPUNK).is_success
        options = web.get("/api/recommendations").json()
        assert options["saved"] == 2
        assert {game["id"] for game in options["seeds"]} == {CYBERPUNK, "1145360"}
        first = web.get(path).json()
        assert first["games"] and first["next"]
        ids = {game["id"] for game in first["games"]}
        assert ids.isdisjoint({CYBERPUNK, "1145360"})
        assert all(g["reason"]["shared"] for g in first["games"])
        second = web.get(path + "&offset=" + str(first["next"])).json()
        assert ids.isdisjoint(g["id"] for g in second["games"])
        key = first["games"][0]["id"]
        assert web.put("/api/recommendations/dismissed/" + key).is_success
        assert key not in [g["id"] for g in web.get(path).json()["games"]]
        assert web.delete("/api/recommendations/dismissed").is_success
        assert key in [g["id"] for g in web.get(path).json()["games"]]
        assert web.get("/api/recommendations/sources?q=Portal%202").json()[0]["id"] == "620"
        similar = web.get("/api/discover?mode=similar&seed=620&target=30").json()["games"]
        assert similar and all(g["reason"]["source"] == "Portal 2" and g["fps"] for g in similar)
        assert web.get("/api/discover?mode=similar&seed=999999999").status_code == 422


def test_recommendations_exclude_insufficient_ram(tmp_path):
    with client(tmp_path, offline=True) as web:
        use_gpu(web)
        store = Storage(tmp_path / "app.sqlite3")
        header = "name,release_year,steam_appid,min_cpu,min_gpu,min_ram_gb,rec_cpu,rec_gpu,rec_ram_gb,page_url"
        row = "Portal 2,2011,620,AMD Ryzen 5 1600,NVIDIA GeForce RTX 4060,8,,,,"
        other = "Portal,2007,400,AMD Ryzen 5 1600,NVIDIA GeForce RTX 4060,8,,,,"
        for ram in (8, 128):
            store.import_catalog(("\n".join([header, row, other.replace(",8,", f",{ram},")])).encode(), "test")
            games = web.get("/api/discover?mode=similar&seed=620").json()["games"]
            assert [g["id"] for g in games] == (["400"] if ram == 8 else [])


def test_discovery_uses_selected_hardware_and_fps_filters(tmp_path):
    with client(tmp_path, offline=True) as web:
        use_gpu(web)
        store = Storage(tmp_path / "app.sqlite3")
        header = "name,release_year,steam_appid,min_cpu,min_gpu,min_ram_gb,rec_cpu,rec_gpu,rec_ram_gb,page_url,fps_1080p_high_rtx_4060\n"
        row = lambda name, appid, ram, fps: f"{name},2025,{appid},AMD Ryzen 5 1600,NVIDIA GeForce RTX 4060,{ram},AMD Ryzen 5 1600,NVIDIA GeForce RTX 4060,64,,{fps}\n"
        upcoming = row("Test Upcoming", 80004, 8, 100).replace(",2025,", ",9999,")
        store.import_catalog((header + row("Test Match", 80001, 8, 100) + row("Test Too Much RAM", 80002, 128, 100) +
                              row("Test No FPS", 80003, 8, "") + upcoming).encode(), "test")
        path = "/api/discover"
        matches = web.get(path, params={"q": "Test", "target": 60}).json()
        assert [(game["name"], game["partial"], game["fps"]["fps"]) for game in matches["games"]] == [("Test Match", True, 100)]
        assert matches["next"] is None
        assert len(web.get(path, params={"q": "Test"}).json()["games"]) == 2
        assert web.get(path, params={"q": "Test", "tier": "recommended"}).json()["games"] == []
        assert web.get(path, params={"q": "Test", "target": 60, "resolution": "4K"}).json()["games"] == []
        assert web.get(path, params={"q": "%"}).json()["games"] == []
        assert web.put("/api/pc", json={"gpu_id": "igpu"}).status_code == 200
        assert web.get(path, params={"q": "Test", "target": 60}).json()["games"] == []


def test_library_metrics_report_space_and_fastest_preset(tmp_path, monkeypatch):
    monkeypatch.setattr("app.hardware.drive_free", lambda drive: 10 * GIB)

    def handler(request):
        if request.url.host == "store.steampowered.com":
            return httpx.Response(200, json=STEAM_FIXTURE)
        return httpx.Response(404)

    with client(tmp_path, handler) as web:
        use_gpu(web)
        result = web.post("/api/library/metrics", json={"appIds": [CYBERPUNK, "missing"]}).json()["results"]
        assert result[0]["space"] == "short"
        rows = web.get(f"/api/games/{CYBERPUNK}/fps").json()
        assert result[0]["peakFps"] == max(row.get("range", [row.get("fps")])[0] for row in rows if row.get("fps") is not None)
        assert result[1]["space"] == "unknown" and result[1]["peakFps"] is None


def test_saved_profiles_preserve_snapshots_and_restore_settings(tmp_path, monkeypatch):
    monkeypatch.setattr("app.hardware.drive_free", lambda drive: drive.get("free"))
    with client(tmp_path, offline=True) as web:
        use_gpu(web)
        original = web.get("/api/pc").json()
        response = web.post("/api/profiles", json={"name": "  Desktop  "})
        assert response.status_code == 201
        saved = response.json()
        assert saved["name"] == "Desktop"
        assert saved["profile"] == original["profile"]
        assert web.put("/api/pc", json={"gpu_override": "GeForce RTX 4070", "gpu_vram_gb": 12}).status_code == 200
        assert web.get("/api/profiles").json()["profiles"][0]["profile"] == original["profile"]
        renamed = web.patch(f'/api/profiles/{saved["id"]}', json={"name": "Original PC"}).json()
        assert renamed["saved_at"] == saved["saved_at"]
        restored = web.post(f'/api/profiles/{saved["id"]}/restore').json()
        assert restored["settings"] == original["settings"]
        assert restored["profile"] == original["profile"]
    with client(tmp_path, offline=True) as web:
        assert web.get("/api/profiles").json()["profiles"][0]["name"] == "Original PC"
        assert web.delete(f'/api/profiles/{saved["id"]}').status_code == 200
        assert web.get("/api/profiles").json() == {"profiles": []}
        assert web.post(f'/api/profiles/{saved["id"]}/restore').status_code == 404


def test_profile_comparison_uses_saved_hardware_and_resolution(tmp_path, monkeypatch):
    monkeypatch.setattr("app.hardware.drive_free", lambda drive: drive.get("free"))
    with client(tmp_path, offline=True) as web:
        use_gpu(web)
        baseline = web.post("/api/profiles", json={"name": "Before"}).json()
        expected_before = web.get(f"/api/games/{CYBERPUNK}/result").json()
        assert web.put("/api/pc", json={"gpu_override": "GeForce RTX 4070", "gpu_vram_gb": 12}).status_code == 200
        candidate = web.post("/api/profiles", json={"name": "After"}).json()
        expected_after = web.get(f"/api/games/{CYBERPUNK}/result").json()
        after_4k = web.get(f"/api/games/{CYBERPUNK}/fps?resolution=4K").json()
        use_gpu(web)
        before_4k = web.get(f"/api/games/{CYBERPUNK}/fps?resolution=4K").json()
        payload = {"baseline": baseline["id"], "candidate": candidate["id"], "appIds": [CYBERPUNK, "missing", CYBERPUNK]}
        response = web.post("/api/comparison", json=payload)
        assert response.status_code == 200
        result = response.json()
        assert len(result["games"]) == 2
        assert result["games"][1]["error"] == "Game data unavailable."
        for side, expected in (("baseline", expected_before), ("candidate", expected_after)):
            assert result["games"][0][side] == {key: expected[key] for key in ("tiers", "fpsRows")}
        result_4k = web.post("/api/comparison", json={**payload, "resolution": "4K"}).json()["games"][0]
        assert result_4k["baseline"]["fpsRows"] == before_4k
        assert result_4k["candidate"]["fpsRows"] == after_4k
        assert web.get("/api/pc").json()["profile"] == baseline["profile"]
        assert web.post("/api/comparison", json={**payload, "baseline": "missing"}).status_code == 404
        assert web.post("/api/comparison", json={**payload, "appIds": [CYBERPUNK] * 21}).status_code == 422


def test_ram_override_persists_restores_and_changes_game_checks(tmp_path):
    with client(tmp_path, offline=True) as web:
        original = web.get("/api/pc").json()["inventory"]["ram"]
        for invalid in (0, -1, 4097, "NaN", "Infinity"):
            assert web.put("/api/pc", json={"ram_override_gb": invalid}).status_code == 422
        pc = web.put("/api/pc", json={"ram_override_gb": 4}).json()
        assert pc["profile"]["ram"] == 4 * GIB
        assert pc["inventory"]["ram"] == original
        game = web.get(f"/api/games/{CYBERPUNK}/compatibility").json()
        ram = next(row for row in game["tiers"]["minimum"]["rows"] if row["key"] == "ram")
        assert ram["status"] == "fail"
        saved = web.post("/api/profiles", json={"name": "RAM upgrade"}).json()
        assert saved["settings"]["ram_override_gb"] == 4
        assert web.put("/api/pc", json={"ram_override_gb": None}).json()["profile"]["ram"] == original
        assert web.post(f'/api/profiles/{saved["id"]}/restore').json()["profile"]["ram"] == 4 * GIB
        assert web.post("/api/pc/rescan").json()["profile"]["ram"] == 4 * GIB
    with client(tmp_path, offline=True) as web:
        assert web.get("/api/pc").json()["profile"]["ram"] == 4 * GIB
        assert web.put("/api/pc", json={}).json()["profile"]["ram"] == original


def test_profile_validation_and_local_origin(tmp_path):
    with client(tmp_path, offline=True) as web:
        for name in ("", "   ", "x" * 81):
            assert web.post("/api/profiles", json={"name": name}).status_code == 422
        assert web.post("/api/profiles", json={"name": "PC", "profile": {}}).status_code == 422
        assert web.post("/api/profiles", json={"name": "PC"}, headers={"origin": "https://example.com"}).status_code == 403
        assert web.patch("/api/profiles/missing", json={"name": "PC"}).status_code == 404


def test_offline_search_permissions_and_hardware(tmp_path):
    with client(tmp_path, offline=True) as web:
        page = web.get("/")
        assert page.status_code == 200 and '<h1 aria-label="Can your PC run it?">' in page.text
        assert web.get("/", headers={"host": "other.example"}).status_code == 400
        assert web.get("/api/pc", headers={"origin": "https://other.example"}).status_code == 403
        assert web.post("/api/pc/rescan", headers={"origin": "null"}).status_code == 403
        automatic = web.get("/api/pc").json()["profile"]
        assert automatic["gpu"]["id"] == "nvidia"
        assert automatic["gpu_selection"] == "automatic"
        use_gpu(web)
        assert web.post("/api/pc/rescan").json()["profile"]["gpu"]["id"] == "nvidia"
        chosen = web.put("/api/pc", json={"gpu_id": "igpu", "drive_id": "D:", "cpu_override": "Ryzen 5 7600"}).json()
        assert chosen["profile"]["gpu"]["id"] == "igpu"
        assert chosen["profile"]["gpu_selection"] == "manual"
        assert chosen["profile"]["drive"]["id"] == "D:"
        assert chosen["profile"]["cpu"] == "Ryzen 5 7600"
        matches = web.get("/api/games", params={"q": "Cyberpunk 2077"}).json()
        assert matches[0] == {"id": CYBERPUNK, "name": "Cyberpunk 2077", "year": 2020}
        path = f"/api/games/{CYBERPUNK}"
        game = web.get(path + "/compatibility").json()
        assert game["game"]["partial"] is True
        assert game["tiers"]["minimum"]["status"] != "pass"
        use_gpu(web)
        rows = web.get(path + "/fps").json()
        assert [row["status"] for row in rows] == ["estimated"] * 4
        assert rows[2]["source"] == "PCGameBenchmarks"
        assert web.get(path + "/fps?resolution=1440p").json()[2]["fps"] < rows[2]["fps"]


def test_tile_verdict_matches_game_and_tracks_hardware(tmp_path):
    with client(tmp_path, offline=True) as web:
        use_gpu(web)
        path = f"/api/games/{CYBERPUNK}/result"
        game = web.get(path).json()
        response = web.post("/api/verdicts", json={"appIds": [CYBERPUNK, "missing", CYBERPUNK]})
        assert response.status_code == 200
        batch = response.json()
        tile, missing = batch["results"]
        headline = game["headlineFps"]
        assert tile == {"appId": CYBERPUNK, "status": game["status"], "fps": headline.get("range") or headline["fps"],
                        "unknownReason": game["unknownReason"], "fpsSource": headline["status"], "preset": headline["preset"].lower(), "resolution": "1080p"}
        assert missing["status"] == "unknown" and missing["fps"] is None
        assert web.post("/api/verdicts", json={"appIds": [CYBERPUNK] * 21}).status_code == 422
        assert web.put("/api/pc", json={"gpu_id": "igpu", "drive_id": "D:"}).status_code == 200
        changed = web.post("/api/verdicts", json={"appIds": [CYBERPUNK]}).json()
        assert changed["profileHash"] != batch["profileHash"]
        current = web.get(path).json()["headlineFps"]
        assert changed["results"][0]["fps"] == (current.get("range") or current["fps"])
        assert changed["results"][0]["fps"] != tile["fps"]


def test_wishlist_is_persistent_and_independent(tmp_path):
    item = f"/api/wishlist/{CYBERPUNK}"
    library_item = f"/api/library/{CYBERPUNK}"
    game = f"/games/{CYBERPUNK}"
    with client(tmp_path, offline=True) as web:
        page = web.get("/wishlist").text
        assert '<a href="/wishlist" aria-current="page">Wishlist</a>' in page
        assert 'id="library-filters"' in page
        assert "steam-import-heading" not in page
        assert ">Add to wishlist</span>" in web.get(game).text
        assert web.put(item).json() == {"saved": True}
        assert web.get(library_item).json() == {"saved": False}
        assert web.put(library_item).json() == {"saved": True}
    with client(tmp_path, offline=True) as web:
        assert ">Remove from wishlist</span>" in web.get(game).text
        assert web.get(item).json() == {"saved": True}
        assert [g["id"] for g in web.get("/api/wishlist").json()["games"]] == [CYBERPUNK]
        assert web.delete(item).json() == {"saved": False}
        assert web.get("/api/wishlist").json() == {"games": []}
        assert web.get(library_item).json() == {"saved": True}


def test_library_persists_offline_and_survives_catalog_changes(tmp_path):
    library = "/api/library"
    steam_path = f"{library}/{CYBERPUNK}"
    with client(tmp_path, offline=True) as web:
        page = web.get("/library").text
        assert '<a href="/library" aria-current="page">My Library</a>' in page
        assert 'id="library-skeleton" aria-hidden="true"' in page
        game_page = f"/games/{CYBERPUNK}"
        assert ">Add to library</span>" in web.get(game_page).text
        assert web.get(library).json() == {"games": []}
        assert web.get(steam_path).json() == {"saved": False}
        assert web.put(steam_path, headers={"origin": "null"}).status_code == 403
        assert web.put(f"{library}/4294967296").status_code == 404
        assert web.put(f"{library}/4294967295").status_code == 404
        assert web.put(steam_path).json() == {"saved": True}
        assert ">Remove from library</span>" in web.get(game_page).text
        steam = web.get(library).json()["games"][0]
        assert steam["name"] == "Cyberpunk 2077" and steam["year"] == 2020
        match = web.get("/api/games", params={"q": "League of Legends"}).json()[0]
        assert match["id"].startswith("local-")
        local_path = f"{library}/{match['id']}"
        assert web.put(local_path).json() == {"saved": True}
        assert web.put(steam_path).json() == {"saved": True}
        saved = web.get(library).json()["games"]
        assert [game["id"] for game in saved] == [match["id"], CYBERPUNK]
        assert saved[1] == steam

    with client(tmp_path, offline=True) as web:
        assert web.get(library).json()["games"] == saved
        storage = Storage(tmp_path / "app.sqlite3")
        with storage.connect() as db:
            db.execute("DELETE FROM games WHERE id=?", (match["id"],))
        assert web.get(local_path).json() == {"saved": True}
        assert web.put(local_path).json() == {"saved": True}
        assert web.get(library).json()["games"] == saved
        verdict = web.post("/api/verdicts", json={"appIds": [match["id"]]}).json()["results"][0]
        assert verdict["status"] == "unknown" and verdict["fps"] is None
        assert web.delete(local_path).json() == {"saved": False}
        assert web.delete(local_path).json() == {"saved": False}
        assert web.delete(steam_path).json() == {"saved": False}
        assert web.get(library).json() == {"games": []}


def test_game_explanation_with_and_without_project_key(tmp_path, monkeypatch):
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.delenv("CANIRUNIT_OFFLINE", raising=False)
    monkeypatch.setattr("app.main.dotenv_values", lambda path: {"GROQ_API_KEY": "test-key"})
    game = f"/games/{CYBERPUNK}"
    with client(tmp_path, groq_key=None) as web:
        assert web.get("/api/settings").json()["groq"] is True
        assert 'id="explain"' in web.get(game).text
    with client(tmp_path, groq_key="") as web:
        page = web.get(game).text
        assert 'id="explanation-panel"' in page
        assert 'id="explain"' not in page
        assert "AI settings" in page


def test_steam_lookup_parse_and_stale_cache(tmp_path):
    fail = False

    def handler(request):
        assert request.url.host == "store.steampowered.com"
        assert request.url.params["appids"] == CYBERPUNK
        return httpx.Response(503) if fail else httpx.Response(200, json=STEAM_FIXTURE)

    with client(tmp_path, handler) as web:
        route = "/api/games/resolve/steam"
        url = f"https://store.steampowered.com/app/{CYBERPUNK}/Cyberpunk_2077/"
        assert web.get(route, params={"url": url}).json()["id"] == CYBERPUNK
        assert web.get(route, params={"url": "https://localhost/app/9/"}).status_code == 422
        path = f"/api/games/{CYBERPUNK}/compatibility"
        game = web.get(path).json()["game"]
        assert not game["partial"]
        assert game["tiers"]["minimum"]["fields"]["ram"] == "12 GB RAM"
        assert game["tiers"]["recommended"]["fields"]["ram"] == "16 GB RAM"
        with sqlite3.connect(tmp_path / "app.sqlite3") as db:
            db.execute("UPDATE records SET updated=1 WHERE namespace='steam'")
        fail = True
        assert web.get(path).json()["game"]["stale"]


def test_monthly_releases_upgrade_legacy_cache_with_artwork(tmp_path):
    header = "a" * 40 + "/header.jpg"
    old_chart = {"month": "2026-10", "games": [{"id": CYBERPUNK, "name": "Cyberpunk 2077", "tier": 1}]}
    fail, requests = True, []

    def handler(request):
        requests.append(request.url.path)
        if fail:
            return httpx.Response(503)
        entries = [
            (["ChartsMonthlyTopReleases", 2026, 9],
             {"top_combined_app_and_dlc_releases": [{"appid": int(CYBERPUNK), "app_release_rank": 1}]}),
            (["StoreItem", f"app_{CYBERPUNK}", "default_info"],
             {"type": 0, "appid": int(CYBERPUNK), "name": "Cyberpunk 2077"}),
            (["StoreItem", f"app_{CYBERPUNK}", "include_assets"], {"header": header}),
        ]
        queries = [{"queryKey": key, "state": {"data": data}} for key, data in entries]
        data = json.dumps({"renderContext": {"queryData": json.dumps({"queries": queries})}})
        return httpx.Response(200, text=f'<script id="valve-ssr-data">{data}</script>')

    with client(tmp_path, handler) as web:
        Storage(tmp_path / "app.sqlite3").put("steam-charts", "monthly-releases", old_chart)
        chart = "/api/games/monthly-releases"
        assert web.get(chart).json() == {**old_chart, "stale": True}
        fail = False
        fresh = web.get(chart).json()
        assert fresh["games"][0]["header_art"] == header
        assert not fresh["stale"]
        assert web.get(chart).json() == fresh
        assert web.get(f"/api/games/{CYBERPUNK}/artwork").json() == {"header_art": header}
        assert requests == ["/charts/", "/charts/"]


def test_recent_artwork_refreshes_legacy_steam_metadata(tmp_path):
    header = "b" * 40 + "/header_alt_assets_2.jpg?t=1234"
    fixture = copy.deepcopy(STEAM_FIXTURE)
    fixture[CYBERPUNK]["data"]["header_image"] = (
        f"https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{CYBERPUNK}/{header}"
    )
    requests = []

    def handler(request):
        requests.append(request.url.path)
        return httpx.Response(200, json=fixture)

    endpoint = f"/api/games/{CYBERPUNK}/artwork"
    with client(tmp_path, handler) as web:
        legacy = steam_payload(STEAM_FIXTURE, CYBERPUNK)
        legacy.pop("header_art")
        Storage(tmp_path / "app.sqlite3").put("steam", CYBERPUNK, legacy)
        assert web.get(endpoint).json() == {"header_art": header}
        assert web.get(endpoint).json() == {"header_art": header}
        assert requests == ["/api/appdetails"]

    with client(tmp_path, offline=True) as web:
        assert web.get(endpoint).json() == {"header_art": None}


def test_uncatalogued_game_and_unsupported_type(tmp_path):
    def handler(request):
        identifier = request.url.params["appids"]
        return httpx.Response(200, json={identifier: {"success": True, "data": {
            "steam_appid": int(identifier), "type": "dlc" if identifier == "4000000001" else "game",
            "name": "New Game", "pc_requirements": {"minimum": "<li>Memory: 4 GB RAM</li>"}}}})

    with client(tmp_path, handler) as web:
        path = "/api/games/resolve/steam"
        url = "https://store.steampowered.com/app/"
        assert web.get(path, params={"url": url + "4000000000/"}).json()["name"] == "New Game"
        assert "not a game" in web.get(path, params={"url": url + "4000000001/"}).json()["detail"]


def test_catalog_import_validation_preserves_last_good(tmp_path):
    storage = Storage(tmp_path / "catalog.db")
    storage.initialize()
    catalog = (ROOT / "data/games.csv").read_bytes()
    record = storage.import_catalog(catalog, "snapshot")
    assert record["games"] > 16000
    with pytest.raises(ValueError):
        storage.import_catalog(b"name,x\nBroken", "invalid")
    assert storage.game(CYBERPUNK)["name"] == "Cyberpunk 2077"


def test_fresh_server_scans_its_own_pc(tmp_path):
    database = tmp_path / "portable.sqlite3"
    storage = Storage(database)
    storage.initialize()
    storage.put("hardware", "scan-v2", {"cpu": "A different PC"})
    calls = []

    def check(scanner_cpu, previous_calls):
        def scanner():
            calls.append(scanner_cpu)
            return {**INVENTORY, "cpu": scanner_cpu}

        app = create_app(database, scanner=scanner, offline=True)
        with TestClient(app, base_url=ORIGIN, headers=HEADERS) as web:
            for _ in range(2):
                assert web.get("/api/pc").json()["profile"]["cpu"] == scanner_cpu
            assert len(calls) == previous_calls + 1
            assert web.post("/api/pc/rescan").json()["profile"]["cpu"] == scanner_cpu
            assert len(calls) == previous_calls + 2

    check("AMD Ryzen 5 5600", 0)
    check("Intel Core i7-12700", 2)


@pytest.mark.parametrize(("cpu", "graphics"), [
    ("Dual Core 3.0 GHz+", "2GB VRAM / DirectX 10+ support"),
    ("4-core processor @ 3200 MHz", "DirectX 11 and 4 GB of dedicated video memory"),
    ("3.2 GHz", "4 GiB VRAM"),
    ("3.2 GHz", "4 GB VRAM with support for Vulkan 1.2"),
    ("Quad-core CPU", "DirectX 12"),
])
def test_generic_requirements_pass_from_detected_hardware(cpu, graphics):
    gpu = {**GPU, "dx10": True, "dx11": True}
    inventory = {**INVENTORY, "cpu_cores": 6, "cpu_clock_mhz": 3500, "gpus": [gpu]}
    profile = selected_profile(inventory, {})
    tier = parse(f"Processor: {cpu}<br>Graphics: {graphics}")
    result = evaluate(tier, profile, {})
    assert result["status"] == "pass"
    assert [row["key"] for row in result["rows"]] == (["cpu"] if graphics == "DirectX 12" else ["cpu", "gpu"])
    assert all(row["reason"] and not row["approximate"] for row in result["rows"])
    assert evaluate(tier, profile, {}, partial=True)["status"] == "unknown"


def test_generic_requirements_fail_or_remain_unknown_based_on_available_specs():
    tier = parse("CPU: Dual Core 2.4 GHz<br>Graphics: 2 GB VRAM / DirectX 10+ support")
    insufficient = {**PROFILE, "cpu_cores": 1, "gpu": {**GPU, "vram": 1 * GIB}}
    assert [row["status"] for row in evaluate(tier, insufficient, {})["rows"]] == ["fail", "fail"]

    unknown = {**PROFILE, "cpu_cores": 6, "gpu": {**GPU, "dx11": False}}
    assert evaluate(tier, unknown, {})["status"] == "unknown"
    unsupported = {**unknown, "gpu": {**unknown["gpu"], "dx10": False}}
    assert evaluate(parse("DirectX: Version 10"), unsupported, {}) == {"status": "missing", "rows": [], "target": None}

    inventory = {**INVENTORY, "cpu_cores": 6, "cpu_clock_mhz": 3500, "gpus": [{**GPU, "dx11": True}]}
    overridden = selected_profile(inventory, {"cpu_override": "Unknown CPU", "gpu_override": "Unknown GPU"})
    assert [row["status"] for row in evaluate(tier, overridden, {})["rows"]] == ["unknown", "unknown"]
    assert evaluate(tier, selected_profile(inventory, {}), {})["status"] == "pass"

    mixed = parse("CPU: Dual Core 2.4 GHz with AVX2<br>Graphics: 2 GB VRAM or DirectX 10 support")
    assert [row["status"] for row in evaluate(mixed, selected_profile({**inventory, "cpu_features": {"avx2": True}}, {}), {})["rows"]] == ["pass", "pass"]


def test_compatibility_alternatives_and_drive():
    requirements = steam_payload(STEAM_FIXTURE, CYBERPUNK)["tiers"]["minimum"]
    without_gpu = evaluate(requirements, {**PROFILE, "gpu": None}, {})
    assert {row["key"]: row["status"] for row in without_gpu["rows"]}["gpu"] == "unknown"
    profile = {**PROFILE, "gpu": {"name": "Arc A380", "vram": 6 * GIB, "dx12": True}}
    result = evaluate(requirements, profile, {})
    assert result["status"] == "pass"
    statuses = {row["key"]: row["status"] for row in result["rows"]}
    assert list(statuses) == ["cpu", "gpu", "ram", "os", "storage"]
    assert statuses["gpu"] == "pass"
    low = {**profile, "ram": 8 * GIB, "drive": {"id": "D:", "free": 50 * GIB, "media": "HDD"}}
    rows = {row["key"]: row["status"] for row in evaluate(requirements, low, {})["rows"]}
    assert rows["ram"] == rows["storage"] == "fail"
    assert evaluate(requirements, {**profile, "os": "Windows 7"}, {})["status"] == "fail"
    unknown = {**profile, "gpu": {**profile["gpu"], "dx12": None}}
    assert evaluate(requirements, unknown, {})["status"] == "pass"


@pytest.mark.parametrize(("cpu", "minimum", "recommended"), [
    ("AMD Ryzen 5 5600 6-Core Processor", "pass", "fail"),
    ("12th Gen Intel(R) Core(TM) i7-12700", "pass", "pass"),
    ("AMD Ryzen 9 9950X 16-Core Processor", "pass", "pass"),
    ("11th Gen Intel(R) Core(TM) i7-11800H @ 2.30GHz", "pass", "fail"),
    ("AMD Ryzen Z1 Extreme", "pass", "fail"),
    ("Intel(R) Processor N100", "fail", "fail"),
    ("Intel Core i7-999999", "unknown", "unknown"),
])
def test_cyberpunk_cpu_comparison_across_pcs(cpu, minimum, recommended):
    rankings = {"offline": reference_scores(), "cpu_rendering": cpu_rendering_scores()}
    tiers = steam_payload(STEAM_FIXTURE, CYBERPUNK)["tiers"]
    for name, expected in (("minimum", minimum), ("recommended", recommended)):
        result = evaluate(tiers[name], {**PROFILE, "cpu": cpu}, rankings)
        component = next(row for row in result["rows"] if row["key"] == "cpu")
        assert component["status"] == expected
        if expected == "unknown":
            assert component["reason"]


def test_benchmark_versions_and_near_scores():
    assert cpu_identity("Ryzen 7 7800 X3D") == cpu_identity("Ryzen 7 7800X3D")
    assert cpu_identity("Ryzen 5 5600 G") != cpu_identity("Ryzen 5 5600")
    assert cpu_identity("Core i5-12400 F") == cpu_identity("Core i5-12400F")
    tier = parse("CPU: Intel Core i5-12400F")
    user = {**PROFILE, "cpu": "AMD Ryzen 5 5600"}
    version_a = {"cpu": {"ryzen 5 5600": [{"score": 100}]}}
    version_b = {"cpu": {"i5 12400f": [{"score": 95}]}}
    result = evaluate(tier, user, {"cpu_rendering": {"4.5": version_a, "3.6": version_b}})
    assert result["rows"][0]["status"] == "unknown"
    assert result["rows"][0]["score_source"] is None
    result = evaluate(tier, user, {"cpu_rendering": cpu_rendering_scores()})
    assert result["rows"][0]["status"] == "unknown"
    assert "too close" in result["rows"][0]["reason"]


def test_gpu_names_and_shared_vram_across_adapters():
    assert gpu_identity("AMD Radeon RX 6600 XT") == gpu_identity("RX 6600XT")
    assert gpu_identity("Radeon RX 6600 XT") != gpu_identity("Radeon RX 6600")
    assert gpu_identity("Radeon RX 580") != gpu_identity("Radeon RX 580 2048SP")
    assert gpu_identity("GeForce GTX 980M") != gpu_identity("GeForce GTX 980")
    assert gpu_identity("GeForce RTX 3050 A Laptop GPU") != gpu_identity("GeForce RTX 3050 Laptop GPU")
    assert gpu_identity("GeForce GTX 1060 with Max-Q Design") != gpu_identity("GeForce GTX 1060 (Mobile)")
    assert gpu_identity("Radeon RX 5700 XT 50th Anniversary") != gpu_identity("Radeon RX 5700 XT")
    assert gpu_identity("Radeon RX 7600M XT") != gpu_identity("Radeon RX 7600M")
    assert gpu_identity("AMD Radeon 8060S")[1] == "integrated"
    tier = parse("Graphics: 8 GB VRAM, GeForce RTX 2060 SUPER | Radeon RX 6600 XT")
    gpu = {"name": "AMD Radeon RX 6600 XT", "vram": 8 * GIB}
    assert evaluate(tier, {**PROFILE, "gpu": gpu}, {})["status"] == "pass"
    assert evaluate(tier, {**PROFILE, "gpu": {**gpu, "vram": 4 * GIB}}, {})["status"] == "fail"


def test_gpu_selection_uses_current_inventory_and_keeps_manual_choice():
    igpu = {"id": "8086:1234:00000000:0", "name": "Intel Iris Xe Graphics", "vram": 0}
    discrete = {"id": "1002:1234:00000000:1", "name": "Radeon RX 6600", "vram": 8 * GIB}
    inventory = {"gpus": [igpu, discrete]}
    assert selected_profile(inventory, {})["gpu"] == discrete
    assert selected_profile({"gpus": [igpu]}, {})["gpu"] == igpu
    assert selected_profile({"gpus": []}, {})["gpu"] is None
    assert selected_profile(inventory, {"gpu_id": igpu["id"]})["gpu"] == igpu
    reenumerated = {**igpu, "id": "8086:1234:00000000:2"}
    result = selected_profile({"gpus": [discrete, reenumerated]}, {"gpu_id": igpu["id"]})
    assert result["gpu"] == reenumerated
    assert result["gpu_selection"] == "manual"


def test_gpu_duplicates_require_one_matching_physical_device():
    first = {"id": "10de:21c4:c75a1462:0", "name": "NVIDIA GeForce GTX 1660 SUPER", "vram": 6 * GIB}
    second = {**first, "id": "10de:21c4:c75a1462:1"}
    other = {**first, "id": "10de:21c4:00001462:2"}
    adapters = [first, second, other]
    pci_prefix = r"PCI\VEN_10DE&DEV_21C4&SUBSYS_C75A1462&REV_A1"
    device = pci_prefix + r"\card_one"
    unique = _unique_pci_adapters(adapters, [device, r"ROOT\DISPLAY\0000"])
    assert unique == [{**first, "merged_count": 2}, other]
    assert _unique_pci_adapters(adapters, [device, pci_prefix + r"\card_two"]) == adapters
    assert _unique_pci_adapters(adapters, []) == adapters
    selected = selected_profile({"gpus": unique}, {"gpu_id": second["id"]})
    assert selected["gpu"] == unique[0] and selected["gpu_selection"] == "manual"


def test_cyberpunk_gpu_tiers_use_unambiguous_scores():
    rankings = {"offline": reference_scores(), "cpu_rendering": cpu_rendering_scores()}
    tiers = steam_payload(STEAM_FIXTURE, CYBERPUNK)["tiers"]
    for name, expected in (("minimum", "pass"), ("recommended", "fail")):
        profile = {**PROFILE, "gpu": {"name": "GeForce GTX 1660 SUPER", "vram": 6 * GIB}}
        rows = evaluate(tiers[name], profile, rankings)["rows"]
        gpu = next(row for row in rows if row["key"] == "gpu")
        assert gpu["status"] == expected
        assert gpu["score_source"] == "PCGameBenchmarks"


@pytest.mark.parametrize(("name", "status", "evidence"), [
    ("NVIDIA® GeForce GTX™ 1050 Over", "pass", "5,046–5,111"),
    ("NVIDIA® GeForce GTX™ 2060 Over", "fail", "Interpreted the requirement as GeForce RTX 2060"),
    ("GeForce RTX 1080 or better", "fail", "Interpreted the requirement as GeForce GTX 1080"),
    ("GeForce GTX 2060 Ti", "unknown", "No comparable scores"),
])
def test_bundled_gpu_variants_and_publisher_model_names(name, status, evidence):
    rankings = {"offline": reference_scores()}
    profile = {**PROFILE, "gpu": {"name": "NVIDIA GeForce GTX 1660 SUPER", "vram": 6255804416}}
    [row] = evaluate(parse(f"Graphics: {name}"), profile, rankings)["rows"]
    assert row["status"] == status
    assert row["requirement"] == name
    assert evidence in row["reason"]
    assert row["score_source"] == ("PCGameBenchmarks" if status != "unknown" else None)


def test_gpu_score_ranges_respect_detected_variants_and_comparable_sources():
    actual = gpu_identity("RTX 3060")
    target = gpu_identity("RTX 2060")
    offline = {"gpu": {
        actual: [{"score": 90, "vram": 8 * GIB}, {"score": 130, "vram": 12 * GIB}],
        target: [{"score": 100, "vram": 6 * GIB}, {"score": 110, "vram": 12 * GIB}],
    }}
    online = {"gpu": {actual: [{"score": 105}], target: [{"score": 120}]}}
    tier = parse("Graphics: RTX 2060 or AMD equivalent")

    def compare(vram, rankings):
        profile = {**PROFILE, "gpu": {"name": "RTX 3060", "vram": vram}}
        return evaluate(tier, profile, rankings)["rows"][0]

    rankings = {"offline": offline}
    assert compare(12 * GIB, rankings)["status"] == "pass"
    assert compare(8 * GIB, rankings)["status"] == "fail"
    overlap = compare(None, {**rankings, **online})
    assert overlap["status"] == "unknown" and "overlap" in overlap["reason"]
    conflict = compare(12 * GIB, {**rankings, **online})
    assert conflict["status"] == "unknown" and "disagree" in conflict["reason"]
    assert compare(6 * GIB, rankings)["status"] == "unknown"
    assert compare(12 * GIB, {"gpu": {actual: [{"score": 130}]},
                             "offline": {"gpu": {target: [{"score": 100}]}}})["status"] == "unknown"


def test_geforce_name_correction_preserves_exact_models_and_detected_hardware():
    real = gpu_identity("GTX 2060")
    alternate = gpu_identity("RTX 2060")
    actual = gpu_identity("GTX 1660 SUPER")
    rankings = {"offline": {"gpu": {actual: [{"score": 100}], alternate: [{"score": 140}]}},
                "gpu": {real: [{"score": 80}], actual: [{"score": 90}]}}
    profile = {**PROFILE, "gpu": {"name": "GTX 1660 SUPER"}}
    [row] = evaluate(parse("Graphics: GTX 2060"), profile, rankings)["rows"]
    assert row["status"] == "pass" and row["score_source"] == "FPSHQ"
    assert "Interpreted" not in row["reason"]
    wrong_detected_name = {**PROFILE, "gpu": {"name": "GTX 2060"}}
    assert evaluate(parse("Graphics: RTX 2060"), wrong_detected_name, rankings)["status"] == "unknown"
    exact_after_correction = {**PROFILE, "gpu": {"name": "RTX 2060"}}
    [row] = evaluate(parse("Graphics: GTX 2060"), exact_after_correction, {"offline": rankings["offline"]})["rows"]
    assert row["status"] == "pass" and row["approximate"]


def test_vram_variant_and_scores():
    requirements = parse("<li>Graphics: RTX 3060 12GB</li><li>Processor: Core i7-6700</li>")
    profile = {**PROFILE, "gpu": {"name": "RTX 3060", "vram": 8 * GIB}}
    result = evaluate(requirements, profile, {})
    assert result["status"] == "fail"
    gpu_row = next(row for row in result["rows"] if row["key"] == "gpu")
    assert gpu_row["status"] == "fail" and "VRAM" in gpu_row["reason"]
    standalone = evaluate(parse("VRAM: 12 GB"), profile, {})
    assert [(row["key"], row["status"]) for row in standalone["rows"]] == [("gpu", "fail")]
    assert gpu_identity("GeForce RTX 3060 Laptop GPU") != gpu_identity("GeForce RTX 3060")
    assert gpu_identity("Radeon RX 6600M") != gpu_identity("Radeon RX 6600")
    rankings = {"cpu": {cpu_identity("Core i7-6700"): [{"score": 30}], cpu_identity(PROFILE["cpu"]): [{"score": 60}]}}
    result = evaluate(requirements, {**profile, "gpu": {"name": "RTX 3060", "vram": 12 * GIB}}, rankings)
    assert result["status"] == "pass" and result["rows"][0]["approximate"]
    assert evaluate(requirements, {**profile, "gpu": {"name": "RTX 3060 Laptop GPU", "vram": 12 * GIB}}, rankings)["status"] == "unknown"
    assert "evil" not in parse("<script>evil</script><li>Memory: 8 GB</li>")["text"]
    assert evaluate({"fields": {}, "text": ""}, PROFILE, {})["status"] == "missing"


def test_measured_filter_and_csv():
    data = json.loads((ROOT / "data/benchmarks.json").read_bytes())
    gpu = {"name": "GeForce RTX 2080 Ti", "vram": 11 * GIB}
    rows = measured_rows(data, {"name": "Cyberpunk 2077", "year": 2020}, gpu, "1080p", "Ryzen 7 9800X3D")
    assert rows["High"]["status"] == "measured" and "Native" in rows["High"]["details"]
    assert measured_rows(data, {"name": "Cyberpunk 2077", "year": 2020}, {**gpu, "vram": 8 * GIB}, "1080p", None) == {}
    row = {"fps_1080p_high_rtx_4060": "80"}
    assert csv_fps(row, GPU)["fps"] == 80
    assert csv_fps(row, {**GPU, "name": "RTX 4060 Laptop GPU"}) is None


def test_malformed_benchmark_rows_do_not_hide_valid_measurements():
    game = {"name": "Cyberpunk 2077", "year": 2020}
    row = {"game": game["name"], "game_year": 2020, "gpu_name": GPU["name"], "form_factor": "desktop",
           "vram_gb": 8, "resolution": "1080p", "graphics_preset": "High", "avg_fps": 58,
           "os": "windows", "upscaling": "native", "frame_generation": False, "game_type": "game",
           "synthetic": False, "date": "2026-01-01"}
    records = [row, {**row, "game": None}, {**row, "gpu_name": []}, {**row, "metrics": [1]},
               {**row, "form_factor": None}, {**row, "date": 2026}, {**row, "avg_fps": 10**400}]
    assert measured_rows({"records": records}, game, GPU, "1080p", None)["High"]["fps"] == 58


def test_fpshq_range_and_stale_cache(tmp_path):
    fail = False
    error_preset = "low"

    def handler(request):
        if request.url.host == "store.steampowered.com":
            return httpx.Response(200, json=STEAM_FIXTURE)
        params = request.url.params
        if request.url.path.endswith("/search"):
            data = {
                "game": [{"name": "Cyberpunk 2077", "steam_appid": 1091500, "slug": "cyberpunk-2077"}],
                "gpu": [{"name": "GeForce RTX 4060", "vram_gb": 8, "slug": "rtx-4060"}],
                "cpu": [{"name": "Ryzen 5 1600", "slug": "ryzen-5-1600"}],
            }
            return httpx.Response(200, json={"results": data[params["type"]]})
        assert params["cpu"] == "ryzen-5-1600"
        if params["preset"] == error_preset:
            return httpx.Response(429)
        if fail:
            return httpx.Response(200, json={"ok": True, "game": {"slug": params["game"]},
                "gpu": {"slug": params["gpu"]}, "cpu": {"slug": params["cpu"]},
                "resolution": None, "preset": params["preset"], "source": "prediction", "fps": 58})
        return httpx.Response(200, json={"ok": True, "game": {"slug": params["game"]}, "gpu": {"slug": params["gpu"]},
            "cpu": {"slug": params["cpu"]}, "resolution": params["res"], "preset": params["preset"],
            "source": "prediction", "basis": "model", "fps": 58, "fps_range": [47, 72]})

    path = f"/api/games/{CYBERPUNK}/fps?resolution=1440p"
    with client(tmp_path, handler) as web:
        use_gpu(web)
        rows = web.get(path).json()
        assert rows[0]["source"] == "PCGameBenchmarks"
        assert rows[1]["range"] == [47, 72] and rows[1]["status"] == "estimated"
        with sqlite3.connect(tmp_path / "app.sqlite3") as db:
            db.execute("UPDATE records SET updated=1 WHERE namespace='fpshq'")
    fail = True
    with client(tmp_path, handler) as web:
        rows = web.get(path).json()
        assert rows[0]["source"] == "PCGameBenchmarks" and rows[1]["stale"]


def test_groq_schema_and_suggestion_validation(tmp_path, monkeypatch):
    game = {"tiers": {"minimum": parse("<p>Requires at least 12 GB RAM.</p>")}}
    invalid = Suggestion(tier="minimum", component="ram", quote="Requires at least 20 GB RAM.")
    valid = Suggestion(tier="minimum", component="ram", quote="Requires at least 12 GB RAM.")
    assert validate_suggestions(game, [invalid]) == []
    assert validate_suggestions(game, [valid]) == ["ram"]

    async def unexpected_fps(*args):
        pytest.fail("The explanation must not fetch the app's FPS data")

    monkeypatch.setattr(Providers, "fps", unexpected_fps)
    steam = copy.deepcopy(STEAM_FIXTURE)
    steam[CYBERPUNK]["data"]["pc_requirements"]["recommended"] += "<p>Additional Notes: 123FPS target</p>"
    failed = True
    contexts = []
    estimates = {
        resolution: {preset: {"min_fps": low - offset, "max_fps": high - offset}
                     for preset, low, high in (("low", 90, 110), ("medium", 75, 95),
                                               ("high", 60, 80), ("ultra", 45, 60))}
        for resolution, offset in (("1080p", 0), ("1440p", 15), ("4K", 30))
    }
    estimates["4K"]["ultra"] = None
    content = {"summary": "Check the unresolved components.", "estimates": estimates,
               "estimate_note": "Crowded areas may reduce performance.",
               "recommendation": {"resolution": "1080p", "preset": "high", "reason": "Good balance of quality and speed."},
               "suggestions": []}

    def handler(request):
        nonlocal failed
        if request.url.host == "store.steampowered.com":
            return httpx.Response(200, json=steam)
        if request.url.host == "fpshq.com":
            assert request.url.path != "/api/v1/fps"
            return httpx.Response(503)
        assert request.headers["authorization"] == "Bearer fixture"
        body = json.loads(request.content)
        assert body["response_format"]["json_schema"]["strict"] is True
        assert body["model"] == "openai/gpt-oss-120b"
        assert "fixture" not in request.content.decode()
        contexts.append(json.loads(body["messages"][1]["content"]))
        if failed:
            return httpx.Response(429)
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(content)}}]})

    with client(tmp_path, handler, groq_key="fixture") as web:
        use_gpu(web)
        path = f"/api/games/{CYBERPUNK}/explain"
        assert web.post(path).status_code == 503
        failed = False
        explanation = {key: value for key, value in content.items() if key != "suggestions"}
        explanation["recommendation"] = {**explanation["recommendation"], "reason": "Estimated 60-80 FPS at native resolution. Targets at least 60 FPS."}
        explanation.update(stale=False, tiers=None, accepted=[])
        assert web.post(path).json() == explanation
        context = contexts[-1]
        assert context["pc"]["gpu"] == GPU["name"] and context["pc"]["cpu"] == PROFILE["cpu"]
        assert context["tiers"]["recommended"]["requirements"]["ram"] == "16 GB RAM"
        assert "expected_fps" not in context
        assert "publisher_target" not in context["tiers"]["recommended"]
        assert "123FPS" not in json.dumps(context)
        assert web.post(path).json() == explanation
        assert len(contexts) == 2
        assert web.put("/api/pc", json={"gpu_override": "Unknown graphics adapter"}).status_code == 200
        bad_range = estimates["1080p"].pop("medium")
        assert web.post(path).status_code == 503
        estimates["1080p"]["medium"] = {"min_fps": 100, "max_fps": 40}
        assert web.post(path).status_code == 503
        estimates["1080p"]["medium"] = bad_range
        assert web.post(path).json() == explanation
        assert contexts[-1]["pc"]["gpu"] == "Unknown graphics adapter"


def test_overlay_does_not_inherit_another_gpus_vram():
    result = selected_profile(INVENTORY, {"gpu_id": "nvidia", "gpu_override": "RTX 3060"})
    assert result["gpu"]["vram"] is None and result["gpu"]["dx12"] is None


def test_cpu_override_preserves_features_for_the_detected_model():
    inventory = {**INVENTORY, "sse42": True, "cpu_cores": 6}
    same = selected_profile(inventory, {"cpu_override": inventory["cpu"].lower()})
    other = selected_profile(inventory, {"cpu_override": "Ryzen 5 7600"})
    assert same["sse42"] is True and same["cpu_cores"] == 6
    assert other["sse42"] is None and other["cpu_cores"] is None


def test_league_profile_with_duplicate_gpus_and_reserved_vram(tmp_path, monkeypatch):
    card = {"id": "gpu0", "name": "NVIDIA GeForce GTX 1660 SUPER", "vram": 6255804416}
    inventory = {**INVENTORY, "cpu": "AMD Ryzen 5 5600 6-Core Processor",
                 "sse42": False, "tpm2": False, "edition": "Core",
                 "gpus": [card, {**card, "id": "gpu1"}], "drives": [PROFILE["drive"]]}
    monkeypatch.setattr("app.hardware.drive_free", lambda drive: drive["free"])
    app = create_app(tmp_path / "app.sqlite3", scanner=lambda: inventory, offline=True)
    with TestClient(app, base_url=ORIGIN, headers=HEADERS) as web:
        match = web.get("/api/games", params={"q": "League of Legends"}).json()[0]
        path = f'/api/games/{match["id"]}'
        game = web.get(path + "/compatibility").json()
        assert game["game"]["source"] == "Riot Games"
        assert game["profile"]["gpu"]["id"] == "gpu0"
        assert game["tiers"]["minimum"]["target"] == "Low at 1024 × 768"
        for tier in game["tiers"].values():
            assert tier["status"] == "pass"
            assert [row["key"] for row in tier["rows"]] == ["cpu", "gpu", "ram", "os", "storage"]
            assert {row["key"]: row["score_source"] for row in tier["rows"]}["gpu"] == "PCGameBenchmarks"
        rows = web.get(path + "/fps").json()
        assert rows[2]["cap"] and rows[2]["fps"] == 360
        assert rows[3]["range"] == [292, 360]
        assert all(row["status"] == "estimated" for row in web.get(path + "/fps?resolution=4K").json())


def test_scaled_fps_preserves_model_and_engine_caps():
    row = {"fps_1080p_high_rtx_4060": "60", "engine_fps_cap": "60"}
    assert csv_fps(row, GPU, "1080p", "Low")["cap"]
    assert csv_fps(row, GPU, "1440p", "High")["range"] == [43, 60]
    assert csv_fps({"fps_1080p_high_rtx_4060": "60"}, GPU, "1440p", "High")["fps"] == 43


@pytest.mark.parametrize(("requirement", "expected"), [
    ("Requires at least 64 GB RAM.", "fail"),
    ("Requires at least 12 GB RAM.", "pass"),
    ("Requires 120 GB available space.", "fail"),
    ("Requires an unsupported hardware feature.", "pass"),
])
def test_unlabelled_mandatory_requirements(requirement, expected):
    tier = parse("Processor: AMD Ryzen 5 1600<br>" + requirement)
    result = evaluate(tier, PROFILE, {})
    assert result["status"] == expected
    assert len(result["rows"]) == (1 if "hardware feature" in requirement else 2)


@pytest.mark.parametrize("feature", ["AVX", "AVX2", "SSE 4.2"])
def test_cpu_instruction_requirements(feature):
    tier = parse(f"Processor: AMD Ryzen 5 1600 ({feature} required)")
    flag = feature.lower().replace(" ", "").replace(".", "")
    for value, expected in [(True, "pass"), (False, "fail"), (None, "unknown")]:
        result = evaluate(tier, {**PROFILE, "cpu_features": {flag: value}}, {})
        assert result["status"] == expected
        assert feature in result["rows"][0]["requirement"]


@pytest.mark.parametrize(("text", "expected"), [
    ("100 GB available space (SSD recommended)", "pass"),
    ("100 GB available space (recommended SSD)", "pass"),
    ("100 GB available space (SSD optional)", "pass"),
    ("100 GB SSD", "pass"), ("100 GB available space (SSD required)", "pass"),
    ("300 GB available space (SSD recommended)", "fail"),
])
def test_optional_and_required_storage(text, expected):
    profile = {**PROFILE, "drive": {"free": 200 * GIB, "media": "HDD"}}
    assert evaluate(parse("Storage: " + text), profile, {})["status"] == expected


@pytest.mark.parametrize(("build", "expected"), [("22000", "fail"), ("22621", "pass"), (None, "unknown")])
def test_windows_11_build_requirement(build, expected):
    tier = parse("OS: Windows 11 build 22621+")
    assert evaluate(tier, {**PROFILE, "build": build}, {})["status"] == expected
    assert evaluate(parse("OS: Windows 10 build 19041+ or Windows 11"), PROFILE, {})["status"] == "pass"


def test_ai_matrix_rejects_increasing_ranges():
    from app.main import FpsEstimates
    from pydantic import ValidationError
    matrix = {resolution: {preset: {"min_fps": 30, "max_fps": 50} for preset in
                          ("low", "medium", "high", "ultra")} for resolution in ("1080p", "1440p", "4K")}
    FpsEstimates.model_validate(matrix)
    for resolution, preset in (("4K", "low"), ("1080p", "ultra")):
        bad = copy.deepcopy(matrix)
        bad[resolution][preset] = {"min_fps": 60, "max_fps": 80}
        with pytest.raises(ValidationError):
            FpsEstimates.model_validate(bad)
    matrix["1080p"]["medium"] = None
    matrix["1080p"]["high"] = {"min_fps": 40, "max_fps": 50}
    with pytest.raises(ValidationError):
        FpsEstimates.model_validate(matrix)


def test_gpu_simulation_settings_roundtrip_and_reset(tmp_path):
    with client(tmp_path, offline=True) as web:
        response = web.put("/api/pc", json={"gpu_override": "GeForce RTX 4060", "gpu_vram_gb": 8, "gpu_directx": "12"})
        assert response.status_code == 200
        gpu = response.json()["profile"]["gpu"]
        assert gpu["vram"] == 8 * GIB and all(gpu[key] for key in ("dx10", "dx11", "dx12"))
        assert web.get("/api/pc").json()["settings"]["gpu_vram_gb"] == 8
        assert web.put("/api/pc", json={"gpu_vram_gb": 8}).status_code == 422
        assert web.put("/api/pc", json={"gpu_override": "test", "gpu_vram_gb": -1}).status_code == 422
        unknown = web.put("/api/pc", json={"gpu_override": "Different GPU"}).json()["profile"]["gpu"]
        assert unknown["vram"] is None and unknown["dx12"] is None
        reset = web.put("/api/pc", json={}).json()["profile"]["gpu"]
        assert reset["name"] == GPU["name"] and reset["vram"] == GPU["vram"]


def test_measured_fps_reports_cpu_match():
    data = json.loads((ROOT / "data/benchmarks.json").read_bytes())
    game = {"name": "Cyberpunk 2077", "year": 2020}
    gpu = {"name": "GeForce RTX 2080 Ti", "vram": 11 * GIB}
    assert measured_rows(data, game, gpu, "1080p", "Ryzen 7 9800X3D")["High"]["cpu_match"] is True
    assert measured_rows(data, game, gpu, "1080p", "Intel Core i5-2500K")["High"]["cpu_match"] is False
    assert measured_rows(data, game, gpu, "1080p", None)["High"]["cpu_match"] is None


@pytest.mark.parametrize(("low", "high", "recommended_preset", "kept"), [
    (20, 10, "low", False), (60, 40, "high", False), (40, 30, "high", True), (60, 40, "low", True),
])
def test_ai_recommendation_obeys_estimated_floor(tmp_path, low, high, recommended_preset, kept):
    estimates = {resolution: {preset: {"min_fps": value, "max_fps": value + 10}
                              for preset, value in (("low", low), ("medium", low), ("high", high), ("ultra", high))}
                 for resolution in ("1080p", "1440p", "4K")}
    content = {"summary": "Test", "estimates": estimates, "estimate_note": "Test",
               "recommendation": {"resolution": "1080p", "preset": recommended_preset, "reason": "Steady 60 FPS"},
               "suggestions": []}
    def handler(request):
        if request.url.host == "store.steampowered.com":
            return httpx.Response(200, json=STEAM_FIXTURE)
        if request.url.host == "api.groq.com":
            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(content)}}]})
        return httpx.Response(503)
    with client(tmp_path, handler, groq_key="fixture") as web:
        response = web.post(f"/api/games/{CYBERPUNK}/explain")
        assert response.status_code == 200
        recommendation = response.json()["recommendation"]
        assert (recommendation is not None) is kept
        if kept:
            assert "Steady 60 FPS" not in recommendation["reason"]
            assert ("trade-off" in recommendation["reason"]) is (low < 60)


def test_multiple_windows_build_requirements():
    tier = parse("OS: Windows 10 build 19041+ or Windows 11 build 22621+")
    assert evaluate(tier, {**PROFILE, "build": "22000"}, {})["status"] == "fail"
    assert evaluate(tier, {**PROFILE, "build": "22621"}, {})["status"] == "pass"
    assert evaluate(tier, {**PROFILE, "os": "Windows 10", "build": "19041"}, {})["status"] == "pass"

def test_laptop_fps_matches_intel_provider_search_spelling(tmp_path):
    import asyncio

    requests = []

    def handler(request):
        params = request.url.params
        if request.url.path.endswith("/search"):
            items = {
                "game": [{"name": "It Takes Two", "slug": "it-takes-two"}],
                "gpu": [{"name": "GeForce RTX 4060 Laptop", "slug": "geforce-rtx-4060-laptop"}],
                "cpu": ([{"name": "Core i7-13620H", "slug": "core-i7-13620h"}]
                        if params["q"] == "i7-13620h" else []),
            }
            return httpx.Response(200, json={"results": items[params["type"]]})
        requests.append(dict(params))
        return httpx.Response(200, json={"ok": True, "game": {"slug": params["game"]},
            "gpu": {"slug": params["gpu"]}, "cpu": {"slug": params["cpu"]},
            "resolution": params["res"], "preset": params["preset"],
            "source": "prediction", "basis": "model", "fps": 80, "fps_range": [60, 100]})

    async def lookup():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as session:
            store = Storage(tmp_path / "fps.sqlite3")
            store.initialize()
            provider = Providers(store, session, {})
            profile = {"cpu": "Intel Core i7-13620H",
                       "gpu": {"name": "NVIDIA GeForce RTX 4060 Laptop GPU", "vram": 8 * GIB}}
            return await provider.fps({"id": "1426210", "name": "It Takes Two"}, profile, "1080p")

    rows = asyncio.run(lookup())
    assert len(rows) == 4 and all(row["status"] == "estimated" for row in rows)
    assert all(row["range"] == [60, 100] for row in rows)
    assert len(requests) == 4
    assert all(request["gpu"] == "geforce-rtx-4060-laptop" and
               request["cpu"] == "core-i7-13620h" for request in requests)

def test_fpshq_slow_lookup_timeout_and_transient_retry(tmp_path):
    import asyncio

    attempts = []

    def handler(request):
        attempts.append(request)
        assert request.extensions["timeout"]["read"] == 25
        if len(attempts) == 1:
            raise httpx.ReadTimeout("Temporary slow response", request=request)
        return httpx.Response(200, json={"results": []})

    async def lookup():
        store = Storage(tmp_path / "retry.sqlite3")
        store.initialize()
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler), timeout=5) as session:
            provider = Providers(store, session, {})
            return await provider._search("rtx 4060 laptop", "gpu")

    assert asyncio.run(lookup()) == []
    assert len(attempts) == 2


def test_platform_requirements_and_recommended_inference():
    from app.main import compatibility

    minimum = parse("CPU: Desktop: Intel Core i3-530 or AMD FX-4100<br>"
                    "Laptop: Intel Core i3-330M or AMD A6-5200 & SSSE3")
    recommended = parse("CPU: Desktop: Intel Core i5-9600 or AMD Ryzen 5 2600 "
                        "Laptop: Intel Core i5-1035G7 or AMD Ryzen 7 3750H")
    game = {"tiers": {"minimum": minimum, "recommended": recommended}, "partial": False}
    profile = {"device": "desktop", "cpu": "AMD Ryzen 5 5600 6-Core Processor", "cpu_features": {"ssse3": True}}
    scores = {"cpu": {"ryzen 5 5600": [{"score": 200}], "ryzen 5 2600": [{"score": 100}]}}
    row = compatibility(game, profile, scores)["minimum"]["rows"][0]
    assert row["status"] == "pass" and "Inferred" in row["score_source"]
    assert "Laptop:" in row["requirement"]
    for flag, status in [(False, "fail"), (None, "unknown")]:
        pc = {**profile, "cpu_features": {"ssse3": flag}}
        assert compatibility(game, pc, scores)["minimum"]["status"] == status
    scores["cpu"]["fx 4100"] = [{"score": 90}]
    assert compatibility(game, profile, scores)["minimum"]["rows"][0]["score_source"] == "FPSHQ"
    laptop = {**profile, "gpu_selection": "laptop"}
    assert compatibility(game, laptop, scores)["minimum"]["status"] == "unknown"
    assert evaluate(minimum, {**laptop, "cpu": "AMD A6-5200"}, {})["status"] == "pass"
    scores["cpu"]["fx 4100"][0]["score"] = 300
    assert compatibility(game, profile, scores)["minimum"]["status"] == "unknown"


def test_platform_gpu_alternatives_and_shared_memory():
    tier = parse("GPU: Desktop: NVIDIA GeForce RTX 2060 or AMD Radeon RX 5600 XT "
                 "Laptop: NVIDIA GeForce RTX 2060 Mobile or AMD Radeon RX 6600M 2 GiB VRAM")
    pc = {"device": "desktop", "gpu": {"name": "AMD Radeon RX 5600 XT", "vram": 4 * GIB}}
    assert evaluate(tier, pc, {})["status"] == "pass"
    assert evaluate(tier, {**pc, "device": "laptop"}, {})["status"] == "unknown"
    pc["gpu"]["vram"] = GIB
    assert evaluate(tier, pc, {})["status"] == "fail"


def test_gpu_memory_alternatives_use_bundled_model_range():
    tier = parse("GPU: Nvidia GTX 1060 (6 GB) / AMD Radeon RX 580 (8 GB)")
    rankings = {"offline": reference_scores()}
    gpu = {"name": "NVIDIA GeForce GTX 1660 SUPER", "vram": 6 * GIB}
    [row] = evaluate(tier, {"gpu": gpu}, rankings)["rows"]
    assert row["status"] == "pass" and row["score_source"] == "PCGameBenchmarks"
    assert all(text in row["reason"] for text in ("GTX 1060", "10,055", "26%", "6 GB VRAM"))
    assert evaluate(tier, {"gpu": {**gpu, "vram": 4 * GIB}}, rankings)["status"] == "fail"
    assert evaluate(tier, {"gpu": {**gpu, "vram": None}}, rankings)["status"] == "unknown"
    [unknown] = evaluate(tier, {"gpu": gpu}, {})["rows"]
    assert unknown["status"] == "unknown" and "exceeds your score" not in unknown["reason"]


def test_gpu_missing_variant_requires_consistent_scores_and_prefers_exact():
    tier = parse("Graphics: RTX 2060 (8GB)")
    profile = {"gpu": {"name": "RTX 3060", "vram": 12 * GIB}}
    actual, target = gpu_identity("RTX 3060"), gpu_identity("RTX 2060")
    scores = {"gpu": {actual: [{"score": 110}], target: [
        {"score": 100, "vram": 6 * GIB}, {"score": 120, "vram": 12 * GIB}]}}
    for score, expected in [(110, "unknown"), (130, "pass"), (90, "fail")]:
        scores["gpu"][actual][0]["score"] = score
        assert evaluate(tier, profile, scores)["status"] == expected
    scores["offline"] = {"gpu": {actual: [{"score": 130}], target: [{"score": 100, "vram": 8 * GIB}]}}
    [row] = evaluate(tier, profile, scores)["rows"]
    assert row["status"] == "pass" and row["score_source"] == "PCGameBenchmarks"


@pytest.mark.parametrize("media,free,status", [("SSD", 150, "pass"), ("SSD", 59, "fail"),
                                              ("HDD", 150, "pass"), (None, 150, "pass"), (None, 60, "pass"), (None, 59, "fail")])
def test_storage_media_between_amount_and_unit(media, free, status):
    tier = parse("Storage: 60 SSD GB available space")
    row = evaluate(tier, {"drive": {"free": free * GIB, "media": media}}, {})["rows"][0]
    assert row["space"]["needed"] == 60 * GIB
    assert row["status"] == status
    assert row["reason"] is None


@pytest.mark.parametrize("requirement,status", [("Dual Core 2.4 GHz", "pass"), ("Quad Core 2.4ghz", "pass"),
                                                ("12 cores", "fail"), ("5 GHz", "fail")])
def test_saved_cpu_specs_fallback(requirement, status):
    profile = {"cpu": "Intel Core i7-13620H", "cpu_cores": None, "cpu_clock_mhz": None}
    assert evaluate(parse("Processor: " + requirement), profile, {})["status"] == status
