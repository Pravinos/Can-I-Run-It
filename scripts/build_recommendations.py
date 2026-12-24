"""Build the offline index from FronkonGames games.csv (revision in README)."""
import csv
import gzip
import json
import sys
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"


def build(source):
    csv.field_size_limit(16_000_000)
    with (DATA / "games.csv").open(encoding="utf-8-sig", newline="") as stream:
        ids = {row["steam_appid"] for row in csv.DictReader(stream)} - {""}
    records = {}
    with open(source, encoding="utf-8-sig", newline="") as stream:
        for row in csv.DictReader(stream):
            key = row["AppID"]
            if key not in ids:
                continue
            tags, genres, developers = [
                [value.strip() for value in row[field].split(",") if value.strip()]
                for field in ("Tags", "Genres", "Developers")
            ]
            if not tags and not genres:
                continue
            records[key] = dict(tags=tags[:20], genres=genres, developer=developers[0] if developers else "",
                                positive=int(row["Positive"] or 0), negative=int(row["Negative"] or 0))
    blob = json.dumps(records, separators=(",", ":"), sort_keys=True).encode()
    (DATA / "recommendations.json.gz").write_bytes(gzip.compress(blob, mtime=0))
    print(len(records), "games,", sum(bool(row["tags"]) for row in records.values()), "tagged")


if __name__ == "__main__":
    build(sys.argv[1])
