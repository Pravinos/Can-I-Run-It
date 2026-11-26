"""Create a compact CPU reference from Blender's CC0 Open Data snapshot."""

import argparse
import csv
import json
import math
import re
from collections import defaultdict
from pathlib import Path
from statistics import median
from zipfile import ZipFile

from app.compatibility import cpu_identity

VERSIONS = ("4.5", "3.6")
SCENES = {"monster", "junkshop", "classroom"}


def collect(archive):
    scores = defaultdict(list)
    with ZipFile(archive) as snapshot:
        member = next(name for name in snapshot.namelist() if name.endswith(".jsonl"))
        with snapshot.open(member) as source:
            for line in source:
                if b'"device_type": "CPU"' not in line or not any(
                    f'"version": "{version}.'.encode() in line for version in VERSIONS
                ):
                    continue
                runs = defaultdict(dict)
                for result in json.loads(line)["data"]:
                    device = result["device_info"]
                    system = result["system_info"]
                    version = result["blender_version"]["version"]
                    scene = result["scene"]["label"]
                    score = result["stats"].get("samples_per_minute")
                    release = re.fullmatch(r"(3\.6|4\.5)\.\d+(?: LTS)?", version)
                    devices = {cpu_identity(item["name"]) for item in device["compute_devices"]
                               if item["type"] == "CPU"}
                    if (release and device["device_type"] == "CPU" and system["system"] == "Windows"
                            and system["num_cpu_sockets"] == 1 and len(devices) == 1 and None not in devices
                            and scene in SCENES and score and score > 0 and math.isfinite(score)):
                        runs[(release[1], devices.pop())][scene] = score
                for key, scenes in runs.items():
                    if scenes.keys() == SCENES:
                        scores[key].append(sum(scenes.values()))
    return scores


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    scores = collect(args.archive)
    with args.output.open("w", newline="", encoding="utf-8") as target:
        writer = csv.writer(target)
        writer.writerow(("version", "model", "median_score", "runs"))
        for (version, model), runs in sorted(scores.items(), reverse=True):
            if len(runs) >= 3:
                writer.writerow((version, model, round(median(runs), 2), len(runs)))


if __name__ == "__main__":
    main()
