import re
import unicodedata
from decimal import Decimal
from html.parser import HTMLParser

GIB = 1024**3
LABELS = {
    "processor": "cpu", "cpu": "cpu", "memory": "ram", "ram": "ram", "graphics": "gpu",
    "graphics card": "gpu", "video card": "gpu", "os": "os", "operating system": "os",
    "storage": "storage", "hard drive": "storage", "hard disk space": "storage",
    "directx": "directx", "vram": "vram", "video memory": "vram", "additional notes": "notes",
}
COMPONENTS = {"cpu": "CPU", "gpu": "GPU", "vram": "VRAM", "ram": "RAM", "os": "OS",
              "storage": "Storage", "directx": "Graphics API", "sse42": "CPU feature",
              "tpm2": "TPM", "notes": "Additional requirements"}
CORE_COUNTS = {"single": 1, "dual": 2, "quad": 4, "hexa": 6, "octa": 8}
CPU_SPECS = re.compile(
    r"(?:(?P<cores>single|dual|quad|hexa|octa|[1-9]\d*)[- ]+cores?(?:\s+(?:cpu|processor))?)?"
    r"(?:\s*(?:@\s*|at\s+)?(?P<clock>\d+(?:\.\d+)?)\s*(?P<unit>ghz|mhz)\s*\+?)?",
    re.I,
)
GPU_MEMORY = re.compile(r"\d+(?:\.\d+)?\s*(?:Gi?B|Mi?B)\s*(?:of\s+)?(?:dedicated\s+)?(?:VRAM|video memory)", re.I)


class RequirementText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.ignored = 0

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style"}:
            self.ignored += 1
        if tag in {"br", "li", "p", "div"} and not self.ignored:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in {"script", "style"} and self.ignored:
            self.ignored -= 1
        if tag in {"li", "p", "div"} and not self.ignored:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.ignored:
            self.parts.append(data)


def parse(text):
    parser = RequirementText()
    parser.feed(text)
    parser.close()
    lines = [" ".join(line.split()) for line in "".join(parser.parts).splitlines() if line.strip()]
    fields = {}
    for line in lines:
        label, separator, value = line.partition(":")
        key = LABELS.get(label.casefold().strip())
        if separator and key and value.strip():
            fields[key] = " / ".join(filter(None, [fields.get(key), value.strip()]))
    return {"fields": fields, "text": "\n".join(lines)}


def bundled_tier(row, prefix):
    fields = {key: row[f"{prefix}_{key}"] for key in ("cpu", "gpu") if row.get(f"{prefix}_{key}")}
    if row.get(f"{prefix}_ram_gb"):
        fields["ram"] = row[f"{prefix}_ram_gb"] + " GB RAM"
    return {"fields": fields, "text": "\n".join(f"{COMPONENTS[key]}: {value}" for key, value in fields.items())}


def slug(value):
    name = re.sub(r"[®™©]|\((?:r|tm)\)", "", (value or "").replace("+", " plus "), flags=re.I)
    return re.sub(r"[^a-z0-9]+", " ", unicodedata.normalize("NFKC", name).casefold()).strip()


def gpu_identity(value):
    name = slug(value)
    integrated = re.search(r"\b(?:intel\s+)?(uhd|hd)\s*(?:graphics\s*)?(\d{3,4})\b", name)
    if integrated and ("intel" in name or integrated[1] == "uhd"):
        return f"intel {integrated[1]} {integrated[2]}", "integrated"
    pattern = (
        r"\b((?:rtx|gtx|gts|gt)\s*\d{3,4}(?:\s*(?:ti(?:\s*super)?|super|d|m|oem|a(?= laptop)))?"
        r"|geforce\s+9\d{3}\s*(?:gtx|gts|gt)"
        r"|rx\s*(?:vega\s*(?:56|64)|\d{3,5}(?:\s*(?:xtx|xt|gre|m|s|le|x|2048sp))?)"
        r"|arc\s*[ab]\s*\d{3}m?|iris\s+xe(?:\s+max)?"
        r"|radeon\s+(?:vega\s*\d{1,2}|\d{3,4}[ms]?)"
        r"|(?:radeon\s+)?hd\s*\d{4}m?|(?:radeon\s+)?r[579]\s*\d{3}x?(?:\s*mobile)?)\b"
    )
    match = re.search(pattern, name)
    if not match:
        return None
    model = re.sub(r"(?:radeon )?(?=hd|r[579] )", "", match[1], count=1)
    model = re.sub(r"([a-z])(\d)", r"\1 \2", model)
    model = re.sub(r"(\d)\s*(ti|super|xtx|xt|gre|2048sp)(?=\b)", r"\1 \2", model)
    suffix = re.match(r"\s+((?:50th anniversary|gme|v2|sff ada(?: generation)?|ada(?: generation)?|\d{2}\s*eu)\b)",
                      name[match.end():])
    if suffix:
        model += " " + suffix[1].removesuffix(" generation")
    if re.search(r"\bquadro\s+rtx\b", name) and model.startswith("rtx "):
        model = "quadro " + model
    if re.fullmatch(r"rx \d{4}m", model) and re.match(r"\s+xt\b", name[match.end():]):
        model += " xt"
    form = "mobile" if re.search(r"\b(?:laptop|mobile|notebook|max q)\b|\d{3,4}\s*[ms]\b", name) else "desktop"
    # A suffix on a legacy GeForce model identifies its mobile counterpart.
    if re.fullmatch(r"(?:rtx|gtx|gts|gt) \d{3,4}\s*m", model):
        model = model.rstrip("m").rstrip()
    if model == "rtx 2050":
        form = "mobile"
    if "max q" in name:
        model += " max q"
    if (model.startswith("radeon vega ") or re.fullmatch(r"iris xe(?: \d{2}\s*eu)?", model)
            or model in {"radeon 740m", "radeon 760m", "radeon 780m", "radeon 840m", "radeon 860m",
                         "radeon 880m", "radeon 890m", "radeon 8050s", "radeon 8060s"}):
        form = "integrated"
    return model.removesuffix(" mobile"), form


def cpu_identity(value):
    name = slug(value)
    patterns = (
        r"\b(ryzen\s+ai\s+(?:max\s+(?:plus\s+)?)?(?:[579]\s+)?(?:hx\s+)?(?:pro\s+)?\d{3}[a-z0-9]*)\b",
        r"\b(ryzen\s+(?:threadripper\s+(?:pro\s+)?|[3579]\s+(?:pro\s+)?)\d{3,5}[a-z0-9]*(?:\s+(?:x3d|xt|x|g|ge|gt|hx|hs|h|u|wx|f))?)\b",
        r"\b(core\s+(?:ultra\s+)?[3579]\s+\d{3}[a-z0-9]*)\b",
        r"\b(?:core\s+)?(i[3579])\s*(\d{3,5}[a-z0-9]*(?:\s+(?:kf|hk|hx|ks|k|f|h|u|t))?)\b",
        r"\b(core\s+2\s+(?:duo|quad|extreme)\s+[a-z]+\d{4}|fx\s+\d{4}[a-z]*|phenom\s+(?:ii\s+x[246]\s+)?\d{3,4}[a-z]*|athlon\s+(?:ii\s+x[234]\s+|gold\s+|silver\s+)?\d{3,4}[a-z]*|(?:pentium|celeron)\s+(?:(?:gold|silver|cpu)\s+)?[a-z]?\d{3,4}[a-z]*|xeon\s+(?:cpu\s+)?(?:[ew]\s+[a-z0-9]+|[ew]\d?\s+\d{3,4}[a-z]*(?:\s+v[2-6])?|(?:bronze|silver|gold|platinum)\s+\d{4}[a-z]*)|(?:intel\s+)?(?:processor\s+)?n\d{2,3}|(?:intel\s+)?processor\s+\d{3}u|ryzen\s+z[12](?:\s+(?:extreme|go|a))?)\b",
    )
    for pattern in patterns:
        match = re.search(pattern, name)
        if match:
            result = " ".join(match.groups())
            result = re.sub(r"(\d)\s+(x3d|xt|x|g|ge|gt|kf|hk|hx|ks|hs|k|h|u|t|wx|f)$", r"\1\2", result)
            return re.sub(r"^(?:intel )?(?:processor )?(n\d+)$", r"\1", result)
    return None


def size(value):
    match = re.search(r"(?<![\d.])(\d+(?:\.\d+)?)\s*(tib|tb|gib|gb|mib|mb)\b", value, re.I)
    if not match:
        return None
    powers = {"tb": 4, "tib": 4, "gb": 3, "gib": 3, "mb": 2, "mib": 2}
    return int(float(match[1]) * 1024**powers[match[2].lower()])


def quantity(value):
    return f"{round(value / GIB, 1):g} GB" if value is not None else "Unknown"


def same_vram(observed, nominal):
    # DXGI can exclude a small driver reservation from dedicated memory.
    return nominal is not None and observed is not None and 0.965 * nominal <= observed <= nominal


def _cpu_score(rankings, identity):
    scores = {item["score"] for item in rankings.get("cpu", {}).get(identity, [])}
    return next(iter(scores)) if len(scores) == 1 else None


def _identity(kind, text):
    return gpu_identity(text) if kind == "gpu" else cpu_identity(text)


def _score_sources(rankings, kind):
    return (("FPSHQ", rankings), ("PCGameBenchmarks" if kind == "gpu" else "Geekbench Browser",
                                  rankings.get("offline", {})))


def resolve_requirement_identity(kind, identity, rankings):
    if kind != "gpu" or identity is None:
        return identity
    model, form = identity
    # Correct only a GeForce family prefix when the full model and form are present in the catalog.
    if not re.match(r"^(?:gtx|rtx) \d", model):
        return identity
    alternate = ("rtx" if model.startswith("gtx") else "gtx") + model[3:], form
    catalog = rankings.get("offline", {}).get("gpu", {})
    if catalog.get(alternate) and not any(dataset.get("gpu", {}).get(identity)
                                          for _, dataset in _score_sources(rankings, kind)):
        return alternate
    return identity


def _gpu_score_range(dataset, identity, vram):
    records = dataset.get("gpu", {}).get(identity, [])
    if vram is not None:
        matching = [item for item in records if same_vram(vram, item.get("vram"))]
        if matching:
            records = matching
        elif any(item.get("vram") is not None for item in records):
            return None
    scores = [item["score"] for item in records]
    return (min(scores), max(scores)) if scores else None


def _format_score_range(bounds):
    low, high = bounds
    return f"{low:,g}" if low == high else f"{low:,g}–{high:,g}"


def _compare_gpu_scores(rankings, actual, target, vram, required_vram):
    comparisons = []
    for source, dataset in _score_sources(rankings, "gpu"):
        left = _gpu_score_range(dataset, actual, vram)
        right = _gpu_score_range(dataset, target, required_vram)
        if left is None or right is None:
            continue
        detail = f"Your GPU benchmark score is {_format_score_range(left)}. The requirement scores {_format_score_range(right)}."
        if left[0] >= right[1]:
            comparisons.append((True, source, detail))
        elif left[1] < right[0]:
            comparisons.append((False, source, detail))
        else:
            return None, source, "The benchmark scores overlap across possible GPU variants. " + detail
    if len({state for state, _, _ in comparisons}) > 1:
        return None, None, "Benchmark sources disagree on which GPU is faster."
    return comparisons[0] if comparisons else (None, None, None)


def _compare_cpu_scores(rankings, actual, target):
    candidates = _score_sources(rankings, "cpu")
    for source, dataset in candidates:
        left = _cpu_score(dataset, actual)
        right = _cpu_score(dataset, target)
        if left is not None and right is not None:
            return left >= right, source, None
    for version, dataset in rankings.get("cpu_rendering", {}).items():
        left = _cpu_score(dataset, actual)
        right = _cpu_score(dataset, target)
        if left is not None and right is not None:
            source = f"Blender Open Data {version} (CPU rendering)"
            # A close rendering result cannot resolve a gaming requirement.
            state = left >= right if max(left, right) >= 1.10 * min(left, right) else None
            return state, source, None
    return None, None, None


def model_options(requirement):
    return re.split(r"\s+or\s+|\s*[/|;]\s*|,\s*(?=(?:NVIDIA|AMD|Intel|GeForce|Radeon|Ryzen|Core|RTX|GTX|Arc)\b)",
                    requirement, flags=re.I)


def _model_check(kind, requirement, actual, rankings, vram):
    actual_id = _identity(kind, actual)
    common_vram = re.match(r"\s*(\d+(?:\.\d+)?\s*(?:GB|MB)\s+(?:VRAM|video memory))\s*[,;:]\s*", requirement, re.I) if kind == "gpu" else None
    options = model_options(requirement[common_vram.end():] if common_vram else requirement)
    states = []
    for option in options:
        if re.fullmatch(r"(?:(?:an?|amd|intel|nvidia)\s+)?equivalent(?:\s+(?:cpu|gpu|processor|graphics card))?|better|higher",
                        option.strip(), re.I):
            continue
        listed = _identity(kind, option)
        target = resolve_requirement_identity(kind, listed, rankings)
        required_vram = size(option) if kind == "gpu" else None
        minimum_vram = required_vram
        if common_vram:
            minimum_vram = max(required_vram or 0, size(common_vram[1]))
        source, detail = None, None
        if actual_id is not None and target == actual_id:
            state = True
        elif actual_id and target:
            state, source, detail = (_compare_gpu_scores(rankings, actual_id, target, vram, required_vram)
                                     if kind == "gpu" else _compare_cpu_scores(rankings, actual_id, target))
        else:
            state = None
        if target != listed:
            corrected = f"Interpreted the requirement as GeForce {target[0].upper()} ({target[1]}) using the hardware catalog."
            detail = f"{corrected} {detail}" if detail else corrected
            if state is True and source is None:
                source = "PCGameBenchmarks (model name)"
        if minimum_vram is not None:
            memory = (vram >= minimum_vram or same_vram(vram, minimum_vram)) if vram is not None else None
            if state is not False and memory is not True:
                detail = ("Dedicated VRAM is below the listed requirement." if memory is False
                          else "Could not verify the listed VRAM requirement.")
            state = _all_required([state, memory])
        states.append((state, source, detail))
    result = _alternatives([state for state, _, _ in states])
    evidence = [(source, detail) for state, source, detail in states if state is result]
    if result is True:
        # Prefer exact evidence when more than one alternative passes.
        evidence.sort(key=lambda item: item[0] is not None or item[1] is not None)
    else:
        evidence.sort(key=lambda item: (item[1] is None, item[0] is None))
    return (result, *evidence[0]) if evidence else (result, None, None)


def _alternatives(states):
    return True if True in states else (None if None in states or not states else False)


def _all_required(states):
    return False if False in states else (None if None in states else True)


def _cpu_specs(requirement, profile):
    spec = CPU_SPECS.fullmatch(requirement.strip())
    if not spec or not spec[0]:
        return None

    checks, details = [], []
    if spec["cores"]:
        cores = spec["cores"].casefold()
        required = int(cores) if cores.isdigit() else CORE_COUNTS[cores]
        actual = profile.get("cpu_cores")
        checks.append(actual >= required if actual else None)
        details.append(f"{actual} physical cores detected" if actual else "Physical core count unavailable")
    if spec["clock"]:
        required = Decimal(spec["clock"]) * (1000 if spec["unit"].casefold() == "ghz" else 1)
        actual = profile.get("cpu_clock_mhz")
        checks.append(actual >= required if actual else None)
        details.append(f"{actual / 1000:g} GHz reported by Windows" if actual else "CPU clock speed unavailable")
    return _all_required(checks), ". ".join(details) + "."


def _directx_version(requirement, prefix=r"(?:(?:version|directx)\s+)?"):
    match = re.fullmatch(prefix + r"(10|11|12)(?:\.0)?\s*\+?(?:\s+support)?", requirement, re.I)
    if match:
        return match[1]
    match = re.fullmatch(prefix + r"(11|12)(?:\.0)?\s+feature level 11_0", requirement, re.I)
    return match[1] if match else None


def _directx_support(gpu, version):
    detected = gpu.get(f"dx{version}")
    if detected is None and version == "10" and gpu.get("dx11") is True:
        return True
    return detected


def _gpu_specs(requirement, gpu):
    checks = {}
    for clause in re.split(r"\s*(?:/|,|&)\s*|\s+and\s+", requirement.strip(), flags=re.I):
        if GPU_MEMORY.fullmatch(clause) and "vram" not in checks:
            required, actual = size(clause), gpu.get("vram")
            state = actual >= required or same_vram(actual, required) if actual is not None else None
            detail = f"{quantity(actual)} dedicated VRAM detected" if actual is not None else "Dedicated VRAM unavailable"
            checks["vram"] = state, detail
        elif (version := _directx_version(clause, prefix=r"directx\s+")) and "directx" not in checks:
            state = _directx_support(gpu, version)
            detail = {True: "supported", False: "unsupported", None: "support unverified"}[state]
            checks["directx"] = state, f"DirectX {version} {detail}"
        else:
            return None
    states, details = zip(*checks.values())
    return _all_required(states), ". ".join(details) + "."


def _os(requirement, profile):
    wanted = [float(part) for part in re.findall(r"\b(?:windows\s*)?(11|10|8\.1|8|7)\b", requirement, re.I)]
    current = re.search(r"\bWindows\s+(11|10|8\.1|8|7)\b", profile.get("os") or "", re.I)
    if not current or not wanted or not re.search(r"\bwindows\b", requirement, re.I):
        return None
    if "retail edition" in requirement.casefold():
        edition = profile.get("edition") or profile.get("os") or ""
        if re.search(r"enterprise|server", edition, re.I):
            return False
    for build in re.finditer(r"\bbuild\s+(\d+)\+", requirement, re.I):
        build_versions = re.findall(r"windows\s*(11|10|8\.1|8|7)\b", requirement[:build.start()], re.I)
        if build_versions and float(current[1]) != float(build_versions[-1]):
            continue
        actual_build = str(profile.get("build") or "")
        if not actual_build.isdigit() or int(actual_build) < int(build[1]):
            return False if actual_build.isdigit() else None
    if re.search(r"\b64\s*[- ]?\s*bit\b|\bx64\b", requirement, re.I):
        arch = slug(profile.get("arch"))
        if arch not in {"64 bit", "amd64", "x64", "x86 64"}:
            return False if arch in {"32 bit", "x86"} else None
    if re.search(r"\bonly\b", requirement, re.I):
        return float(current[1]) in wanted
    return float(current[1]) >= min(wanted)


def _storage(requirement, drive):
    required = size(requirement)
    available = drive.get("free")
    space = available >= required if required is not None and available is not None else None
    mandatory_storage = re.sub(r"(?:SSD|solid.state drive)\s+(?:is\s+)?(?:recommended|optional)", "", requirement, flags=re.I)
    mandatory_storage = re.sub(r"(?:recommended|optional)\s+(?:SSD|solid.state drive)", "", mandatory_storage, flags=re.I)
    if re.search(r"\bSSD\b|\bsolid.state\b", mandatory_storage, re.I):
        media = drive.get("media")
        if media == "HDD" or space is False:
            return False
        return True if media == "SSD" and (space is True or required is None) else None
    return space


def _row(key, required, current, state, approximate=None, reason=None):
    return {"key": key, "label": COMPONENTS[key], "requirement": required, "your_pc": current or "Unknown",
            "status": {True: "pass", False: "fail", None: "unknown"}[state], "approximate": bool(approximate),
            "score_source": approximate, "reason": reason}


def evaluate(tier, profile, rankings, partial=False):
    fields = dict(tier["fields"])
    unresolved = []
    for line in tier["text"].splitlines():
        if line.partition(":")[0].strip().casefold() in LABELS:
            continue
        amount = r"(?:requires?\s+)?(?:at least\s+)?\d+(?:\.\d+)?\s*(?:Gi?B|Mi?B|Ti?B)\s+"
        component = None
        if re.fullmatch(amount + r"(?:of\s+)?RAM[.!]?", line, re.I):
            component = "ram"
        elif re.fullmatch(amount + r"(?:of\s+)?(?:available|free)\s+(?:disk\s+)?(?:space|storage)[.!]?", line, re.I):
            component = "storage"
        if component:
            if component not in fields or (size(line) or 0) > (size(fields[component]) or 0):
                fields[component] = line
        elif re.search(r"\b(?:requires?|required)\b", line, re.I) and not re.search(
                r"64.bit processor and operating system", line, re.I):
            unresolved.append(line)
    gpu, drive = profile.get("gpu") or {}, profile.get("drive") or {}
    graphics = fields.get("gpu", "")
    gpu_specs = _gpu_specs(graphics, gpu) if graphics else None
    rows = [_row("notes", line, None, None, reason="This requirement could not be verified.") for line in unresolved]
    for key in ("cpu", "gpu", "ram", "os", "storage", "directx", "sse42", "tpm2"):
        requirement = fields.get(key)
        explicit_vram = fields.get("vram") if key == "gpu" else None
        if not requirement and not explicit_vram:
            continue
        if key in {"cpu", "gpu"}:
            name = profile.get("cpu") if key == "cpu" else gpu.get("name")
            reason = None
            specs = _cpu_specs(requirement, profile) if key == "cpu" else gpu_specs
            if specs is not None:
                result, reason = specs
                approximate = None
            else:
                result, approximate, reason = (_model_check(key, requirement, name, rankings, gpu.get("vram"))
                                               if requirement else (True, None, None))
            if result is None and reason is None:
                if not name:
                    reason = f"No {COMPONENTS[key]} detected. Check My PC."
                elif not _identity(key, name):
                    reason = "The detected name does not identify a supported model."
                elif approximate:
                    reason = "The available benchmark scores are too close to resolve this comparison."
                else:
                    reason = "No comparable scores for the exact models, or a listed alternative is ambiguous."
            if explicit_vram:
                requirement = " · ".join(filter(None, [requirement, f"VRAM: {explicit_vram}"]))
                required, actual = size(explicit_vram), gpu.get("vram")
                memory = (actual >= required or same_vram(actual, required)
                          if actual is not None and required is not None else None)
                if result is not False and memory is False:
                    result, reason = False, "Dedicated VRAM is below the listed requirement."
                elif result is True and memory is None:
                    result, reason = None, "Could not verify the listed VRAM requirement."
            rows.append(_row(key, requirement, name, result, approximate, reason))
        elif key == "ram":
            required = size(requirement)
            actual = profile.get("ram")
            state = actual >= required if actual is not None and required is not None else None
            rows.append(_row(key, requirement, quantity(actual), state))
        elif key == "os":
            if re.search(r"64.bit processor and operating system", tier["text"], re.I) and "64" not in requirement:
                requirement += " (64-bit)"
            rows.append(_row(key, requirement, profile.get("os"), _os(requirement, profile)))
        elif key == "storage":
            row = _row(key, requirement, " · ".join(filter(None, [drive.get("id"), quantity(drive.get("free")), drive.get("media")])), _storage(requirement, drive))
            row["space"] = {"needed": size(requirement), "free": drive.get("free")}
            rows.append(row)
        elif key == "directx":
            version = _directx_version(requirement.strip())
            state = _directx_support(gpu, version) if version else None
            value = f"DirectX {version} capable" if state else ("Unsupported" if state is False else None)
            rows.append(_row(key, requirement, value, state))
        elif key == "sse42":
            state = profile.get("sse42")
            rows.append(_row(key, requirement, "SSE 4.2" if state else ("Unsupported" if state is False else None), state))
        elif key == "tpm2":
            if re.search(r"\bWindows\s+10\b", profile.get("os") or "", re.I):
                continue
            state = profile.get("tpm2")
            rows.append(_row(key, requirement, "TPM 2.0" if state else ("TPM 2.0 unavailable" if state is False else None), state))
    notes = fields.get("notes", "")
    if re.search(r"\b(?:SSD|solid.state drive)\b\s*(?:is\s+)?required\b|\brequires?\s+(?:an?\s+)?SSD\b", notes, re.I):
        rows.append(_row("notes", "SSD required", drive.get("media"), {"SSD": True, "HDD": False}.get(drive.get("media"))))
    cpu_features = " ".join([fields.get("cpu", ""), notes])
    for feature, pattern, label in (("avx2", r"\bAVX2\b", "AVX2"), ("avx", r"\bAVX\b", "AVX"),
                                    ("sse42", r"\bSSE\s*4[ .]2\b", "SSE 4.2")):
        if re.search(pattern, cpu_features, re.I) and feature not in fields:
            state = profile.get(feature)
            rows.append(_row("notes", label + " support", label if state else None, state,
                             reason="CPU instruction support must be verified independently of model performance."))
    mandatory = re.search(r"\b(?:feature level|shader model|vulkan|ray tracing|opengl)\b", notes, re.I)
    extra = gpu_specs is None and re.search(r"\b(?:feature level|shader model|vulkan|ray tracing|opengl)\b", graphics, re.I)
    if mandatory or extra:
        rows.append(_row("notes", notes if mandatory else graphics, None, None))
    elif not fields.get("os") and re.search(r"requires a 64.bit processor and operating system", tier["text"], re.I):
        architecture = slug(profile.get("arch"))
        state = True if architecture in {"64 bit", "amd64", "x64", "x86 64"} else (False if architecture in {"32 bit", "x86"} else None)
        rows.append(_row("os", "64-bit processor and operating system", profile.get("arch"), state))
    if not rows:
        return {"status": "missing" if not tier["text"] else "unknown", "rows": [], "target": None}
    statuses = {row["status"] for row in rows}
    status = "fail" if "fail" in statuses else ("unknown" if "unknown" in statuses or partial else "pass")
    targets = []
    for line in tier["text"].splitlines():
        if re.search(r"\b(?:[1-9]\d{1,2}\s*fps|\d{3,4}p|(?:graphics )?preset:)\b", line, re.I):
            targets.append(line)
    return {"status": status, "rows": rows, "target": tier.get("target") or " · ".join(targets) or None}
