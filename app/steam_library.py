import os
import re
from pathlib import Path


PAIR = re.compile(r'^\s*"([^"\r\n]+)"[^\S\r\n]+"((?:\\.|[^"\\\r\n])*)"', re.M)
MANIFEST = re.compile(r'appmanifest_([1-9][0-9]{0,9})\.acf', re.I)


def fields(path):
    try:
        with path.open(encoding="utf-8-sig", errors="replace") as stream:
            contents = stream.read(2_000_001)
        if len(contents) <= 2_000_000:
            return [(key.casefold(), re.sub(r'\\([\\"])', r'\1', value))
                    for key, value in PAIR.findall(contents)]
    except OSError:
        pass
    return []


def steam_roots():
    if os.name != "nt":
        return []
    import winreg

    roots = []
    for hive, key, value in (
        (winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\Valve\Steam", "InstallPath"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\Valve\Steam", "InstallPath"),
    ):
        try:
            with winreg.OpenKey(hive, key) as entry:
                location, _ = winreg.QueryValueEx(entry, value)
            if isinstance(location, str) and location:
                roots.append(Path(location))
        except OSError:
            continue
    roots.extend(Path(os.environ[key]) / "Steam" for key in ("ProgramFiles(x86)", "ProgramFiles")
                 if os.environ.get(key))
    return roots


def installed_apps(roots=None):
    libraries = set()
    for root in steam_roots() if roots is None else roots:
        if not root.is_absolute():
            continue
        libraries.add(root)
        for key, value in fields(root / "steamapps" / "libraryfolders.vdf"):
            path = Path(value)
            if (key == "path" or key.isascii() and key.isdecimal()) and path.is_absolute():
                libraries.add(path)

    apps = {}
    for library in sorted(libraries):
        steamapps = library / "steamapps"
        for manifest in sorted(steamapps.glob("appmanifest_*.acf")):
            match = MANIFEST.fullmatch(manifest.name)
            if not match or int(match[1]) > 2**32 - 1 or match[1] == "228980":
                continue
            data = {}
            for key, value in fields(manifest):
                data.setdefault(key, value)
            name, folder = data.get("name", "").strip(), data.get("installdir", "")
            flags = data.get("stateflags", "")
            if (match[1] != data.get("appid") or not name or not folder or len(flags) > 10 or
                    not flags.isascii() or not flags.isdigit() or not int(flags) & 4 or
                    folder in {".", ".."} or any(char in folder for char in '/\\:\x00')):
                continue
            try:
                if (steamapps / "common" / folder).is_dir():
                    apps.setdefault(match[1], {"id": match[1], "name": name[:200]})
            except OSError:
                continue
    return sorted(apps.values(), key=lambda app: (app["name"].casefold(), app["id"]))
