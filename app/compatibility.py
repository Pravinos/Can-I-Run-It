import re
import unicodedata
from decimal import Decimal
from html.parser import HTMLParser

GIB = 1024**3
LABELS = {
    "processor": "cpu", "cpu": "cpu", "memory": "ram", "ram": "ram", "graphics": "gpu", "gpu": "gpu",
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
CPU_FEATURE = r"(?:SSSE3|AVX(?:2|[- ]?512)?|SSE(?:\s*\d(?:[ .]\d)?)?)"
GPU_FEATURE = (
    r"(?:(?:DirectX|DX|Vulkan|OpenGL|Shader Model|feature level)"
    r"(?:\s*\d[\d._]*[a-z]?)?\+?(?:\s+feature level\s+\d[\d._]*)?|ray tracing)"
)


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


DEVICE = re.compile(r"\b(desktop|laptop|notebook)\s*:", re.I)


def device_requirement(text, profile):
    labels = list(DEVICE.finditer(text))
    if not labels:
        return text
    device = "laptop" if profile.get("gpu_selection") == "laptop" else profile.get("device")
    groups = {}
    for i, label in enumerate(labels):
        key = "desktop" if label[1].lower() == "desktop" else "laptop"
        end = labels[i+1].start() if i+1 < len(labels) else len(text)
        groups.setdefault(key, []).append(text[label.end():end].strip(" ,;/|"))
    selected = " or ".join(groups.get(device, []))
    if not selected:
        return ""
    return (text[:labels[0].start()] + selected).strip()


def parse(text):
    parser = RequirementText()
    parser.feed(text)
    parser.close()
    lines = [" ".join(line.split()) for line in "".join(parser.parts).splitlines() if line.strip()]
    fields = {}
    previous = None
    for line in lines:
        if previous in ("cpu", "gpu") and DEVICE.match(line):
            fields[previous] = (fields.get(previous, "") + " " + line).strip()
            continue
        label, separator, value = line.partition(":")
        key = LABELS.get(label.casefold().strip())
        previous = key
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
        r"\b(a[468]|a10|a12)\s+(\d{4}[a-z]*)\b",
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
    value = re.sub(r"(?<=\d)\s*(?:SSD|HDD|NVMe)\s+(?=[tgm]i?b\b)", " ", value, flags=re.I)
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
    candidates = []
    for source, dataset in _score_sources(rankings, "gpu"):
        left = _gpu_score_range(dataset, actual, vram)
        records = dataset.get("gpu", {}).get(target, [])
        if left is None or not records:
            continue
        # Only relax the requested variant. Never substitute a different detected GPU.
        exact = required_vram is None or any(same_vram(required_vram, r.get("vram")) for r in records)
        right = _gpu_score_range(dataset, target, required_vram if exact else None)
        candidates.append((exact, source, left, right))

    comparisons = []
    has_exact = any(item[0] for item in candidates)
    for exact, source, left, right in candidates:
        if has_exact and not exact:
            continue
        detail = f"Your GPU benchmark score is {_format_score_range(left)}. The requirement scores {_format_score_range(right)}."
        if not exact:
            model = target[0].upper()
            detail = (f"No separate {quantity(required_vram)} score for {model}. "
                      f"Using available {model} scores ({_format_score_range(right)}). "
                      f"Your GPU scores {_format_score_range(left)}.")
            if left[0] > right[1] > 0:
                detail += f" Your score is {(left[0] / right[1] - 1):.0%} above the highest available score."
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
            if memory is True and state is True:
                detail = ((detail + " ") if detail else "") + f"Meets the {quantity(minimum_vram)} VRAM requirement."
            state = _all_required([state, memory])
        states.append((state, source, detail))
    result = _alternatives([state for state, _, _ in states])
    evidence = [(source, detail) for state, source, detail in states if state is result]
    if result is True:
        # Prefer exact evidence when more than one alternative passes.
        evidence.sort(key=lambda item: item[0] is not None or item[1] is not None)
    else:
        evidence.sort(key=lambda item: (item[1] is None, item[0] is None))
    if result is None and any(state is False for state, _, _ in states) and not any(evidence[0]):
        return None, None, "One alternative falls short of its requirements and another could not be verified."
    return (result, *evidence[0]) if evidence else (result, None, None)


def _alternatives(states):
    return True if True in states else (None if None in states or not states else False)


def _all_required(states):
    return False if False in states else (None if None in states else True)


# Physical cores and maximum boost MHz for the bundled laptop processors.
CPU_LIMITS = {
    "i7 13620h": (10, 4900),  # https://www.intel.com/content/www/us/en/products/sku/232130/intel-core-i713620h-processor-24m-cache-up-to-4-90-ghz/specifications.html
    "i7 13650hx": (14, 4900),  # https://www.intel.com/content/www/us/en/products/sku/232101/intel-core-i713650hx-processor-24m-cache-up-to-4-90-ghz/specifications.html
    "i5 13420h": (8, 4600),  # https://www.intel.com/content/www/us/en/products/sku/232173/intel-core-i513420h-processor-12m-cache-up-to-4-60-ghz/specifications.html
    "i7 12650h": (10, 4700),  # https://www.intel.com/content/www/us/en/products/sku/226066/intel-core-i712650h-processor-24m-cache-up-to-4-70-ghz/specifications.html
    "ryzen 7 7735hs": (8, 4750),  # https://www.amd.com/en/products/processors/laptop/ryzen/7000-series/amd-ryzen-7-7735hs.html
    "ryzen 9 7945hx": (16, 5400),  # https://www.amd.com/en/products/processors/laptop/ryzen/7000-series/amd-ryzen-9-7945hx.html
}


def _cpu_specs(requirement, profile):
    spec = CPU_SPECS.fullmatch(requirement.strip())
    if not spec or not spec[0]:
        return None

    checks, details = [], []
    cores_ref, clock_ref = CPU_LIMITS.get(cpu_identity(profile.get("cpu") or ""), (None, None))
    laptop = profile.get("gpu_selection") == "laptop"
    if spec["cores"]:
        cores = spec["cores"].casefold()
        required = int(cores) if cores.isdigit() else CORE_COUNTS[cores]
        actual = profile.get("cpu_cores") or cores_ref
        checks.append(actual >= required if actual else None)
        details.append(f"{actual} physical cores" if actual else "Physical core count unavailable")
    if spec["clock"]:
        required = Decimal(spec["clock"]) * (1000 if spec["unit"].casefold() == "ghz" else 1)
        actual = profile.get("cpu_clock_mhz") or clock_ref
        source = "listed maximum" if laptop or not profile.get("cpu_clock_mhz") else "reported by Windows"
        checks.append(actual >= required if actual else None)
        details.append(f"{actual / 1000:g} GHz {source}" if actual else "CPU clock speed unavailable")
    return _all_required(checks), ". ".join(details) + "."


def _without_feature(requirement, feature):
    separator = r"(?:[/,;&|]|\b(?:and|or|with)\b)"
    feature_clause = (
        rf"(?:\s*{separator}\s*)?\s*\(?\s*"
        rf"(?:\b(?:requires?|supports?|support for)\s+)?\b{feature}(?!\w)"
        r"(?:\s+(?:support|supported|required|compatible))?"
        r"(?:\s+(?:graphics card|GPU|CPU|processor)\b)?\s*\)?"
    )
    remaining = re.sub(feature_clause, " ", requirement, flags=re.I)
    remaining = re.sub(rf"^(?:\s*{separator})+|(?:{separator}\s*)+$", "", remaining, flags=re.I)
    return remaining.strip()


def _gpu_specs(requirement, gpu):
    if not GPU_MEMORY.fullmatch(requirement):
        return None
    required, actual = size(requirement), gpu.get("vram")
    state = actual >= required or same_vram(actual, required) if actual is not None else None
    detail = f"{quantity(actual)} dedicated VRAM available" if actual is not None else "Dedicated VRAM unavailable"
    return state, detail + "."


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


def _row(key, required, current, state, approximate=None, reason=None):
    return {"key": key, "label": COMPONENTS[key], "requirement": required, "your_pc": current or "Unknown",
            "status": {True: "pass", False: "fail", None: "unknown"}[state], "approximate": bool(approximate),
            "score_source": approximate, "reason": reason}


def evaluate(tier, profile, rankings, partial=False, recommended=None):
    fields = dict(tier["fields"])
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
    passed = {r["key"] for r in (recommended or {}).get("rows", [])
              if r["status"] == "pass" and r["key"] in ("cpu", "gpu")
              and _identity(r["key"], device_requirement(r["requirement"], profile))}
    gpu, drive = profile.get("gpu") or {}, profile.get("drive") or {}
    needs_64_bit = re.search(r"^requires a 64.bit processor and operating system[.!]?$", tier["text"], re.I | re.M)
    rows = []
    for key in ("cpu", "gpu", "ram", "os", "storage"):
        requirement = fields.get(key)
        explicit_vram = fields.get("vram") if key == "gpu" else None
        if not requirement and not explicit_vram:
            if key == "os" and needs_64_bit:
                architecture = slug(profile.get("arch"))
                state = True if architecture in {"64 bit", "amd64", "x64", "x86 64"} else (False if architecture in {"32 bit", "x86"} else None)
                rows.append(_row("os", "64-bit processor and operating system", profile.get("arch"), state))
            continue
        if key in {"cpu", "gpu"}:
            name = profile.get("cpu") if key == "cpu" else gpu.get("name")
            original = requirement
            shared_vram = None
            features = []
            if requirement:
                requirement = device_requirement(original, profile)
                if not requirement:
                    rows.append(_row(key, original, name, None, None,
                                     "Could not select the desktop or laptop requirement for this profile."))
                    continue
                if key == "cpu":
                    features = re.findall(rf"\b{CPU_FEATURE}\b", requirement, re.I)
                    # A trailing "& SSSE3" after both platform lists can apply to both.
                    common = re.search(rf"&\s*({CPU_FEATURE})\s*$", original, re.I)
                    if common and common[1] not in features:
                        features.append(common[1])
                elif DEVICE.search(original):
                    memory = re.search(r"(\d+(?:\.\d+)?\s*[GM]i?B\s+VRAM)\s*$", original, re.I)
                    if memory and not size(original[:memory.start()]):
                        shared_vram = memory[1]
                        requirement = requirement.removesuffix(shared_vram).strip()
                requirement = _without_feature(requirement, CPU_FEATURE if key == "cpu" else GPU_FEATURE)
            if key == "gpu" and not requirement and not (explicit_vram or shared_vram):
                continue
            reason = None
            specs = _cpu_specs(requirement, profile) if key == "cpu" else _gpu_specs(requirement or "", gpu)
            if specs is not None:
                result, reason = specs
                approximate = None
            else:
                result, approximate, reason = (_model_check(key, requirement, name, rankings, gpu.get("vram"))
                                               if requirement else (True, None, None))
            # Infer only a missing model score, never a conflicting comparison or extra constraint.
            if (result is None and not reason and not approximate and key in passed and name
                    and _identity(key, name) and requirement and not size(original) and not explicit_vram
                    and not re.search(GPU_FEATURE, original, re.I)
                    and all(_identity(key, option) and re.fullmatch(
                        r"(?:(?:AMD|Intel|Core|NVIDIA|GeForce|Radeon)\s+)*(?:i[3579]|FX|Ryzen [3579]|GTX|RTX|RX)"
                        r"[- ]?\d{3,5}[a-z0-9]*(?: (?:Ti|SUPER|XT))?", option.strip(), re.I)
                            for option in model_options(requirement))):
                result, approximate = True, "Inferred from recommended"
                reason = "This component meets the recommended performance requirement."
            if result is None and reason is None:
                if not name:
                    reason = f"No {COMPONENTS[key]} detected. Check My PC."
                elif not _identity(key, name):
                    reason = "The detected name does not identify a supported model."
                elif approximate:
                    reason = "The available benchmark scores are too close to resolve this comparison."
                else:
                    reason = "No comparable scores for the exact models, or a listed alternative is ambiguous."
            for feature in features:
                flag = re.sub(r"[ .-]", "", feature.lower())
                supported = (profile.get("cpu_features") or {}).get(flag, profile.get(flag))
                if supported is False:
                    result, reason = False, f"CPU lacks required {feature} support."
                    break
                if supported is None and result is not False:
                    result, reason = None, f"Could not verify CPU support for {feature}."
            if result is not True and approximate == "Inferred from recommended":
                approximate = None
            if original and (features or DEVICE.search(original)):
                requirement = original
            if explicit_vram:
                requirement = " · ".join(filter(None, [requirement, f"VRAM: {explicit_vram}"]))
            if explicit_vram or shared_vram:
                required = max(filter(None, (size(explicit_vram or ""), size(shared_vram or ""))), default=None)
                actual = gpu.get("vram")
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
            row = _row(key, requirement, quantity(actual), state)
            if state is False:
                row["shortfall"] = required - actual
            rows.append(row)
        elif key == "os":
            if needs_64_bit and "64" not in requirement:
                requirement += " (64-bit)"
            rows.append(_row(key, requirement, profile.get("os"), _os(requirement, profile)))
        elif key == "storage":
            needed, free = size(requirement), drive.get("free")
            state = free >= needed if free is not None and needed is not None else None
            current = " · ".join(filter(None, [drive.get("id"), quantity(free), drive.get("media")]))
            row = _row(key, requirement, current, state)
            row["space"] = {"needed": needed, "free": free}
            rows.append(row)
    statuses = {row["status"] for row in rows}
    status = "fail" if "fail" in statuses else ("unknown" if "unknown" in statuses or partial else "pass")
    if not rows:
        status = "missing"
    targets = []
    for line in tier["text"].splitlines():
        if re.search(r"\b(?:[1-9]\d{1,2}\s*fps|\d{3,4}p|(?:graphics )?preset:)\b", line, re.I):
            targets.append(line)
    return {"status": status, "rows": rows, "target": tier.get("target") or " · ".join(targets) or None}
