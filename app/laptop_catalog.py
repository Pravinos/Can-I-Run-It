"""Bounded, cached access to Notebookcheck's public laptop search and spec pages.

This is a public HTML source, not a contracted API. Fail closed if its structure
changes, and only fetch detail URLs discovered in its own search results.
"""

import asyncio
import hashlib
import json
import re
import time
from datetime import datetime, timezone
from urllib.parse import urljoin, urlsplit

import httpx
from bs4 import BeautifulSoup

from .compatibility import cpu_identity, gpu_identity

BASE = "https://www.notebookcheck.net"
SEARCH_URL = BASE + "/Laptop-Search.8223.0.html"
PAGE_PATH = re.compile(r"/[A-Za-z0-9_-]+\.(\d{1,10})\.0\.html")
DAY = 86400
MAX_PAGE_BYTES = 2_000_000


class LaptopCatalogError(Exception):
    pass


def plain(node):
    return " ".join(node.get_text(" ", strip=True).split()) if node else ""


def detail_url(value):
    url = urlsplit(urljoin(BASE + "/", value))
    if url.scheme != "https" or url.netloc != "www.notebookcheck.net" or url.query or url.fragment:
        return None
    match = PAGE_PATH.fullmatch(url.path)
    return ("nbc-" + match[1], BASE + url.path) if match else None


def parse_search(html):
    soup = BeautifulSoup(html, "html.parser")
    result_count = plain(soup.select_one("#results"))
    table = soup.select_one("table#search")
    if not table:
        if re.search(r"\b0 notebooks found", result_count):
            return []
        raise LaptopCatalogError("The online catalog returned an unfamiliar search page. Try again later.")
    matches = {}
    for anchor in table.select("a[href]"):
        target = detail_url(anchor["href"])
        name = plain(anchor)
        if target and 3 <= len(name) <= 180:
            key, url = target
            matches.setdefault(key, {"id": key, "name": name, "source_url": url, "source_name": "Notebookcheck",
                                     "needs_details": True})
        if len(matches) == 20:
            break
    return list(matches.values())


def parse_specs(html, candidate, retrieved_at):
    soup = BeautifulSoup(html, "html.parser")
    blocks = soup.select(".specs_whole")
    if len(blocks) != 1:
        raise LaptopCatalogError("This listing does not contain one unambiguous laptop configuration.")
    fields = {}
    for row in blocks[0].select(".specs_element"):
        label, value = row.select_one(".specs"), row.select_one(".specs_details")
        if label and value:
            fields[plain(label).casefold()] = value

    def component(field, identity):
        node = fields.get(field)
        names = list(dict.fromkeys(plain(a) for a in node.select("a") if identity(plain(a)))) if node else []
        return names[0] if len(names) == 1 and len(names[0]) <= 160 else None

    cpu = component("processor", cpu_identity)
    gpu = component("graphics adapter", gpu_identity)
    if not cpu or not gpu or gpu_identity(gpu)[1] not in {"mobile", "integrated"}:
        raise LaptopCatalogError("This listing does not identify a supported laptop CPU and GPU precisely enough to import.")
    processor = plain(fields.get("processor"))
    counts = re.findall(r"\b(\d+)\s*(?:physical\s+)?cores?\b", processor, re.I)
    cores = int(counts[0]) if len(counts) == 1 and 0 < int(counts[0]) <= 256 else None
    clocks = re.findall(r"\b(\d+(?:[.,]\d+)?)\s*(GHz|MHz)\b", processor, re.I)
    speeds = [round(float(n.replace(",", ".")) * (1000 if unit.lower() == "ghz" else 1))
              for n, unit in clocks if len(n) <= 8]
    clock = max((speed for speed in speeds if 100 <= speed <= 10000), default=None)
    gpu_text = plain(fields.get("graphics adapter"))
    memory = re.search(r"\b(\d+(?:\.\d+)?)\s*(GB|MB)\s+VRAM\b", gpu_text, re.I)
    vram = float(memory[1]) / (1024 if memory[2].upper() == "MB" else 1) if memory else None
    power = re.search(r"\b(\d+(?:\.\d+)?)\s*W\s*(?:TDP|TGP)\b", gpu_text, re.I)
    ram = re.match(r"(\d+)\s*GB\b", plain(fields.get("memory")), re.I)
    ram_gb = int(ram[1]) if ram and 1 <= int(ram[1]) <= 512 else None
    if vram is not None and not 0 <= vram <= 512:
        vram = None
    tgp = float(power[1]) if power and 0 < float(power[1]) <= 500 else None
    windows = re.search(r"\bWindows (10|11) (Home|Pro)\b", plain(fields.get("operating system")), re.I)
    name = plain(blocks[0].select_one(".specs_header")).split(" (")[0] or candidate["name"]
    name = name[:180]
    brand, _, model = name.partition(" ")
    storage = " ".join(plain(fields.get(key)) for key in ("storage", "harddisk", "hard disk", "drive"))
    return {"id": candidate["id"], "brand": brand, "model": model or name, "sku": name,
            "cpu_cores": cores, "cpu_clock_mhz": clock,
            "region": "Catalog configuration", "cpu": cpu, "gpu": gpu, "vram_gb": vram,
            "tgp_w": tgp, "ram_gb": ram_gb, "os": windows[0].title() if windows else "Unknown",
            "storage_type": "SSD" if re.search(r"\b(?:SSD|NVMe|solid[- ]state)\b", storage, re.I) else None,
            "source_url": candidate["source_url"], "source_name": "Notebookcheck", "retrieved_at": retrieved_at,
            "verified_on": datetime.fromtimestamp(retrieved_at, timezone.utc).date().isoformat(),
            "configuration_note": "This is the configuration listed by Notebookcheck. Regional versions and upgrades can differ; confirm the CPU, GPU and installed RAM before saving."}


class OnlineLaptopCatalog:
    def __init__(self, storage, client, offline=False):
        self.storage, self.client, self.offline = storage, client, offline
        self.lock = asyncio.Lock()
        self.retry_after = 0

    def remember(self, namespace, key, value, limit):
        # All caches are bounded; profiles contain their own independent copy.
        with self.storage.connect() as db:
            db.execute("INSERT OR REPLACE INTO records VALUES (?, ?, ?, ?)",
                       (namespace, key, json.dumps(value), time.time()))
            db.execute("DELETE FROM records WHERE namespace=? AND key NOT IN "
                       "(SELECT key FROM records WHERE namespace=? ORDER BY updated DESC LIMIT ?)",
                       (namespace, namespace, limit))

    async def fetch(self, url, params=None):
        if self.offline:
            raise LaptopCatalogError("Online laptop search is unavailable in offline mode.")
        if time.monotonic() < self.retry_after:
            raise LaptopCatalogError("The online catalog is temporarily unavailable. Please try again in a minute.")
        try:
            async with asyncio.timeout(15):
                async with self.client.stream("GET", url, params=params, follow_redirects=False,
                                              timeout=httpx.Timeout(12, connect=4)) as response:
                    response.raise_for_status()
                    if "text/html" not in response.headers.get("content-type", "").lower():
                        raise LaptopCatalogError("The online catalog did not return a specification page.")
                    chunks, size = [], 0
                    async for chunk in response.aiter_bytes():
                        size += len(chunk)
                        if size > MAX_PAGE_BYTES:
                            raise LaptopCatalogError("The online catalog page was too large to import.")
                        chunks.append(chunk)
                    return b"".join(chunks).decode("utf-8", errors="replace")
        except (httpx.HTTPError, TimeoutError) as error:
            self.retry_after = time.monotonic() + 60
            raise LaptopCatalogError("Notebookcheck could not be reached. Try again later or choose the offline catalog.") from error

    async def search(self, query):
        query = " ".join(query.split())
        if len(query) < 3:
            return {"configurations": [], "total": 0, "source": "online", "message": "Enter at least 3 characters and select Search laptops."}
        key = hashlib.sha256(query.casefold().encode()).hexdigest()
        async with self.lock:
            cached, updated = self.storage.get("laptop-search", key)
            if cached is not None and (self.offline or time.time() - updated < 6 * 3600):
                return {**cached, "cached": True, "stale": time.time() - updated >= 6 * 3600}
            try:
                html = await self.fetch(SEARCH_URL, {"model": query, "lang": "2"})
                candidates = await asyncio.to_thread(parse_search, html)
            except LaptopCatalogError as error:
                if cached is not None:
                    return {**cached, "cached": True, "stale": True, "message": str(error)}
                raise
            for candidate in candidates:
                self.remember("laptop-candidates", candidate["id"], candidate, 2000)
            result = {"configurations": candidates, "total": len(candidates), "source": "online",
                      "cached": False, "stale": False, "retrieved_at": time.time(), "limited": len(candidates) == 20}
            self.remember("laptop-search", key, result, 100)
            return result

    async def details(self, key):
        if not re.fullmatch(r"nbc-\d{1,10}", key):
            raise LaptopCatalogError("Search for this laptop again before selecting it.")
        async with self.lock:
            cached, updated = self.storage.get("laptop-details", key)
            if cached and (self.offline or time.time() - updated < 7 * DAY):
                return {"configuration": cached, "cached": True, "stale": time.time() - updated >= 7 * DAY}
            candidate, _ = self.storage.get("laptop-candidates", key)
            if not candidate or detail_url(candidate.get("source_url", "")) != (key, candidate.get("source_url")):
                raise LaptopCatalogError("This search result has expired. Search for the model again.")
            try:
                html = await self.fetch(candidate["source_url"])
                item = await asyncio.to_thread(parse_specs, html, candidate, time.time())
            except LaptopCatalogError as error:
                if cached:
                    return {"configuration": cached, "cached": True, "stale": True, "message": str(error)}
                raise
            self.remember("laptop-details", key, item, 500)
            return {"configuration": item, "cached": False, "stale": False}
