import copy
import time

import httpx
import pytest
from fastapi.testclient import TestClient

from app.laptop_catalog import BASE, LaptopCatalogError, parse_search, parse_specs
from app.main import ORIGIN, create_app
from app.storage import Storage
from test_laptops import BODY, HEADERS, HOST

URL = BASE + "/MSI-Cyborg-15-A13VF.739201.0.html"
SEARCH = f'<p id="results">1 notebooks found.</p><table id="search"><tr><td><a href="{URL}">MSI Cyborg 15 A13VF</a></td></tr></table>'
SPECS = '''<div class="specs_whole"><div class="specs_header">MSI Cyborg 15 A13VF</div>
<div class="specs_element"><div class="specs">Processor</div><div class="specs_details"><a>Intel Core i7-13620H</a> 10 cores</div></div>
<div class="specs_element"><div class="specs">Graphics adapter</div><div class="specs_details"><a>NVIDIA GeForce RTX 4060 Laptop GPU</a> - 8&nbsp;GB VRAM, 45 W TDP</div></div>
<div class="specs_element"><div class="specs">Memory</div><div class="specs_details">16&nbsp;GB DDR5</div></div>
<div class="specs_element"><div class="specs">Operating System</div><div class="specs_details">Microsoft Windows 11 Home</div></div></div>'''
CANDIDATE = parse_search(SEARCH)[0]


def client(tmp_path, handler=None, offline=False):
    transport = httpx.MockTransport(handler) if handler else None
    return TestClient(create_app(tmp_path / "app.sqlite3", transport=transport,
                                 scanner=lambda: copy.deepcopy(HOST), groq_key="", offline=offline),
                      base_url=ORIGIN, headers=HEADERS)


def test_live_search_import_and_offline_cache_survive_restart(tmp_path):
    calls = []

    def handler(request):
        calls.append(request)
        assert request.url.host == "www.notebookcheck.net"
        if request.url.path == "/Laptop-Search.8223.0.html":
            assert request.url.params["model"] == "MSI Cyborg 15 A13VF"
            return httpx.Response(200, text=SEARCH, headers={"Content-Type": "text/html"})
        assert str(request.url) == URL
        return httpx.Response(200, text=SPECS, headers={"Content-Type": "text/html"})

    search_url = "/api/laptops?source=online&q=MSI%20Cyborg%2015%20A13VF"
    with client(tmp_path, handler) as web:
        result = web.get(search_url).json()
        assert result["total"] == 1 and not result["cached"]
        assert result["configurations"][0]["needs_details"]
        assert web.get(search_url).json()["cached"]
        # A search result alone is insufficient to create a profile.
        assert web.post("/api/profiles/laptop", json={**BODY, "configuration_id": "nbc-739201"}).status_code == 404
        detail = web.get("/api/laptops/nbc-739201").json()["configuration"]
        assert detail["cpu"] == "Intel Core i7-13620H" and detail["ram_gb"] == 16
        assert detail["vram_gb"] == 8 and detail["tgp_w"] == 45
        assert detail["source_url"] == URL
        assert len(calls) == 2
        saved = web.post("/api/profiles/laptop", json={**BODY, "configuration_id": "nbc-739201"}).json()
        assert saved["laptop"]["source_name"] == "Notebookcheck"
        assert saved["laptop"]["retrieved_at"] == detail["retrieved_at"]
        assert saved["profile"]["drive"]["media"] is None
        assert saved["profile"]["drive"]["free"] is None
        assert web.post(f'/api/profiles/{saved["id"]}/restore').json()["profile"]["gpu"]["tgp_w"] == 45
    with client(tmp_path, offline=True) as web:
        assert web.get(search_url).json()["cached"]
        assert web.get("/api/laptops/nbc-739201").json()["cached"]
        assert web.get("/api/pc").json()["profile"]["cpu"] == "Intel Core i7-13620H"
        assert web.get("/api/laptops?source=online&q=Uncached").status_code == 503
        assert web.get("/api/laptops?source=bundled").json()["total"] == 6


def test_source_failure_uses_stale_cache_and_rate_limits_retries(tmp_path):
    available = True
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(200, text=SEARCH if request.url.path.endswith("8223.0.html") else SPECS,
                              headers={"Content-Type": "text/html"}) if available else httpx.Response(429)

    with client(tmp_path, handler) as web:
        web.get("/api/laptops?source=online&q=Cyborg")
        web.get("/api/laptops/nbc-739201")
        with Storage(tmp_path / "app.sqlite3").connect() as db:
            db.execute("UPDATE records SET updated=0 WHERE namespace IN ('laptop-search', 'laptop-details')")
        available = False
        result = web.get("/api/laptops?source=online&q=Cyborg").json()
        assert result["cached"] and result["stale"] and result["message"]
        detail = web.get("/api/laptops/nbc-739201").json()
        assert detail["stale"] and detail["configuration"]["tgp_w"] == 45
        assert web.get("/api/laptops?source=online&q=Different").status_code == 503
        assert len(calls) == 3  # Further retries during the cooldown never reach the provider.


def test_source_parsing_rejects_ambiguous_or_foreign_content():
    assert parse_search('<p id="results">0 notebooks found.</p>') == []
    assert parse_search(SEARCH.replace(URL, "https://evil.example/Model.123.0.html")) == []
    assert parse_search(SEARCH.replace(URL, BASE + "/MSI-Cyborg.1.0.html?redirect=evil")) == []
    with pytest.raises(LaptopCatalogError):
        parse_search("<html>Source temporarily unavailable</html>")
    for html in (SPECS + SPECS, SPECS.replace(" Laptop GPU", ""), SPECS.replace("Intel Core i7-13620H", "Up to Intel Core i7")):
        with pytest.raises(LaptopCatalogError):
            parse_specs(html, CANDIDATE, time.time())
    item = parse_specs(SPECS.replace("8&nbsp;GB VRAM", "Shared memory").replace("16&nbsp;GB DDR5", "Unspecified"), CANDIDATE, time.time())
    assert item["vram_gb"] is None and item["ram_gb"] is None


def test_untrusted_ids_redirects_and_oversized_responses_are_not_followed(tmp_path):
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(302, headers={"location": "http://127.0.0.1/private"})

    with client(tmp_path, handler) as web:
        assert web.get("/api/laptops/nbc-123").status_code == 503
        assert web.get("/api/laptops/not-an-id").status_code == 503
        assert not calls
        assert web.get("/api/laptops?source=online&q=Cyborg").status_code == 503
        assert len(calls) == 1
    with client(tmp_path, lambda request: httpx.Response(200, content=b"x" * 2_000_001, headers={"Content-Type": "text/html"})) as web:
        assert web.get("/api/laptops?source=online&q=Oversize").status_code == 503


def test_import_processor_and_drive_details():
    from app.laptops import LaptopProfileRequest, laptop_snapshot

    html = SPECS.replace("10 cores", "10 cores / 16 threads, 2.4 - 4.9 GHz").replace(
        "Operating System", "Harddisk").replace("Microsoft Windows 11 Home", "512 GB NVMe")
    item = parse_specs(html, CANDIDATE, time.time())
    profile = laptop_snapshot(item, LaptopProfileRequest(**BODY))["profile"]
    assert profile["cpu_cores"] == 10
    assert profile["cpu_clock_mhz"] == 4900
    assert profile["drive"]["media"] == "SSD"
