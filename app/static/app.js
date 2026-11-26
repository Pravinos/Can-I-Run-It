"use strict";

const byId = (id) => document.getElementById(id);
const text = (tag, value, style) => {
  const node = document.createElement(tag);
  node.textContent = value ?? "";
  if (style) node.className = style;
  return node;
};
const link = (name, href) => {
  const node = text("a", name);
  node.href = href;
  if (href.startsWith("https://")) {
    node.target = "_blank";
    node.rel = "noopener noreferrer";
  }
  return node;
};
const gib = (bytes) => bytes == null ? "Unavailable" : (bytes / 1024 ** 3).toLocaleString(undefined, {maximumFractionDigits: 1}) + " GB";
const stamp = (seconds) => seconds ? new Date(seconds * 1000).toLocaleString() : "";
const report = (node, message, error = false) => {
  node.textContent = message;
  node.classList.toggle("error", error);
};
function skeleton(style = "") {
  const node = text("span", "", "skeleton " + style);
  node.setAttribute("aria-hidden", "true");
  return node;
}
const call = async (url, options = {}) => {
  const headers = {"X-Requested-With": "CanIRunIt", ...options.headers};
  const response = await fetch(url, {...options, headers});
  const payload = await response.json();
  if (!response.ok) throw new Error(typeof payload.detail === "string" ? payload.detail : "The request could not be completed.");
  return payload;
};
const option = (name, value) => {
  const item = text("option", name);
  item.value = value;
  return item;
};
const gameUrl = (key) => "/games/" + encodeURIComponent(key);
const gameApi = (key, action) => "/api/games/" + encodeURIComponent(key) + "/" + action;
const recentGamesKey = "canirunit.recentGames";
const recentGamesLimit = 6;

function recentGames() {
  try {
    const games = JSON.parse(localStorage.getItem(recentGamesKey));
    return Array.isArray(games) ? games.filter((game) => game &&
      typeof game.id === "string" && /^(?:[1-9][0-9]{0,9}|local-[0-9a-f]{16})$/.test(game.id) &&
      typeof game.name === "string" && game.name.trim()).slice(0, recentGamesLimit) : [];
  } catch {
    return [];
  }
}

function rememberGame({id, name, year}) {
  try {
    const games = [{id, name, year}, ...recentGames().filter((game) => game.id !== id)];
    localStorage.setItem(recentGamesKey, JSON.stringify(games.slice(0, recentGamesLimit)));
  } catch {
    // The game page still works when browser storage is unavailable.
  }
}

function renderGameCards(list, games, description) {
  list.replaceChildren(...games.map((game) => {
    const item = text("li");
    const card = link("", gameUrl(game.id));
    card.className = "game-card panel";
    const label = text("span");
    label.append(text("strong", game.name));
    const detail = description(game);
    if (detail) label.append(text("small", detail));
    card.append(label, icon("right"));
    item.append(card);
    return item;
  }));
  list.hidden = games.length === 0;
}

function renderRecentGames() {
  const games = recentGames();
  renderGameCards(byId("recent-games"), games, ({year}) => year);
  byId("recent-games-empty").hidden = games.length > 0;
}

async function loadPopularGames() {
  const status = byId("popular-games-status");
  try {
    const {games, stale} = await call("/api/games/popular");
    if (games.length) {
      renderGameCards(byId("popular-games"), games,
        ({players}) => players.toLocaleString() + (stale ? " players at last update" : " playing"));
      status.hidden = true;
      return;
    }
  } catch {
    // Recommendations can fail independently of search and history.
  } finally {
    byId("popular-games-skeleton").hidden = true;
  }
  status.classList.remove("visually-hidden");
  report(status, "Steam recommendations are currently unavailable.");
}

async function loadMonthlyReleases() {
  const status = byId("monthly-releases-status");
  try {
    const {games, month, stale} = await call("/api/games/monthly-releases");
    if (games.length) {
      const date = new Intl.DateTimeFormat(undefined, {month: "long", year: "numeric", timeZone: "UTC"});
      const monthLabel = date.format(new Date(month + "-01T00:00:00Z"));
      const tiers = {1: "Gold tier", 2: "Silver tier", 3: "Bronze tier"};
      renderGameCards(byId("monthly-releases"), games, ({tier}) => tiers[tier]);
      report(status, monthLabel + " · First two weeks of launch revenue" + (stale ? " · Cached" : ""));
      return;
    }
  } catch {
    // The monthly chart can fail independently of the live chart.
  } finally {
    byId("monthly-releases-skeleton").hidden = true;
    status.classList.remove("visually-hidden");
  }
  report(status, "Steam’s monthly chart is currently unavailable.");
}

function icon(name) {
  const namespace = "http://www.w3.org/2000/svg";
  const node = document.createElementNS(namespace, "svg");
  node.setAttribute("class", "icon");
  node.setAttribute("aria-hidden", "true");
  node.setAttribute("focusable", "false");
  const use = document.createElementNS(namespace, "use");
  use.setAttribute("href", "/static/icons.svg#" + name);
  node.append(use);
  return node;
}

async function home() {
  renderRecentGames();
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) renderRecentGames();
  });
  window.addEventListener("storage", (event) => {
    if (event.key === recentGamesKey || event.key === null) renderRecentGames();
  });
  loadMonthlyReleases();
  loadPopularGames();
  const input = byId("game-search");
  const status = byId("search-status");
  const results = byId("search-results");
  const preview = byId("search-skeleton");
  let pending;
  let sequence = 0;
  const isURL = () => /^(?:[a-z]+:\/\/|(?:www\.)?store\.steampowered\.com\/)/i.test(input.value.trim());
  function setSearchLoading(loading, message = "") {
    preview.hidden = !loading;
    status.classList.toggle("visually-hidden", loading);
    report(status, message);
  }
  async function search() {
    const version = ++sequence;
    const query = input.value.trim();
    results.replaceChildren();
    results.hidden = true;
    if (!query) {
      setSearchLoading(false);
      return [];
    }
    setSearchLoading(true, "Searching…");
    try {
      const matches = await call("/api/games?q=" + encodeURIComponent(query));
      if (version !== sequence) return [];
      for (const game of matches) {
        const row = text("li");
        const entry = link(game.name, gameUrl(game.id));
        if (game.year) entry.append(text("span", game.year, "cell-note"));
        row.append(entry);
        results.append(row);
      }
      results.hidden = !matches.length;
      setSearchLoading(false);
      report(status, matches.length ? matches.length + (matches.length === 1 ? " result" : " results") : "No games found. Try another title or a Steam link.");
      return matches;
    } catch (error) {
      if (version === sequence) {
        setSearchLoading(false);
        report(status, error.message, true);
      }
      return [];
    }
  }
  input.addEventListener("input", () => {
    clearTimeout(pending);
    sequence++;
    results.hidden = true;
    setSearchLoading(false);
    if (!isURL()) pending = setTimeout(() => {
      pending = undefined;
      search();
    }, 180);
  });
  byId("search-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    clearTimeout(pending);
    pending = undefined;
    if (!isURL()) {
      const matches = await search();
      if (matches.length === 1) location.assign(gameUrl(matches[0].id));
      else if (matches.length) results.querySelector("a").focus();
      return;
    }
    results.hidden = true;
    const version = ++sequence;
    setSearchLoading(true, "Looking up the Steam game…");
    try {
      const value = input.value.trim();
      const url = /^[a-z]+:\/\//i.test(value) ? value : "https://" + value;
      const game = await call("/api/games/resolve/steam?url=" + encodeURIComponent(url));
      if (version === sequence) location.assign(gameUrl(game.id));
    } catch (error) {
      if (version === sequence) {
        setSearchLoading(false);
        report(status, error.message, true);
      }
    }
  });
  byId("search-form").parentElement.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && event.target === input && (pending || !preview.hidden)) {
      clearTimeout(pending);
      pending = undefined;
      sequence++;
      setSearchLoading(false);
    }
    if (results.hidden) return;
    const entries = Array.from(results.querySelectorAll("a"));
    const focused = entries.indexOf(document.activeElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? Math.min(focused + 1, entries.length - 1) :
        (focused < 0 ? entries.length - 1 : focused - 1);
      (entries[next] || input).focus();
    } else if (event.key === "Escape") {
      results.hidden = true;
      input.focus();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey &&
        !event.target.closest("input, textarea, select, [contenteditable]")) {
      event.preventDefault();
      input.focus();
    }
  });
  call("/api/settings").then(({sources}) => {
    const {data, updated} = sources.catalog;
    const date = updated && new Intl.DateTimeFormat(undefined, {dateStyle: "medium"}).format(updated * 1000);
    const count = data?.games && Number(data.games).toLocaleString() + " titles";
    byId("catalog-summary").textContent = ["Catalog · PCGameBenchmarks", count, date && "Updated " + date].filter(Boolean).join(" · ");
  }).catch(() => {}).finally(() => { byId("catalog-skeleton").hidden = true; });
  try {
    const {profile} = await call("/api/pc");
    const values = {GPU: profile.gpu?.name, CPU: profile.cpu?.trim().replace(/\s+\d+[- ]Core Processor$/i, ""), RAM: gib(profile.ram)};
    byId("summary").replaceChildren(...Object.entries(values).map(([label, value]) => {
      const chip = text("span", "", "chip");
      chip.append(text("small", label), text("strong", value || "Unavailable"));
      return chip;
    }));
  } catch (error) {
    report(byId("summary"), error.message, true);
  }
}

function definition(list, name, value) {
  const group = text("div");
  group.append(text("dt", name));
  const cell = text("dd");
  if (value instanceof Node) cell.append(value);
  else cell.textContent = value ?? "Unavailable";
  group.append(cell);
  list.append(group);
}

async function myPc() {
  const returnGame = new URLSearchParams(location.search).get("game");
  if (returnGame && /^(?:[1-9][0-9]{0,9}|local-[0-9a-f]{16})$/.test(returnGame)) {
    const returnLink = byId("hardware-return");
    returnLink.href = gameUrl(returnGame);
    returnLink.textContent = "Back to game →";
  }
  const status = byId("pc-status");
  const scanState = byId("scan-state");
  const setScanState = (state, value) => {
    scanState.className = "badge " + state;
    scanState.textContent = value;
  };
  const gpu = byId("gpu-select");
  const drives = byId("drive-options");
  const cpuOverride = byId("cpu-override");
  const gpuOverride = byId("gpu-override");
  const rescan = byId("rescan");
  const form = byId("hardware-form");
  const inventoryList = byId("inventory");
  const inventorySkeleton = byId("inventory-skeleton");
  const formSkeleton = byId("hardware-form-skeleton");
  function setHardwareLoading(loading) {
    inventorySkeleton.hidden = !loading;
    inventoryList.hidden = loading || !inventoryList.hasChildNodes();
    formSkeleton.hidden = !loading || !form.hidden;
    form.setAttribute("aria-busy", String(loading));
  }
  function spec(label, iconName, value, note, merged) {
    const card = text("div", "", "panel spec-card");
    const pictogram = text("span", "", "hardware-icon");
    pictogram.append(icon(iconName));
    const content = text("div");
    const description = text("dd", value || "Unavailable");
    if (note || merged > 1) {
      const meta = text("span", "", "spec-notes");
      if (note) meta.append(text("span", note, "cell-note"));
      if (merged > 1) meta.append(badge("missing", merged + " entries merged", false));
      description.append(meta);
    }
    content.append(text("dt", label), description);
    card.append(pictogram, content);
    return card;
  }
  function render(data, message = "") {
    const {inventory, settings, profile} = data;
    const duplicates = new Map();
    const adapters = inventory.gpus.map((adapter) => {
      const sameName = inventory.gpus.filter((gpu) => gpu.name === adapter.name).length;
      const index = (duplicates.get(adapter.name) || 0) + 1;
      duplicates.set(adapter.name, index);
      return {...adapter, label: sameName > 1 ? adapter.name + " · Adapter " + index : adapter.name};
    });
    inventoryList.replaceChildren(
      spec("Processor", "cpu", inventory.cpu?.trim()),
      adapters.length ? spec("Graphics adapter", "gpu", adapters[0].label, "Dedicated VRAM · " + gib(adapters[0].vram), adapters[0].merged_count) : spec("Graphics adapter", "gpu"),
      spec("Installed RAM", "ram", gib(inventory.ram)),
      spec("Operating system", "os", inventory.os, [inventory.arch, inventory.build && "Build " + inventory.build].filter(Boolean).join(" · ")),
      ...adapters.slice(1).map((adapter) => spec("Graphics adapter", "gpu", adapter.label, "Dedicated VRAM · " + gib(adapter.vram), adapter.merged_count)),
    );
    drives.replaceChildren(...inventory.drives.map((item) => {
      const free = profile.drive?.id === item.id ? profile.drive.free : item.free;
      const label = text("label", "", "drive-option");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "install-drive";
      input.value = item.id;
      input.checked = profile.drive?.id === item.id;
      const content = text("span");
      content.append(text("strong", item.id), text("small", free == null ? "Free space unavailable" : gib(free) + " free", "cell-note"));
      label.append(input, content, badge(item.media === "SSD" ? "pass" : "missing", item.media || "Type unknown", false));
      return label;
    }));
    if (!inventory.drives.length) drives.append(text("p", "No install drives detected.", "status-message"));
    gpu.replaceChildren(option("Automatic", ""), ...adapters.map((item) => option(item.label, item.id)));
    gpu.value = profile.gpu_selection === "manual" ? profile.gpu.id : "";
    cpuOverride.value = settings.cpu_override || "";
    gpuOverride.value = settings.gpu_override || "";
    form.hidden = false;
    const notices = [message];
    const incomplete = !inventory.cpu || !inventory.ram || !inventory.os || !adapters.length || !inventory.drives.length;
    setScanState(incomplete ? "unknown" : "pass", incomplete ? "Partial scan" : "Scan complete");
    if (incomplete && inventory.errors.length) notices.push("Some scan details were unavailable.");
    if (settings.cpu_override || settings.gpu_override) notices.push("Manual overrides are active.");
    report(status, notices.filter(Boolean).join(" "));
  }
  async function save(reset = false) {
    const controls = [rescan, ...form.querySelectorAll("button")];
    controls.forEach((node) => node.disabled = true);
    setHardwareLoading(true);
    status.classList.add("visually-hidden");
    report(status, reset ? "Resetting overrides…" : "Saving hardware…");
    try {
      const data = await call("/api/pc", {method: "PUT", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({gpu_id: gpu.value || null, drive_id: drives.querySelector(":checked")?.value || null,
          cpu_override: reset ? "" : cpuOverride.value, gpu_override: reset ? "" : gpuOverride.value})});
      render(data, reset ? "Overrides reset." : "Hardware settings saved.");
    } catch (error) {
      report(status, error.message, true);
    } finally {
      setHardwareLoading(false);
      status.classList.remove("visually-hidden");
      controls.forEach((node) => node.disabled = false);
    }
  }
  form.addEventListener("submit", (event) => { event.preventDefault(); save(); });
  byId("reset").addEventListener("click", () => save(true));
  async function scan(force) {
    const controls = [rescan, ...form.querySelectorAll("button")];
    controls.forEach((node) => node.disabled = true);
    scanState.className = "visually-hidden";
    report(scanState, "Scanning…");
    report(status, "");
    setHardwareLoading(true);
    try {
      render(await call(force ? "/api/pc/rescan" : "/api/pc", {method: force ? "POST" : "GET"}), force ? "Hardware scan updated." : "");
    } catch (error) {
      setScanState("fail", "Scan failed");
      report(status, error.message, true);
    } finally {
      setHardwareLoading(false);
      controls.forEach((node) => node.disabled = false);
    }
  }
  rescan.addEventListener("click", () => scan(true));
  await scan(false);
}

const BADGES = {
  pass: ["✓", "Meets"], fail: ["×", "Below"], unknown: ["?", "Unable to verify"],
  missing: ["–", "Unavailable"], measured: ["✓", "Measured"],
  estimated: ["≈", "Estimated"], unavailable: ["–", "Unavailable"],
};
const TIERS = {minimum: "Minimum", recommended: "Recommended"};
const VERDICTS = {pass: "Meets requirements", fail: "Below requirements", unknown: "Unable to verify",
  missing: "Requirements unavailable"};
const badge = (status, label, marker = true) =>
  text("span", (marker ? BADGES[status][0] + " " : "") + (label || BADGES[status][1]), "badge " + status);
function table(headings, className) {
  const node = text("table", "", className);
  const head = node.createTHead().insertRow();
  for (const heading of headings) {
    const column = text("th", heading);
    column.scope = "col";
    head.append(column);
  }
  return [node, node.createTBody()];
}
function column(row, label) {
  const cell = text("th", label);
  cell.scope = "row";
  row.append(cell);
}
function cell(row, label) {
  const node = row.insertCell();
  node.dataset.label = label;
  return node;
}
function details(label, content, url) {
  const block = text("details");
  block.append(text("summary", label));
  if (content) block.append(text("p", content));
  if (url) block.append(link("View source", url));
  return block;
}

function needsRanking(row) {
  return (row.key === "cpu" || row.key === "gpu") && row.status === "unknown";
}

function renderCompatibility(data, tiers, rankingsPending = false) {
  const {minimum, recommended} = tiers;
  let headline = "Compatibility is unverified";
  let description = "Review the individual checks and source details below.";
  let tone = "unknown";
  if (minimum.status === "pass") {
    headline = "Meets minimum requirements";
    description = "All minimum checks pass.";
    tone = "pass";
    if (recommended.status === "pass") {
      headline = "Meets recommended requirements";
      description = "All minimum and recommended checks pass.";
    } else if (recommended.status === "fail") {
      headline = "Meets minimum, below recommended";
      description += " Below recommended for " + recommended.rows.filter((row) => row.status === "fail").map((row) => row.label).join(", ") + ".";
    }
  } else if (minimum.status === "fail") {
    headline = "Below minimum requirements";
    description = "Below minimum for " + minimum.rows.filter((row) => row.status === "fail").map((row) => row.label).join(", ") + ".";
    tone = "fail";
  } else if (minimum.status === "unknown" && data.game.partial && minimum.rows.length &&
             minimum.rows.every((row) => row.status === "pass")) {
    headline = "Matches available minimum requirements";
    description = "All listed minimum checks pass. The catalog has partial requirements.";
  }
  const resultPanel = byId("game-summary");
  resultPanel.className = "panel result-summary " + tone;
  resultPanel.classList.toggle("mixed", tone === "pass" && recommended.status === "fail");
  byId("result-title").textContent = headline;
  byId("result-description").textContent = description;
  const resultIcon = byId("result-icon");
  resultIcon.setAttribute("aria-hidden", "true");
  resultIcon.replaceChildren(tone === "pass" ? icon("check") : tone === "fail" ? "×" : "?");

  const cards = byId("verdicts");
  cards.replaceChildren();
  const profiles = Object.keys(TIERS).map((tier) => {
    const seen = new Map();
    return new Map(tiers[tier].rows.map((row) => {
      const index = (seen.get(row.key) || 0) + 1;
      seen.set(row.key, index);
      return [row.key + ":" + index, row];
    }));
  });
  const keys = new Set([...profiles[0].keys(), ...profiles[1].keys()]);
  for (const [key, label] of Object.entries(TIERS)) {
    const tier = tiers[key];
    const card = text("section", "", "panel verdict");
    const partialMatch = data.game.partial && tier.status === "unknown" && tier.rows.length && tier.rows.every((row) => row.status === "pass");
    const state = tier.status === "missing" && key === "recommended" ? "No recommended requirements available" :
      (partialMatch ? "Matches available requirements" : VERDICTS[tier.status]);
    const header = text("div", "", "section-heading");
    header.append(text("h2", label), badge(tier.status, state));
    card.append(header);
    if (tier.rows.length) {
      const summary = text("div", "", "checks");
      summary.setAttribute("aria-hidden", "true");
      const rowsByKey = profiles[key === "minimum" ? 0 : 1];
      for (const component of keys) summary.append(text("span", "", rowsByKey.get(component)?.status || "missing"));
      card.append(summary);
      const passed = tier.rows.filter((row) => row.status === "pass").length;
      const failed = tier.rows.filter((row) => row.status === "fail");
      const unknown = tier.rows.length - passed - failed.length;
      const counts = [passed + " pass", failed.length && failed.length + " below (" + failed.map((row) => row.label).join(", ") + ")",
        unknown && unknown + " unverified"].filter(Boolean);
      let note = (passed === tier.rows.length ? passed + " of " + tier.rows.length + " checks pass" : counts.join(" · ")) + ".";
      if (data.game.partial) note += " Partial catalog data.";
      if (tier.rows.some((row) => row.approximate)) note += " Includes approximate hardware comparisons.";
      card.append(text("p", note));
    }
    if (tier.target) card.append(text("p", tier.target));
    cards.append(card);
  }
  const [comparison, body] = table(["Component", "Your PC", "Minimum", "Recommended"], "requirements");
  for (const key of keys) {
    const rows = profiles.map((result) => result.get(key));
    const match = rows.find(Boolean);
    const row = body.insertRow();
    if (rows.some((component) => component?.status === "fail")) row.className = "row-fail";
    column(row, match.label);
    cell(row, "Your PC").textContent = match.your_pc;
    for (const [index, tier] of Object.values(TIERS).entries()) {
      const td = cell(row, tier);
      const component = rows[index];
      if (component) td.append(badge(component.status), text("span", component.requirement, "requirement-text"));
      else td.append(badge("missing", "Unspecified", false));
      if (component?.approximate) td.append(text("span", "Approximate · " + component.score_source, "cell-note"));
      if (component?.reason) td.append(text("span", component.reason, "cell-note"));
      if (rankingsPending && component && needsRanking(component)) td.append(skeleton("rankings-skeleton"));
    }
  }
  const source = text("div", "", "requirement-source");
  for (const [key, title] of Object.entries(TIERS)) {
    const tier = data.game.tiers[key];
    if (tier.text) source.append(details(title + " source text", tier.text, data.game.url));
  }
  const target = byId("requirements");
  target.replaceChildren(keys.size ? comparison : text("p", "Requirements are unavailable.", "empty-row"), source);
}
const PERFORMANCE_PRESETS = ["Low", "Medium", "High", "Ultra"];
const fpsValue = (result) => result.range?.[0] ?? result.fps;
const fpsLabel = (result) => result.range ? result.range.join("–") : result.fps ?? "—";
const hasFps = (rows) => rows.some((row) => Number.isFinite(fpsValue(row)));
function renderFps(rows, resolution) {
  const node = text("table", "", "fps-table");
  node.setAttribute("aria-label", "Average FPS by preset");
  const body = node.createTBody();
  const ceiling = Math.max(120, ...rows.map((row) => row.range?.[1] ?? row.fps ?? 0));
  const scale = Math.ceil(ceiling / 60) * 60;
  for (const result of rows) {
    const row = body.insertRow();
    column(row, result.preset);
    if (result.status === "loading") {
      row.insertCell().append(skeleton("skeleton-fps-number"));
      row.insertCell().append(skeleton("skeleton-fps-track"));
      row.insertCell().append(skeleton("skeleton-fps-source"));
      continue;
    }
    const number = text("strong", fpsLabel(result), "fps-number");
    if (result.cap) number.append(text("small", "Model cap"));
    row.insertCell().append(number);
    const chart = row.insertCell();
    chart.setAttribute("aria-hidden", "true");
    const fps = fpsValue(result);
    if (Number.isFinite(fps)) {
      const track = text("div", "", "fps-track " + (fps >= 60 ? "pass" : fps >= 30 ? "unknown" : "fail"));
      const progress = document.createElement("progress");
      progress.max = scale;
      progress.value = fps;
      const tick = text("span", "", "fps-tick");
      tick.style.left = (60 / scale * 100) + "%";
      track.append(progress, tick);
      chart.append(track);
    }
    const source = row.insertCell();
    source.append(badge(result.status));
    if (result.source) {
      const parts = [result.details, result.low ? "1% low: " + result.low + " FPS" : "", result.stale ? "Cached " + stamp(result.updated) : ""];
      source.append(details(result.source, parts.filter(Boolean).join(" · "), result.url));
    }
  }
  const unavailable = rows.find((row) => row.status === "unavailable");
  const panel = byId("fps-results");
  panel.classList.remove("error");
  panel.replaceChildren(node);
  if (hasFps(rows)) {
    panel.append(text("p", "Bars scale from 0 to " + scale + " FPS · Tick marks 60 FPS · Bars use the lower end of ranges", "fps-note"));
  }
  if (unavailable?.details) panel.append(text("p", unavailable.details, "fps-note"));
  const best = ["Ultra", "High", "Medium", "Low"].map((preset) => rows.find((row) =>
    row.preset === preset && ["measured", "estimated"].includes(row.status) && fpsValue(row) >= 60)).find(Boolean);
  const highlight = byId("best-preset");
  highlight.hidden = !best;
  if (best) {
    const value = text("div");
    value.append(text("strong", best.preset), text("span", fpsLabel(best) + " FPS", "preset-value"));
    highlight.replaceChildren(text("small", "Best smooth preset · " + resolution), value,
      text("small", BADGES[best.status][1] + (best.cap ? " · Model cap" : "")));
  }
}
function setupExplanationHelp() {
  const trigger = byId("explanation-info");
  if (!trigger) return;
  const help = byId("explanation-help");
  const anchor = trigger.parentElement;
  let pinned = false;
  const setOpen = (open) => {
    help.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
  };
  const close = () => {
    pinned = false;
    setOpen(false);
  };
  trigger.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") setOpen(true);
  });
  anchor.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse" && !pinned && !trigger.matches(":focus-visible")) close();
  });
  trigger.addEventListener("focus", () => {
    if (trigger.matches(":focus-visible")) setOpen(true);
  });
  trigger.addEventListener("blur", close);
  trigger.addEventListener("click", () => {
    pinned = !pinned;
    setOpen(pinned);
  });
  document.addEventListener("pointerdown", (event) => {
    if (!anchor.contains(event.target) && !help.hidden) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !help.hidden) close();
  });
}

function renderExplanation(output, result) {
  const resolutions = ["1080p", "1440p", "4K"];
  const recommendation = result.recommendation;
  const matrix = text("table", "", "estimate-matrix");
  const header = matrix.createTHead().insertRow();
  for (const label of ["Preset", ...resolutions]) {
    const cell = text("th", label);
    cell.scope = "col";
    header.append(cell);
  }
  matrix.createCaption().textContent = "AI-estimated average FPS";
  const body = matrix.createTBody();
  for (const preset of PERFORMANCE_PRESETS) {
    const row = body.insertRow();
    const label = text("th", preset);
    label.scope = "row";
    row.append(label);
    const key = preset.toLowerCase();
    for (const resolution of resolutions) {
      const range = result.estimates[resolution][key];
      const cell = row.insertCell();
      if (range) {
        const {min_fps: min, max_fps: max} = range;
        cell.textContent = min === max ? min : min + "–" + max;
      } else {
        cell.textContent = "—";
        cell.classList.add("estimate-unavailable");
        cell.append(text("span", "Unavailable", "visually-hidden"));
      }
      if (recommendation?.resolution === resolution && recommendation.preset === key) {
        cell.classList.add("estimate-recommended");
        cell.append(text("span", "Recommended starting point", "visually-hidden"));
      }
    }
  }
  output.replaceChildren(text("p", result.summary, "explanation-summary"));
  if (recommendation) {
    const startingPoint = text("div", "", "estimate-recommendation");
    const preset = PERFORMANCE_PRESETS.find((label) => label.toLowerCase() === recommendation.preset);
    startingPoint.append(text("h3", "Start at " + recommendation.resolution + " · " + preset),
      text("p", recommendation.reason));
    output.append(startingPoint);
  }
  const notes = text("div", "", "estimate-notes");
  notes.append(text("p", "Native resolution · Ray tracing, upscaling and frame generation off · — means unavailable"));
  if (result.estimate_note) notes.append(text("p", result.estimate_note));
  if (result.stale) notes.append(text("p", "Cached explanation"));
  output.append(matrix, notes);
  output.hidden = false;
}

async function gamePage(key) {
  const source = byId("game-source");
  let sequence = 0;
  let fpsRequest;
  const resolution = byId("resolution");
  const fpsPanel = byId("fps-panel");
  const fpsResults = byId("fps-results");
  const fpsStatus = byId("fps-status");
  const explanationPanel = byId("explanation-panel");
  const explanationHelp = byId("explanation-help");
  setupExplanationHelp();
  function orderPerformancePanels(fpsAvailable) {
    if (!explanationPanel || !explanationHelp.hidden) return;
    if (fpsAvailable && explanationPanel.nextElementSibling === fpsPanel) fpsPanel.after(explanationPanel);
    if (!fpsAvailable && fpsPanel.nextElementSibling === explanationPanel) fpsPanel.before(explanationPanel);
  }

  async function reloadFps() {
    fpsRequest?.abort();
    fpsRequest = new AbortController();
    const captured = ++sequence;
    const selected = resolution.querySelector(":checked").value;
    fpsResults.setAttribute("aria-busy", "true");
    report(fpsStatus, "Loading FPS for " + selected + "…");
    renderFps(PERFORMANCE_PRESETS.map((preset) => ({preset, status: "loading"})), selected);
    try {
      const rows = await call(gameApi(key, "fps") + "?resolution=" + encodeURIComponent(selected), {signal: fpsRequest.signal});
      if (captured === sequence) {
        renderFps(rows, selected);
        orderPerformancePanels(hasFps(rows));
      }
    } catch (error) {
      if (captured === sequence && error.name !== "AbortError") {
        report(fpsResults, error.message, true);
        orderPerformancePanels(false);
      }
    } finally {
      if (captured === sequence) {
        fpsResults.setAttribute("aria-busy", "false");
        report(fpsStatus, "");
      }
    }
  }
  try {
    const data = await call(gameApi(key, "compatibility"));
    rememberGame(data.game);
    byId("game-title").textContent = data.game.name;
    document.title = data.game.name + " · Can I Run It?";
    const publisher = link(data.game.source, data.game.url);
    publisher.className = "source-link";
    publisher.append(icon("external"));
    source.replaceChildren(publisher, text("span",
      [data.profile.gpu?.name ? "Evaluated on " + data.profile.gpu.name : "No evaluation GPU detected",
        data.game.partial && "Partial data", data.game.stale && "Cached " + stamp(data.game.updated)].filter(Boolean).join(" · ")));
    const rankingsPending = Object.values(data.tiers).some((tier) => tier.rows.some(needsRanking));
    renderCompatibility(data, data.tiers, rankingsPending);
    byId("game-content").hidden = false;
    resolution.addEventListener("change", reloadFps);
    reloadFps();
    let explanationApplied = false;
    const explain = byId("explain");
    explain?.addEventListener("click", async () => {
      const output = byId("explanation");
      const status = byId("explanation-status");
      const preview = byId("explanation-skeleton");
      explain.disabled = true;
      output.hidden = true;
      preview.hidden = false;
      status.classList.add("visually-hidden");
      report(status, "Estimating performance…");
      try {
        const result = await call(gameApi(key, "explain"), {method: "POST"});
        renderExplanation(output, result);
        status.classList.add("visually-hidden");
        report(status, "AI performance estimates ready.");
        if (result.tiers) {
          explanationApplied = true;
          renderCompatibility(data, result.tiers);
        }
      } catch (error) {
        output.hidden = true;
        status.classList.remove("visually-hidden");
        report(status, error.message, true);
      } finally {
        preview.hidden = true;
        explain.disabled = false;
      }
    });
    if (rankingsPending) {
      const status = byId("rankings-status");
      report(status, "Checking hardware rankings…");
      call(gameApi(key, "rankings")).then((tiers) => {
        if (!explanationApplied) renderCompatibility(data, tiers);
      }).catch(() => {}).finally(() => {
        byId("requirements").querySelectorAll(".rankings-skeleton").forEach((node) => node.remove());
        report(status, "");
      });
    }
  } catch (error) {
    byId("game-title").textContent = "Game unavailable";
    report(source, error.message, true);
  } finally {
    byId("game-skeleton").hidden = true;
  }
}

async function settingsPage() {
  const status = byId("settings-status");
  const button = byId("refresh");
  const sources = byId("sources");
  const services = byId("services");
  const names = {catalog: "PCGameBenchmarks", benchmarks: "Open GPU Benchmarks",
    rankings: "FPSHQ hardware rankings", cpu_reference: "Blender Open Data"};
  const urls = {catalog: "https://huggingface.co/datasets/pcgamebenchmarks/pc-game-system-requirements-fps",
    benchmarks: "https://opengpubenchmarks.com/license/", rankings: "https://fpshq.com/en/data/",
    cpu_reference: "https://opendata.blender.org/download/"};
  function setSettingsLoading(loading) {
    for (const panel of [sources, services]) {
      byId(panel.id + "-skeleton").hidden = !loading;
      panel.hidden = loading || !panel.hasChildNodes();
    }
    status.classList.toggle("visually-hidden", loading);
  }
  async function load() {
    const result = await call("/api/settings");
    sources.replaceChildren();
    for (const [key, name] of Object.entries(names)) {
      const entry = result.sources[key];
      const info = text("span");
      info.append(link(name, urls[key]));
      if (entry.data) {
        const version = [entry.data.version, entry.data.games ? entry.data.games + " titles" : null,
          entry.updated ? "Updated " + stamp(entry.updated) : entry.data.generated_at?.split("T")[0]].filter(Boolean);
        info.append(text("span", version.join(" · "), "cell-note"));
      } else info.append(text("span", "No saved snapshot", "cell-note"));
      definition(sources, {catalog: "Game catalog", benchmarks: "FPS benchmarks",
        rankings: "Online hardware scores", cpu_reference: "Offline CPU scores"}[key], info);
    }
    services.replaceChildren();
    definition(services, "Groq", result.groq ? "Configured" : "Optional · set GROQ_API_KEY before launch");
    definition(services, "Network", result.offline ? "Offline mode" : "Online providers enabled");
  }
  button.addEventListener("click", async () => {
    button.disabled = true;
    setSettingsLoading(true);
    report(status, "Refreshing data…");
    try {
      const results = await call("/api/settings/refresh", {method: "POST"});
      await load();
      report(status, Object.entries(results).map(([key, value]) => names[key] + " — " + (value.ok ? "updated." : value.message)).join(" "));
    } catch (error) {
      report(status, error.message, true);
    } finally {
      setSettingsLoading(false);
      button.disabled = false;
    }
  });
  button.disabled = true;
  try {
    await load();
    report(status, "");
  } catch (error) {
    report(status, error.message, true);
  } finally {
    setSettingsLoading(false);
    button.disabled = false;
  }
}

const page = document.body.dataset.page;
if (page === "/") home();
else if (page === "/my-pc") myPc();
else if (page === "/settings") settingsPage();
else gamePage(document.body.dataset.game);
