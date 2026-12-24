"""Local game similarity. Saved titles and feedback never leave the app."""
import gzip
import json
from collections import Counter, defaultdict
from functools import lru_cache
from math import log, sqrt
from pathlib import Path

GENERIC = {"Indie", "Early Access", "Free to Play", "Singleplayer", "Multiplayer",
           "Great Soundtrack", "Steam Achievements", "3D", "2D", "Mature", "Violent", "Nudity"}


@lru_cache(maxsize=1)
def metadata():
    with gzip.open(Path(__file__).resolve().parents[1] / "data/recommendations.json.gz") as stream:
        return json.load(stream)


@lru_cache(maxsize=1)
def features():
    games = metadata()
    counts = Counter(tag for game in games.values() for tag in game["tags"])
    index = {}
    for key, game in games.items():
        # Give distinctive, highly ranked tags more influence than broad categories.
        tags = {tag: min(4, log(len(games) / counts[tag])) / (1 + i / 12)
                for i, tag in enumerate(game["tags"]) if tag not in GENERIC}
        for genre in game["genres"]:
            if genre not in GENERIC:
                tags.setdefault(genre, 0.8)
        index[key] = tags
    return index


def similar_games(catalog, seeds, excluded, genre):
    index = features()
    games = metadata()
    interests = Counter()
    sources = defaultdict(list)
    for key, name in seeds.items():
        for tag, weight in index.get(key, {}).items():
            interests[tag] += weight
            sources[tag].append((weight, key))
    if not interests:
        return []
    for tag in sources:
        sources[tag].sort(reverse=True)
    ranked = []
    for key, name, year in catalog:
        if key in excluded or key not in index or (genre and genre not in games[key]["genres"]):
            continue
        tags = index[key]
        shared = tags.keys() & interests.keys()
        if not shared:
            continue
        # Bound work for large libraries, then identify the closest individual title.
        strongest = sorted(shared, key=lambda t: (-tags[t] * sqrt(interests[t]), t))[:5]
        related = {source for tag in strongest for _, source in sources[tag][:3]}
        best = None
        for source in sorted(related):
            common = tags.keys() & index[source].keys()
            overlap = sum(min(tags[t], index[source][t]) for t in sorted(common))
            if len(common) < 2 and overlap < 2 and len(index[source]) > 1:
                continue
            if best is None or overlap > best[0]:
                best = overlap, source, common
        if not best:
            continue
        overlap, source, common = best
        labels = sorted(common, key=lambda t: (-min(tags[t], index[source][t]), t))[:3]
        game = games[key]
        same_studio = bool(game["developer"] and game["developer"] == games[source]["developer"])
        reviews = (game["positive"] + 35) / (game["positive"] + game["negative"] + 50)
        affinity = sum(tags[t] * sqrt(interests[t] / len(seeds)) for t in strongest)
        score = overlap + 0.35 * affinity + 1.5 * same_studio + 3 * reviews
        ranked.append((score, key, name, year, {"source": seeds[source], "shared": labels}))
    return sorted(ranked, key=lambda item: (-item[0], item[1]))
