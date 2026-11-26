"use strict";

const byId = (id) => document.getElementById(id);
const setExpanded = (node, open) => {
  node.inert = !open;
  node.hidden = !open;
};
function revealUpdate(node) {
  motion(node, [{opacity: .76}, {opacity: 1}], "dur-state");
}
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
const recentGamesPreview = 3;
const isSteamHeader = (path) => typeof path === "string" &&
  /^(?:[a-f0-9]{40}\/)?header(?:_alt_assets_[0-9]+)?\.jpg(?:\?t=[0-9]+)?$/.test(path);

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

function rememberGame({id, name, year, header_art}) {
  try {
    const previous = recentGames();
    const header = header_art ?? previous.find((game) => game.id === id)?.header_art;
    const games = [{id, name, year, header_art: header}, ...previous.filter((game) => game.id !== id)];
    localStorage.setItem(recentGamesKey, JSON.stringify(games.slice(0, recentGamesLimit)));
  } catch {
    // The game page still works when browser storage is unavailable.
  }
}

function steamArtwork({id, header_art}, style) {
  if (document.body.hasAttribute("data-offline") || !/^[1-9][0-9]{0,9}$/.test(id) || Number(id) > 2 ** 32 - 1) return null;
  const base = "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/" + id + "/";
  const header = base + (isSteamHeader(header_art) ? header_art : "header.jpg");
  const hero = base + "library_hero.jpg";
  const banner = style === "game-heading-art";
  const image = text("img", "", style);
  image.alt = "";
  image.decoding = "async";
  if (!banner) image.loading = "lazy";
  image.addEventListener("error", async () => {
    if (banner) {
      if (image.src === hero) image.src = header;
      else image.remove();
      return;
    }
    if (image.src === hero) {
      image.remove();
      return;
    }
    if (image.src === header) {
      try {
        const {header_art: recovered} = await call(gameApi(id, "artwork"));
        if (!image.isConnected) return;
        if (isSteamHeader(recovered) && base + recovered !== header) {
          image.src = base + recovered;
          return;
        }
      } catch {
        // The hero image can still be available when Steam metadata is unavailable.
      }
    }
    if (image.isConnected) image.src = hero;
  });
  image.src = banner ? hero : header;
  return image;
}

function renderGameCards(list, games, description, artwork) {
  list.replaceChildren(...games.map((game) => {
    const item = text("li");
    const card = link("", gameUrl(game.id));
    card.className = "game-card panel" + (artwork === "release-art" ? " release-card" : "");
    const body = text("span", "", "game-card-body");
    const label = text("span");
    label.append(text("strong", game.name));
    const detail = description?.(game);
    if (detail) label.append(text("small", detail));
    body.append(label, icon("right"));
    const image = artwork && steamArtwork(game, artwork);
    if (image && artwork === "release-art") card.append(image);
    if (image && artwork === "recent-art") body.prepend(image);
    card.append(body);
    item.append(card);
    return item;
  }));
  list.hidden = games.length === 0;
}

function setupRecentGames() {
  const section = byId("recent-games-section");
  const list = byId("recent-games");
  const more = byId("recent-games-more");
  const moreList = more.querySelector("ul");
  const toggle = byId("recent-games-toggle");
  const caption = toggle.querySelector("span");
  let expanded = false;

  function updateVisibility() {
    const canExpand = moreList.childElementCount > 0;
    if (!canExpand) expanded = false;
    toggle.hidden = !canExpand;
    toggle.setAttribute("aria-expanded", String(expanded));
    caption.textContent = expanded ? "Show fewer" : "Show all " + (list.childElementCount + moreList.childElementCount);
    setExpanded(more, expanded);
  }

  function refresh() {
    const games = recentGames();
    renderGameCards(list, games.slice(0, recentGamesPreview), ({year}) => year, "recent-art");
    renderGameCards(moreList, games.slice(recentGamesPreview), ({year}) => year, "recent-art");
    section.hidden = games.length === 0;
    updateVisibility();
  }

  toggle.addEventListener("click", () => {
    expanded = !expanded;
    updateVisibility();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) refresh();
  });
  window.addEventListener("storage", (event) => {
    if (event.key === recentGamesKey || event.key === null) refresh();
  });
  refresh();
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
      const groups = byId("monthly-releases");
      const tiers = ["Steam Gold tier", "Steam Silver tier", "Steam Bronze tier"];
      for (const [index, label] of tiers.entries()) {
        const releases = games.filter(({tier}) => tier === index + 1);
        if (!releases.length) continue;
        const group = text("div");
        const list = text("ul", "", "game-card-grid");
        renderGameCards(list, releases, null, "release-art");
        group.append(text("h3", label), list);
        groups.append(group);
      }
      groups.hidden = false;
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
  setupRecentGames();
  loadMonthlyReleases();
  loadPopularGames();
  const input = byId("game-search");
  const status = byId("search-status");
  const options = byId("search-options");
  const results = byId("search-results");
  const preview = byId("search-skeleton");
  let pending;
  let loadingTimer;
  let searching = false;
  let sequence = 0;
  const isURL = () => /^(?:[a-z]+:\/\/|(?:www\.)?store\.steampowered\.com\/)/i.test(input.value.trim());
  function setSearchLoading(loading, message = "") {
    clearTimeout(loadingTimer);
    searching = loading;
    status.classList.toggle("visually-hidden", loading);
    report(status, message);
    if (loading) {
      loadingTimer = setTimeout(() => {
        results.hidden = true;
        preview.hidden = false;
        setExpanded(options, true);
      }, 120);
    }
  }
  async function search() {
    const version = ++sequence;
    const query = input.value.trim();
    setExpanded(options, false);
    if (!query) {
      setSearchLoading(false);
      return [];
    }
    setSearchLoading(true, "Searching…");
    try {
      const matches = await call("/api/games?q=" + encodeURIComponent(query));
      if (version !== sequence) return [];
      results.replaceChildren();
      for (const game of matches) {
        const row = text("li");
        const entry = link(game.name, gameUrl(game.id));
        if (game.year) entry.append(text("span", game.year, "cell-note"));
        row.append(entry);
        results.append(row);
      }
      setSearchLoading(false);
      if (matches.length) {
        const replacingPreview = !options.hidden;
        preview.hidden = true;
        results.hidden = false;
        setExpanded(options, true);
        if (replacingPreview) revealUpdate(results);
      } else {
        setExpanded(options, false);
      }
      report(status, matches.length ? matches.length + (matches.length === 1 ? " result" : " results") : "No games found. Try another title or a Steam link.");
      return matches;
    } catch (error) {
      if (version === sequence) {
        setSearchLoading(false);
        setExpanded(options, false);
        report(status, error.message, true);
      }
      return [];
    }
  }
  input.addEventListener("input", () => {
    clearTimeout(pending);
    sequence++;
    setExpanded(options, false);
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
    setExpanded(options, false);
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
        setExpanded(options, false);
        report(status, error.message, true);
      }
    }
  });
  byId("search-form").parentElement.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && event.target === input && (pending || searching)) {
      clearTimeout(pending);
      pending = undefined;
      sequence++;
      setSearchLoading(false);
      setExpanded(options, false);
    }
    if (options.hidden || results.hidden) return;
    const entries = Array.from(results.querySelectorAll("a"));
    const focused = entries.indexOf(document.activeElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? Math.min(focused + 1, entries.length - 1) :
        (focused < 0 ? entries.length - 1 : focused - 1);
      (entries[next] || input).focus();
    } else if (event.key === "Escape") {
      input.focus();
      setExpanded(options, false);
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
    revealUpdate(byId("summary"));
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
  return group;
}

async function myPc() {
  const returnGame = new URLSearchParams(location.search).get("game");
  if (returnGame && /^(?:[1-9][0-9]{0,9}|local-[0-9a-f]{16})$/.test(returnGame)) {
    const returnLink = byId("hardware-return");
    returnLink.href = gameUrl(returnGame);
    returnLink.textContent = "Back to game →";
  }
  const status = byId("pc-status");
  const saveStatus = byId("hardware-save-status");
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
  const activeProfile = byId("active-profile");
  const profileSkeleton = byId("profile-skeleton");
  const inventoryList = byId("inventory");
  const inventorySkeleton = byId("inventory-skeleton");
  const formSkeleton = byId("hardware-form-skeleton");
  function setHardwareLoading(loading) {
    profileSkeleton.hidden = !loading || !activeProfile.hidden;
    inventorySkeleton.hidden = !loading || !inventoryList.hidden;
    formSkeleton.hidden = !loading || !form.hidden;
    inventoryList.setAttribute("aria-busy", String(loading));
    rescan.disabled = loading;
    for (const control of form.querySelectorAll("button, input, select")) control.disabled = loading;
  }
  function spec(label, iconName, value, note, merged, selected = false) {
    const card = text("div", "", "panel spec-card");
    const pictogram = text("span", "", "hardware-icon");
    pictogram.append(icon(iconName));
    const content = text("div");
    const description = text("dd", value || "Unavailable");
    if (note) description.append(text("span", note, "cell-note"));
    if (merged > 1) {
      const diagnostics = text("details", "", "hardware-details");
      diagnostics.append(text("summary", "Detection details"), text("p", merged + " entries merged from the hardware scan."));
      description.append(diagnostics);
    }
    const term = text("dt", label);
    if (selected) term.append(badge("neutral", "In use", false));
    card.classList.toggle("secondary-spec", ["cpu", "gpu"].includes(iconName));
    spotlight(card);
    content.append(term, description);
    card.append(pictogram, content);
    return card;
  }
  function profileValue(value, marker, note) {
    const content = text("span", "", "profile-value");
    content.append(text("strong", value || "Unavailable"));
    if (marker) content.append(badge(marker === "Override" ? "estimated" : "neutral", marker, false));
    if (note) content.append(text("small", note));
    return content;
  }
  function render(data) {
    const {inventory, settings, profile} = data;
    const hadProfile = !activeProfile.hidden;
    const duplicates = new Map();
    const adapters = inventory.gpus.map((adapter) => {
      const sameName = inventory.gpus.filter((gpu) => gpu.name === adapter.name).length;
      const index = (duplicates.get(adapter.name) || 0) + 1;
      duplicates.set(adapter.name, index);
      return {...adapter, label: sameName > 1 ? adapter.name + " · Adapter " + index : adapter.name};
    });
    const adapter = adapters.find(({id}) => id === profile.gpu?.id);
    const gpuName = settings.gpu_override ? profile.gpu?.name : adapter?.label ?? profile.gpu?.name;
    const gpuMarker = settings.gpu_override ? "Override" : {automatic: "Automatic", manual: "Manual"}[profile.gpu_selection];
    const drive = profile.drive;
    activeProfile.replaceChildren();
    definition(activeProfile, "Graphics", profileValue(gpuName, gpuMarker));
    definition(activeProfile, "Processor", profileValue(profile.cpu, settings.cpu_override ? "Override" : ""));
    definition(activeProfile, "Install drive", profileValue(drive?.id, drive?.media || (drive ? "Type unknown" : ""),
      drive && (drive.free == null ? "Free space unavailable" : gib(drive.free) + " free")));
    activeProfile.hidden = false;
    if (hadProfile) revealUpdate(activeProfile);
    byId("profile-unavailable").hidden = true;
    byId("edit-hardware").hidden = false;
    inventoryList.replaceChildren(
      spec("Processor", "cpu", inventory.cpu?.trim(), null, null, Boolean(inventory.cpu && !settings.cpu_override)),
      adapters.length ? spec("Graphics adapter", "gpu", adapters[0].label, "Dedicated VRAM · " + gib(adapters[0].vram), adapters[0].merged_count, !settings.gpu_override && adapters[0].id === adapter?.id) : spec("Graphics adapter", "gpu"),
      spec("Installed RAM", "ram", gib(inventory.ram)),
      spec("Operating system", "os", inventory.os, [inventory.arch, inventory.build && "Build " + inventory.build].filter(Boolean).join(" · ")),
      ...adapters.slice(1).map((adapter) => spec("Graphics adapter", "gpu", adapter.label, "Dedicated VRAM · " + gib(adapter.vram), adapter.merged_count, !settings.gpu_override && adapter.id === profile.gpu?.id)),
    );
    inventoryList.hidden = false;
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
    const incomplete = !inventory.cpu || !inventory.ram || !inventory.os || !adapters.length || !inventory.drives.length;
    setScanState(incomplete ? "unknown" : "pass", incomplete ? "Partial scan" : "Scan complete");
    return incomplete && inventory.errors.length ? "Some scan details were unavailable." : "";
  }
  async function save(reset = false) {
    const focused = document.activeElement;
    setHardwareLoading(true);
    report(saveStatus, reset ? "Resetting overrides…" : "Saving hardware…");
    try {
      const data = await call("/api/pc", {method: "PUT", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({gpu_id: gpu.value || null, drive_id: drives.querySelector(":checked")?.value || null,
          cpu_override: reset ? "" : cpuOverride.value, gpu_override: reset ? "" : gpuOverride.value})});
      report(status, render(data));
      report(saveStatus, reset ? "Overrides reset." : "Hardware settings saved.");
    } catch (error) {
      report(saveStatus, error.message, true);
    } finally {
      setHardwareLoading(false);
      if (form.contains(focused) && document.activeElement === document.body) focused.focus();
    }
  }
  form.addEventListener("submit", (event) => { event.preventDefault(); save(); });
  byId("reset").addEventListener("click", () => save(true));
  async function scan(force) {
    const focused = document.activeElement;
    rescan.toggleAttribute("data-working", force);
    setScanState("neutral", "Scanning…");
    report(status, "");
    report(saveStatus, "");
    setHardwareLoading(true);
    try {
      const notice = render(await call(force ? "/api/pc/rescan" : "/api/pc", {method: force ? "POST" : "GET"}));
      report(status, [force ? "Hardware scan updated." : "", notice].filter(Boolean).join(" "));
    } catch (error) {
      setScanState("fail", "Scan failed");
      byId("profile-unavailable").hidden = !activeProfile.hidden;
      report(status, error.message, true);
    } finally {
      rescan.removeAttribute("data-working");
      setHardwareLoading(false);
      if (focused === rescan && document.activeElement === document.body) rescan.focus();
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
function badge(status, label, marker = true) {
  const node = text("span", (marker ? BADGES[status][0] + " " : "") + (label || BADGES[status][1]), "badge " + status);
  const hint = status === "estimated" ? "Estimated from available benchmark data rather than a direct measurement for this setup."
    : status === "unknown" ? "Available data is insufficient to verify this check." : null;
  if (hint) {
    node.tabIndex = 0;
    node.append(text("span", hint, "badge-hint"));
  }
  return node;
}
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
  const body = text("div");
  const summary = text("summary", label);
  summary.setAttribute("aria-expanded", "false");
  block.addEventListener("toggle", () => summary.setAttribute("aria-expanded", String(block.open)));
  block.append(summary, body);
  if (content) body.append(text("p", content));
  if (url) body.append(link("View source", url));
  return block;
}

const requirementRowId = (key) => "requirement-" + key.replace(":", "-");

function renderCompatibility(data, tiers, entrance = false) {
  const {minimum, recommended} = tiers;
  let headline = "Compatibility is unverified";
  let description = "Review the individual checks and source details below.";
  let shortfallTier;
  let tone = "unknown";
  if (["runs", "playable"].includes(data.status)) {
    headline = "Meets minimum requirements";
    description = "All minimum checks pass.";
    tone = "pass";
    if (data.status === "runs") {
      headline = "Meets recommended requirements";
      description = "All minimum and recommended checks pass.";
    } else if (recommended.status === "fail") {
      headline = "Meets minimum, below recommended";
      shortfallTier = "recommended";
      tone = "mixed";
    }
  } else if (data.status === "below") {
    headline = "Below minimum requirements";
    description = "";
    shortfallTier = "minimum";
    tone = "fail";
  } else if (minimum.status === "unknown" && data.game.partial && minimum.rows.length &&
             minimum.rows.every((row) => row.status === "pass")) {
    headline = "Matches available minimum requirements";
    description = "All listed minimum checks pass. The catalog has partial requirements.";
  }
  const resultPanel = byId("game-summary");
  resultPanel.className = "panel result-summary " + tone;
  byId("result-title").textContent = headline;
  byId("result-icon").replaceChildren(tone === "pass" ? icon("check") : {mixed: "!", fail: "×", unknown: "?"}[tone]);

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
  const focusedId = document.activeElement?.id;
  const summary = byId("result-description");
  summary.textContent = description;
  const shortfalls = byId("result-shortfalls");
  shortfalls.replaceChildren();
  if (shortfallTier) {
    const profile = profiles[shortfallTier === "minimum" ? 0 : 1];
    for (const [key, row] of profile) {
      if (row.status !== "fail") continue;
      const jump = link(row.label + " below " + shortfallTier, "#" + requirementRowId(key));
      jump.id = "jump-" + requirementRowId(key);
      const item = text("li");
      item.append(jump);
      shortfalls.append(item);
    }
  }
  shortfalls.hidden = !shortfalls.childElementCount;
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
      for (const [index, component] of [...keys].entries()) {
        const pip = text("span", "", rowsByKey.get(component)?.status || "missing");
        pip.style.setProperty("--i", Math.min(index, 7));
        summary.append(pip);
      }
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
    row.id = requirementRowId(key);
    row.tabIndex = -1;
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
      const space = component?.space;
      if (space?.needed != null && space.free != null) {
        const over = space.needed > space.free;
        const meter = text("span", "", "storage-meter " + (over ? "fail" : "pass"));
        const fill = text("span");
        fill.style.transform = "scaleX(" + Math.min(1, space.needed / Math.max(1, space.free)) + ")";
        meter.setAttribute("aria-hidden", "true");
        meter.append(fill);
        td.append(text("span", gib(space.needed) + " needed · " + gib(space.free) + " free",
          "cell-note" + (over ? " error" : "")), meter);
        if (entrance) whenVisible(meter, () => motion(fill, [{transform: "scaleX(0)"}, {transform: fill.style.transform}], "dur-number-update"));
      }
    }
  }
  const source = text("div", "", "requirement-source");
  for (const [key, title] of Object.entries(TIERS)) {
    const tier = data.game.tiers[key];
    if (tier.text) source.append(details(title + " source text", tier.text, data.game.url));
  }
  const target = byId("requirements");
  target.replaceChildren(keys.size ? comparison : text("p", "Requirements are unavailable.", "empty-row"), source);
  if (entrance) Array.from(body.rows).slice(0, 8).forEach((row, index) => revealOnScroll(row, index, "translateY(12px)", "stagger-short"));
  if (focusedId?.startsWith("requirement-") || focusedId?.startsWith("jump-requirement-")) {
    const focused = byId(focusedId) || byId(focusedId.replace(/^jump-/, ""));
    focused?.focus({preventScroll: true});
  }
}
const PERFORMANCE_PRESETS = ["Low", "Medium", "High", "Ultra"];
const fpsRowId = (resolution, preset) => "fps-" + resolution + "-" + preset.toLowerCase();
const fpsValue = (result) => result.range?.[0] ?? result.fps;
const fpsLabel = (result) => result.range ? result.range.join("–") : result.fps ?? "—";
const hasFps = (rows) => rows.some((row) => Number.isFinite(fpsValue(row)));
function pickPreset(rows) {
  const available = rows.filter((row) => ["measured", "estimated"].includes(row.status) && Number.isFinite(fpsValue(row)));
  available.sort((a, b) => PERFORMANCE_PRESETS.indexOf(b.preset) - PERFORMANCE_PRESETS.indexOf(a.preset));
  return available.find((row) => fpsValue(row) >= 60) ||
    available.reduce((best, row) => !best || fpsValue(row) > fpsValue(best) ? row : best, null);
}

function renderFps(rows, resolution, {initial = false, fullReveal = false, headline = pickPreset(rows)} = {}) {
  const panel = byId("fps-results");
  let table = panel.querySelector("table");
  if (!table) {
    table = text("table", "", "fps-table");
    table.setAttribute("aria-label", "Average FPS by preset");
    table.createTBody();
    panel.replaceChildren(table);
  }
  const body = table.tBodies[0];
  const ceiling = Math.max(120, ...rows.map((row) => row.range?.[1] ?? row.fps ?? 0));
  const scale = Math.ceil(ceiling / 60) * 60;
  let tickLabeled = false;
  const play = [];
  for (const [index, preset] of PERFORMANCE_PRESETS.entries()) {
    const result = rows.find((item) => item.preset === preset) || {preset, status: "unavailable"};
    let row = body.rows[index];
    if (!row) {
      row = body.insertRow();
      row.tabIndex = -1;
      column(row, preset);
      row.insertCell().append(text("strong", "", "fps-number"));
      const chart = row.insertCell();
      chart.setAttribute("aria-hidden", "true");
      const track = text("div", "", "fps-track");
      track.append(text("span", "", "fps-fill"), text("span", "", "fps-tick"));
      chart.append(track);
      row.insertCell();
    }
    row.id = fpsRowId(resolution, preset);
    const [numberCell, chart, source] = [...row.cells].slice(1);
    const number = numberCell.firstElementChild;
    const track = chart.firstElementChild;
    const [fill, tick] = track.children;
    const fps = fpsValue(result);
    const valid = Number.isFinite(fps);
    const previous = number.fps;
    const previousScale = fill.dataset.scale || 0;
    const fraction = valid ? Math.max(0, fps / scale) : 0;
    number.fps = valid ? result.range || fps : undefined;
    number.removeAttribute("aria-label");
    number.textContent = valid ? fpsLabel(result) : "No data";
    if (result.cap) number.append(text("small", "Model cap"));
    track.hidden = !valid;
    track.className = "fps-track " + (fps >= 60 ? "pass" : fps >= 30 ? "unknown" : "fail");
    fill.style.transform = "scaleX(" + fraction + ")";
    fill.dataset.scale = fraction;
    tick.style.left = (60 / scale) * 100 + "%";
    tick.replaceChildren();
    if (valid && !tickLabeled) {
      tick.append(text("span", "60 FPS", "fps-tick-label"));
      track.classList.add("has-tick-label");
      tickLabeled = true;
    }
    if (valid) play.push(() => {
      const duration = initial ? "dur-number" : "dur-number-update";
      const delay = initial ? index * motionTime("stagger-bar") : 0;
      const numberValue = text("span");
      number.replaceChildren(numberValue);
      if (result.cap) number.append(text("small", "Model cap"));
      animateNumber(numberValue, result.range || fps, {previous, delay, duration, format: formatFps});
      const growth = motion(fill, [{transform: "scaleX(" + previousScale + ")"}, {transform: fill.style.transform}],
        duration, {delay, fill: "backwards"});
      if (fps >= 60) growth?.finished.then(() => {
        tick.classList.remove("tick-flash");
        motion(tick, [{opacity: 0}, {opacity: 1}, {opacity: 0}], "dur-tick");
      }, () => {});
    });
    else if (!initial && previous !== undefined) motion(number, [{opacity: .35}, {opacity: 1}], "dur-state");
    source.replaceChildren(badge(result.status));
    if (result.source) {
      const parts = [result.details, result.low ? "1% low: " + result.low + " FPS" : "", result.stale ? "Cached " + stamp(result.updated) : ""];
      source.append(details(result.source, parts.filter(Boolean).join(" · "), result.url));
    }
  }
  const run = () => {
    if (panel.fpsRevision === rows) play.forEach((animate) => animate());
  };
  panel.fpsRevision = rows;
  if (initial) whenVisible(panel, run, .4);
  else run();
  panel.querySelectorAll(".fps-note").forEach((node) => node.remove());
  if (hasFps(rows)) panel.append(text("p", "Scale: 0–" + scale + " FPS · Bars use the lower end of ranges", "fps-note"));
  const unavailable = rows.find((row) => row.status === "unavailable" && row.details);
  if (unavailable) panel.append(text("p", unavailable.details, "fps-note"));

  const highlight = byId("best-preset");
  if (!headline) {
    highlight.previousFps = undefined;
    highlight.replaceChildren(text("p", "No data · " + resolution, "preset-note"));
    return;
  }
  const value = text("p", "", "preset-value");
  const digits = text("span");
  const next = headline.range || headline.fps;
  const previous = highlight.previousFps;
  highlight.previousFps = next;
  value.append(digits, text("span", " FPS", "preset-unit"));
  const metadata = [BADGES[headline.status][1], resolution, headline.preset];
  if (headline.cap) metadata.push("Model cap");
  highlight.replaceChildren(value, text("p", metadata.join(" · "), "preset-note"));
  if (initial && !fullReveal) digits.textContent = formatFps(next);
  else animateNumber(digits, next, {previous, format: formatFps, duration: initial ? "dur-number" : "dur-number-update",
    delay: fullReveal ? motionTime("delay-fps") : 0});
  highlight.append(text("p", fpsValue(headline) >= 60 ? "Best preset for 60 FPS" :
    rows.some((row) => row.range?.[1] >= 60) ? "Lower estimates are below 60 FPS" : "No preset reaches 60 FPS", "preset-context"));
}
const formatFps = (value) => Array.isArray(value) ? value.join("–") : String(value);

function setupExplanationHelp() {
  const trigger = byId("explanation-info");
  if (!trigger) return;
  const help = byId("explanation-help");
  const anchor = trigger.parentElement;
  let pinned = false;
  const setOpen = (open) => {
    setExpanded(help, open);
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
  let displayedResolution;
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
    report(fpsStatus, "Loading " + selected + "…" + (displayedResolution ? " Showing " + displayedResolution + "." : ""));
    try {
      const rows = await call(gameApi(key, "fps") + "?resolution=" + encodeURIComponent(selected), {signal: fpsRequest.signal});
      if (captured === sequence) {
        renderFps(rows, selected);
        displayedResolution = hasFps(rows) ? selected : null;
        report(fpsStatus, selected + " · By graphics preset");
        orderPerformancePanels(hasFps(rows));
      }
    } catch (error) {
      if (captured === sequence && error.name !== "AbortError") {
        report(fpsStatus, "Could not load " + selected + "." + (displayedResolution ? " Showing " + displayedResolution + "." : ""));
        if (!displayedResolution) {
          byId("best-preset").replaceChildren(text("p", "Could not load FPS · " + selected, "preset-note"));
          report(fpsResults, error.message, true);
          orderPerformancePanels(false);
        }
      }
    } finally {
      if (captured === sequence) {
        fpsResults.setAttribute("aria-busy", "false");
      }
    }
  }
  try {
    const data = await call(gameApi(key, "result"));
    rememberGame(data.game);
    byId("game-title").textContent = data.game.name;
    const artwork = steamArtwork(data.game, "game-heading-art");
    if (artwork) byId("game-backdrop").append(artwork);
    document.title = data.game.name + " · Can I Run It?";
    const publisher = link(data.game.source, data.game.url);
    publisher.className = "source-link";
    publisher.append(icon("external"));
    source.replaceChildren(publisher, text("span",
      [data.profile.gpu?.name ? "Evaluated on " + data.profile.gpu.name : "No evaluation GPU detected",
        data.game.partial && "Partial data", data.game.stale && "Cached " + stamp(data.game.updated)].filter(Boolean).join(" · ")));
    const fullReveal = sessionOnce("verdict:" + data.game.id);
    byId("main").classList.add(fullReveal ? "verdict-entrance" : "verdict-return");
    renderCompatibility(data, data.tiers, true);
    byId("game-content").hidden = false;
    renderFps(data.fpsRows, "1080p", {initial: true, headline: data.headlineFps, fullReveal});
    const matchBackdrop = () => {
      const main = byId("main");
      const height = byId("game-summary").getBoundingClientRect().bottom - main.getBoundingClientRect().top;
      main.style.setProperty("--backdrop-height", Math.max(0, height) + "px");
    };
    matchBackdrop();
    if ("ResizeObserver" in window) new ResizeObserver(matchBackdrop).observe(byId("main"));
    displayedResolution = "1080p";
    report(fpsStatus, "1080p · By graphics preset");
    orderPerformancePanels(hasFps(data.fpsRows));
    resolution.addEventListener("change", reloadFps);
    const explain = byId("explain");
    explain?.addEventListener("click", async () => {
      const output = byId("explanation");
      const status = byId("explanation-status");
      const preview = byId("explanation-skeleton");
      const focused = document.activeElement === explain;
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
        if (result.tiers) renderCompatibility(data, result.tiers);
      } catch (error) {
        output.hidden = true;
        status.classList.remove("visually-hidden");
        report(status, error.message, true);
      } finally {
        preview.hidden = true;
        explain.disabled = false;
        if (focused && document.activeElement === document.body) explain.focus();
      }
    });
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
      byId(panel.id + "-skeleton").hidden = !loading || !panel.hidden;
      panel.setAttribute("aria-busy", String(loading));
      panel.hidden = !panel.hasChildNodes();
    }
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
    const focused = document.activeElement === button;
    button.disabled = true;
    button.setAttribute("data-working", "");
    setSettingsLoading(true);
    report(status, "Refreshing data…");
    try {
      const results = await call("/api/settings/refresh", {method: "POST"});
      await load();
      revealUpdate(sources);
      revealUpdate(services);
      report(status, Object.entries(results).map(([key, value]) => names[key] + " — " + (value.ok ? "updated." : value.message)).join(" "));
    } catch (error) {
      report(status, error.message, true);
    } finally {
      setSettingsLoading(false);
      button.removeAttribute("data-working");
      button.disabled = false;
      if (focused && document.activeElement === document.body) button.focus();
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
    status.classList.remove("visually-hidden");
    button.disabled = false;
  }
}

const page = document.body.dataset.page;
if (page === "/") home();
else if (page === "/my-pc") myPc();
else if (page === "/settings") settingsPage();
else gamePage(document.body.dataset.game);
