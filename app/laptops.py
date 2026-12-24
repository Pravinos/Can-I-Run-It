"""Offline, source-attributed laptop configurations and independent profile snapshots."""

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

GIB = 1024 ** 3


class LaptopProfileRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    configuration_id: str = Field(min_length=1, max_length=100)
    name: str = Field(min_length=1, max_length=80)
    ram_gb: int = Field(ge=1, le=512)
    os: Literal["Windows 11 Home", "Windows 11 Pro", "Windows 10 Home", "Windows 10 Pro", "Unknown"]
    free_space_gb: float | None = Field(None, ge=0, le=65536, allow_inf_nan=False)


@lru_cache(maxsize=1)
def catalog():
    return json.loads((Path(__file__).resolve().parent.parent / "data/laptops.json").read_text(encoding="utf-8"))


def search_laptops(query):
    normalize = lambda value: re.sub(r"[^a-z0-9]+", "", value.casefold())
    tokens = [normalize(token) for token in query.split() if normalize(token)]
    items = catalog()["configurations"]
    matches = [item for item in items if all(token in normalize(" ".join(
        str(item[key]) for key in ("brand", "model", "sku", "cpu", "gpu", "region")
    )) for token in tokens)]
    return {"configurations": matches[:30], "total": len(matches), "catalog_total": len(items),
            "verified_on": catalog()["verified_on"]}


def laptop_snapshot(item, body):
    # Unknown capabilities remain unknown; never copy them from the host PC.
    profile = {"cpu": item["cpu"], "cpu_cores": item.get("cpu_cores"), "cpu_clock_mhz": item.get("cpu_clock_mhz"),
               "gpu": {"id": None, "name": item["gpu"], "vram": round(item["vram_gb"] * GIB) if item["vram_gb"] is not None else None,
                       "tgp_w": item["tgp_w"], "dx10": None, "dx11": None, "dx12": None},
               "gpu_selection": "laptop", "ram": body.ram_gb * GIB,
               "os": None if body.os == "Unknown" else body.os,
               "arch": "64-bit" if body.os != "Unknown" else None,
               "build": None, "edition": None, "sse42": None, "tpm2": None,
               "drive": {"id": "Laptop drive", "media": item.get("storage_type", "SSD"), "total": None,
                         "free": None if body.free_space_gb is None else round(body.free_space_gb * GIB)}}
    return {"name": body.name, "kind": "laptop", "profile": profile, "settings": {},
            "laptop": {**item, "verified_on": item.get("verified_on", catalog()["verified_on"])}}
