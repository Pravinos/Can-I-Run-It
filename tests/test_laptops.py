import copy
from urllib.parse import urlparse

from fastapi.testclient import TestClient

from app.compatibility import GIB, gpu_identity
from app.laptops import catalog
from app.main import ORIGIN, create_app
from app.providers import csv_fps
from app.storage import Storage

HEADERS = {"X-Requested-With": "CanIRunIt", "Origin": ORIGIN}
HOST = {"cpu": "AMD Ryzen 5 1600", "ram": 32 * GIB, "os": "Windows 11 Pro", "arch": "64-bit",
        "errors": [], "gpus": [{"id": "gpu", "name": "NVIDIA GeForce RTX 4060", "vram": 8 * GIB}],
        "drives": [{"id": "C:", "free": 200 * GIB, "media": "SSD"}]}
BODY = {"configuration_id": "asus-fa507nv-ds71-ca", "name": "My laptop", "ram_gb": 16,
        "os": "Windows 11 Home", "free_space_gb": None}


def client(tmp_path):
    return TestClient(create_app(tmp_path / "app.sqlite3", scanner=lambda: copy.deepcopy(HOST),
                                 groq_key="", offline=True), base_url=ORIGIN, headers=HEADERS)


def test_catalog_is_attributed_unique_and_mobile():
    items = catalog()["configurations"]
    assert len({item["id"] for item in items}) == len(items)
    for item in items:
        assert gpu_identity(item["gpu"])[1] == "mobile"
        assert item["sku"] and item["region"] and item["ram_gb"] > 0 and item["vram_gb"] > 0
        assert urlparse(item["source_url"]).hostname in {"www.asus.com", "www.lenovo.com", "psref.lenovo.com", "storage-asset.msi.com"}


def test_search_offline_and_validation(tmp_path):
    with client(tmp_path) as web:
        assert web.get("/api/laptops").json()["total"] == len(catalog()["configurations"])
        assert web.get("/api/laptops?q=ASUS%20FA507NVDS71CA").json()["total"] == 1
        assert web.get("/api/laptops?q=unknown%20model").json()["total"] == 0
        assert web.get("/api/laptops", params={"q": "x" * 121}).status_code == 422
        for update in ({"ram_gb": 0}, {"ram_gb": 1.5}, {"ram_gb": 513}, {"free_space_gb": -1},
                       {"free_space_gb": "NaN"}, {"name": " "}, {"os": "Linux"}, {"gpu": "RTX 4090"}):
            assert web.post("/api/profiles/laptop", json={**BODY, **update}).status_code == 422
        assert web.post("/api/profiles/laptop", json={**BODY, "configuration_id": "missing"}).status_code == 404
        assert web.post("/api/profiles/laptop", json=BODY, headers={"Origin": "https://example.com"}).status_code == 403
        assert web.get("/api/profiles").json()["profiles"] == []


def test_laptop_lifecycle_does_not_inherit_host_or_desktop_fps(tmp_path, monkeypatch):
    monkeypatch.setattr("app.hardware.drive_free", lambda drive: drive.get("free"))
    with client(tmp_path) as web:
        original = web.get("/api/pc").json()
        response = web.post("/api/profiles/laptop", json=BODY)
        assert response.status_code == 201
        snapshot = response.json()
        path = "/api/profiles/" + snapshot["id"]
        assert web.get("/api/pc").json()["profile"] == original["profile"]
        active = web.post(path + "/restore").json()
        pc = active["profile"]
        assert active["active_laptop"]["id"] == snapshot["id"]
        assert pc["ram"] == 16 * GIB and pc["os"] == "Windows 11 Home"
        assert pc["drive"]["free"] is None and pc["gpu"]["id"] is None
        assert pc["gpu"]["tgp_w"] == 140
        assert csv_fps({"fps_1080p_high_rtx_4060": "100"}, pc["gpu"]) is None
        assert web.post("/api/pc/rescan").json()["profile"] == pc
        result = web.get("/api/games/1091500/result").json()
        assert result["profile"] == pc
        assert web.get("/api/games/1091500/compatibility").json()["profile"] == pc
        renamed = web.patch(path, json={"name": "Renamed laptop"}).json()
        assert renamed["saved_at"] == snapshot["saved_at"]
        assert renamed["laptop"] == snapshot["laptop"]
        duplicate = web.post("/api/profiles", json={"name": "Laptop snapshot"}).json()
        assert duplicate["kind"] == "laptop" and duplicate["settings"] == {}
        assert duplicate["profile"] == pc
    with client(tmp_path) as web:
        assert web.get("/api/pc").json()["profile"] == pc
        assert web.delete("/api/pc/laptop").json()["profile"] == original["profile"]
        web.post(path + "/restore")
        assert web.put("/api/pc", json={}).json()["active_laptop"] is None
        web.post(path + "/restore")
        web.delete(path)
        assert web.get("/api/pc").json()["profile"] == original["profile"]


def test_customized_laptop_comparison_and_library_use_snapshot(tmp_path, monkeypatch):
    monkeypatch.setattr("app.hardware.drive_free", lambda drive: drive.get("free"))
    with client(tmp_path) as web:
        host = web.post("/api/profiles", json={"name": "Host"}).json()
        laptop = web.post("/api/profiles/laptop", json={**BODY, "ram_gb": 64, "os": "Unknown", "free_space_gb": 0}).json()
        assert laptop["profile"]["os"] is None and laptop["profile"]["arch"] is None
        assert laptop["profile"]["drive"]["free"] == 0
        web.post(f'/api/profiles/{laptop["id"]}/restore')
        expected = web.get("/api/games/1091500/result").json()
        comparison = web.post("/api/comparison", json={"baseline": host["id"], "candidate": laptop["id"], "appIds": ["1091500"]}).json()
        assert comparison["games"][0]["candidate"]["tiers"] == expected["tiers"]
        assert web.get("/api/pc").json()["profile"]["ram"] == 64 * GIB
        metrics = web.post("/api/library/metrics", json={"appIds": ["1091500"]}).json()["results"][0]
        assert metrics["status"] == expected["status"]
        # The offline catalog does not invent storage requirements either.
        assert metrics["space"] == "unknown"


def test_discovery_uses_laptop_ram_and_gpu(tmp_path):
    with client(tmp_path) as web:
        store = Storage(tmp_path / "app.sqlite3")
        store.import_catalog(("name,release_year,steam_appid,min_cpu,min_gpu,min_ram_gb,rec_cpu,rec_gpu,rec_ram_gb,page_url\n"
                              "Laptop Test,2025,80001,AMD Ryzen 7 7735HS,NVIDIA GeForce RTX 4060 Laptop GPU,16,,,,\n").encode(), "test")
        laptop = web.post("/api/profiles/laptop", json=BODY).json()
        web.post(f'/api/profiles/{laptop["id"]}/restore')
        assert [item["id"] for item in web.get("/api/discover?q=Laptop").json()["games"]] == ["80001"]
        low_ram = web.post("/api/profiles/laptop", json={**BODY, "ram_gb": 8}).json()
        web.post(f'/api/profiles/{low_ram["id"]}/restore')
        assert web.get("/api/discover?q=Laptop").json()["games"] == []
