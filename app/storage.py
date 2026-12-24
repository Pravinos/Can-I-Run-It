import csv
import hashlib
import io
import json
import sqlite3
import time
from contextlib import contextmanager
from datetime import date

CATALOG_SOURCE = "https://huggingface.co/datasets/pcgamebenchmarks/pc-game-system-requirements-fps"


class Storage:
    def __init__(self, path):
        self.path = path

    @contextmanager
    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.path, timeout=15)
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def initialize(self):
        with self.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS records (
                    namespace TEXT, key TEXT, value TEXT, updated REAL,
                    PRIMARY KEY(namespace,key)
                );
                CREATE TABLE IF NOT EXISTS games (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, year INTEGER, value TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS library (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, year INTEGER,
                    header_art TEXT, saved_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS wishlist (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, year INTEGER,
                    header_art TEXT, saved_at REAL NOT NULL
                );
            """)

    def get(self, namespace, key):
        with self.connect() as db:
            row = db.execute("SELECT value, updated FROM records WHERE namespace=? AND key=?", (namespace, key)).fetchone()
        return (json.loads(row[0]), row[1]) if row else (None, None)

    def put(self, namespace, key, value):
        updated = time.time()
        with self.connect() as db:
            db.execute("INSERT OR REPLACE INTO records VALUES (?, ?, ?, ?)",
                       (namespace, key, json.dumps(value), updated))
        return updated

    def data_version(self):
        with self.connect() as db:
            return tuple(db.execute("SELECT key, updated FROM records WHERE namespace='data' ORDER BY key"))

    def profiles(self):
        with self.connect() as db:
            rows = db.execute("SELECT key, value, updated FROM records WHERE namespace='profiles' ORDER BY updated DESC, key").fetchall()
        return [{"id": key, **json.loads(value), "saved_at": updated} for key, value, updated in rows]

    def remove_profile(self, key):
        with self.connect() as db:
            db.execute("DELETE FROM records WHERE namespace='profiles' AND key=?", (key,))

    def import_catalog(self, raw, version):
        reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""))
        required = {"name", "release_year", "steam_appid", "min_cpu", "min_gpu", "min_ram_gb",
                    "rec_cpu", "rec_gpu", "rec_ram_gb", "page_url"}
        if not required.issubset(reader.fieldnames or []):
            raise ValueError("Catalog columns are incomplete")
        rows = {}
        for row in reader:
            if None in row or any(value is None for value in row.values()) or not row["name"].strip():
                raise ValueError("Catalog contains an incomplete row")
            name = row["name"].strip()
            year = int(row["release_year"]) if row["release_year"].isdigit() else None
            appid = row["steam_appid"]
            if appid.isascii() and appid.isdigit() and 0 < int(appid) <= 2**32 - 1:
                identifier = str(int(appid))
                row["steam_appid"] = identifier
            else:
                row["steam_appid"] = ""
                stable_fields = json.dumps([name, year, row["page_url"]], ensure_ascii=False)
                identifier = "local-" + hashlib.sha256(stable_fields.encode()).hexdigest()[:16]
            rows.setdefault(identifier, (identifier, name, year, json.dumps(row)))
        if not rows:
            raise ValueError("Catalog is empty")
        with self.connect() as db:
            db.execute("DELETE FROM games")
            db.executemany("INSERT INTO games VALUES (?, ?, ?, ?)", rows.values())
            metadata = {"version": version, "games": len(rows)}
            db.execute("INSERT OR REPLACE INTO records VALUES ('data','catalog',?,?)",
                       (json.dumps(metadata), time.time()))
        return metadata

    def search(self, query):
        query = query.strip()
        escaped = query.replace("!", "!!").replace("%", "!%").replace("_", "!_")
        with self.connect() as db:
            rows = db.execute("""
                SELECT id, name, year FROM games WHERE name LIKE ? ESCAPE '!'
                ORDER BY CASE WHEN name = ? COLLATE NOCASE THEN 0
                              WHEN name LIKE ? ESCAPE '!' THEN 1 ELSE 2 END,
                         CASE WHEN id LIKE 'local-%' THEN 1 ELSE 0 END,
                         length(name), name COLLATE NOCASE, id LIMIT 24
            """, (f"%{escaped}%", query, f"{escaped}%")).fetchall()
        return [{"id": key, "name": name, "year": year} for key, name, year in rows]

    def game(self, key):
        with self.connect() as db:
            row = db.execute("SELECT value FROM games WHERE id=?", (key,)).fetchone()
        return json.loads(row[0]) if row else None

    def recommendation_catalog(self, query):
        escaped = query.replace("!", "!!").replace("%", "!%").replace("_", "!_")
        with self.connect() as db:
            return db.execute("""
                SELECT id, name, year FROM games WHERE name LIKE ? ESCAPE '!' AND (year IS NULL OR year <= ?)
            """, (f"%{escaped}%", date.today().year)).fetchall()

    def dismissed_games(self):
        with self.connect() as db:
            return {key for key, in db.execute("SELECT key FROM records WHERE namespace='dismissed'")}

    def restore_suggestions(self):
        with self.connect() as db:
            db.execute("DELETE FROM records WHERE namespace='dismissed'")

    def discovery_candidates(self, query, offset, limit):
        escaped = query.replace("!", "!!").replace("%", "!%").replace("_", "!_")
        with self.connect() as db:
            return [(key, name, year, json.loads(value)) for key, name, year, value in db.execute("""
                SELECT id, name, year, value FROM games WHERE name LIKE ? ESCAPE '!' AND (year IS NULL OR year <= ?)
                ORDER BY year DESC, name COLLATE NOCASE, id LIMIT ? OFFSET ?
            """, (f"%{escaped}%", date.today().year, limit, offset))]

    @staticmethod
    def _collection_table(wishlist):
        return "wishlist" if wishlist else "library"

    def library_games(self, *, wishlist=False):
        table = self._collection_table(wishlist)
        with self.connect() as db:
            db.row_factory = sqlite3.Row
            return [dict(row) for row in db.execute(f"""
                SELECT id, name, year, header_art, saved_at FROM {table} ORDER BY saved_at DESC, id
            """)]

    def library_contains(self, key, *, wishlist=False):
        table = self._collection_table(wishlist)
        with self.connect() as db:
            return db.execute(f"SELECT 1 FROM {table} WHERE id=?", (key,)).fetchone() is not None

    def save_library_game(self, game, *, wishlist=False):
        self.add_library_games([game], wishlist=wishlist)

    def add_library_games(self, games, *, wishlist=False):
        table = self._collection_table(wishlist)
        with self.connect() as db:
            cursor = db.executemany(f"""
                INSERT INTO {table} (id, name, year, header_art, saved_at) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(id) DO NOTHING
            """, [(game["id"], game["name"], game.get("year"), game.get("header_art"), time.time()) for game in games])
            return cursor.rowcount

    def remove_library_game(self, key, *, wishlist=False):
        table = self._collection_table(wishlist)
        with self.connect() as db:
            db.execute(f"DELETE FROM {table} WHERE id=?", (key,))
