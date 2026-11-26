import csv
import json
import re
from functools import lru_cache
from pathlib import Path

from .compatibility import COMPONENTS, GIB, cpu_identity, gpu_identity

DATA = Path(__file__).resolve().parent.parent / "data"


@lru_cache(maxsize=1)
def reference_scores():
    cpu, gpu = {}, {}
    with (DATA / "cpu-reference.csv").open(encoding="utf-8", newline="") as stream:
        for item in csv.DictReader(stream):
            if identity := cpu_identity(item["name"]):
                cpu.setdefault(identity, []).append({"score": int(item["single_core"])})
    with (DATA / "gpus.csv").open(encoding="utf-8", newline="") as stream:
        for item in csv.DictReader(stream):
            name = item["name"]
            identity = gpu_identity(name)
            if not identity or not item["g3d_mark"].isdigit():
                continue
            expected = {"desktop": "Desktop", "mobile": "Mobile"}.get(identity[1])
            if expected and item["type"] != expected:
                continue
            # Drop engineering samples and duplicate driver-specific entries.
            if re.search(r"\b(?:engineering|manual|prototype|sample|radeont)\b|\bryzen\b.*\bwith\b", name, re.I):
                continue
            memory = re.search(r"\b(\d+)\s*GB\b", name, re.I)
            gpu.setdefault(identity, []).append({"score": int(item["g3d_mark"]),
                                                 "vram": int(memory[1]) * GIB if memory else None})
    return {"cpu": cpu, "gpu": gpu}


@lru_cache(maxsize=1)
def cpu_rendering_scores():
    versions = {}
    with (DATA / "cpu-rendering.csv").open(encoding="utf-8", newline="") as stream:
        for item in csv.DictReader(stream):
            dataset = versions.setdefault(item["version"], {"cpu": {}})
            dataset["cpu"][item["model"]] = [{"score": float(item["median_score"])}]
    return versions


@lru_cache(maxsize=1)
def publisher_requirements():
    data = json.loads((DATA / "publisher-requirements.json").read_bytes())
    for game in data.values():
        for tier in game["tiers"].values():
            tier["text"] = "\n".join(f"{COMPONENTS[key]}: {value}" for key, value in tier["fields"].items())
            tier["text"] += "\nPublisher target: " + tier["target"]
    return data
