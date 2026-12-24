"use strict";

const byId = (id) => document.getElementById(id);
const DEFAULT_FPS = 60;
// Older builds also wrote temporary game-page choices to canirunit.fpsTarget.
const targetPreferenceKey = "canirunit.settings.fpsTarget";
function readPreferences() {
  const defaults = {resolution: "1080p", target: DEFAULT_FPS};
  try {
    const resolution = localStorage.getItem("canirunit.resolution");
    const target = Number(localStorage.getItem(targetPreferenceKey));
    if (["1080p", "1440p", "4K"].includes(resolution)) defaults.resolution = resolution;
    if (Number.isInteger(target) && target >= 1 && target <= 500) defaults.target = target;
  } catch { /* Storage may be disabled. */ }
  return defaults;
}

const preferences = readPreferences();
function savePreferences(resolution, target) {
  Object.assign(preferences, {resolution, target});
  try {
    localStorage.setItem("canirunit.resolution", resolution);
    localStorage.setItem(targetPreferenceKey, target);
    return true;
  } catch { return false; }
}

window.addEventListener("pageshow", ({persisted}) => {
  if (!persisted) return;
  const current = readPreferences();
  if (current.resolution !== preferences.resolution || current.target !== preferences.target) location.reload();
});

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
  if (response.ok) return response.json();
  const payload = await response.json().catch((error) => {
    if (error.name === "AbortError") throw error;
    return null;
  });
  throw new Error(typeof payload?.detail === "string" ? payload.detail : "The request could not be completed.");
};
const option = (name, value) => {
  const item = text("option", name);
  item.value = value;
  return item;
};
const gameUrl = (key) => "/games/" + encodeURIComponent(key);
const gameApi = (key, action) => "/api/games/" + encodeURIComponent(key) + "/" + action;
const collectionApi = (collection, key) => "/api/" + collection + "/" + encodeURIComponent(key);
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

const verdictQueue = new Map();
let verdictFrame;
let verdictBatchActive = false;

async function flushTileVerdicts() {
  verdictFrame = undefined;
  if (verdictBatchActive || !verdictQueue.size) return;
  verdictBatchActive = true;
  const batch = new Map([...verdictQueue].slice(0, 20));
  for (const key of batch.keys()) verdictQueue.delete(key);
  let verdicts = new Map();
  try {
    const {results} = await call("/api/verdicts", {method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({...preferences, appIds: [...batch.keys()]})});
    verdicts = new Map(results.map((result) => [result.appId, result]));
  } catch { /* A verdict lookup does not prevent opening a game. */ }
  for (const [id, targets] of batch) {
    for (const {slot, index} of targets) {
      if (slot.isConnected) renderTileVerdict(slot, id, verdicts.get(id), index);
    }
  }
  verdictBatchActive = false;
  if (verdictQueue.size) flushTileVerdicts();
}

function renderTileVerdict(slot, id, result, index) {
  const states = {runs: ["RUNS", "pass"], playable: ["PLAYABLE", "pass"],
    space: ["NEEDS SPACE", "fail"], match: ["MATCH", "pass"], below: ["BELOW MIN", "fail"], unknown: ["NO DATA", "neutral"]};
  const [defaultLabel, tone] = states[result?.status] || states.unknown;
  const label = result?.status === "unknown" ? ({partial: "PARTIAL DATA", unresolved: "UNVERIFIED", unavailable: "UNAVAILABLE"}[result.unknownReason] || "UNAVAILABLE") : defaultLabel;
  const badge = text("span", label, "tile-verdict " + tone);
  const fps = result?.fps;
  const delay = Math.min(index, 6) * motionTime("stagger");
  const play = sessionOnce("tile-verdict:" + id);
  if (["runs", "playable"].includes(result?.status) && (Number.isFinite(fps) || Array.isArray(fps))) {
    const digits = text("span", formatFps(fps));
    badge.append(document.createTextNode(result.fpsSource === "estimated" ? " · ≈" : " · "), digits,
      document.createTextNode(" FPS"));
    if (play) animateNumber(digits, fps, {delay, format: formatFps});
  }
  slot.replaceChildren(badge);
  if (result && slot.closest("#library-games")) {
    slot.dispatchEvent(new CustomEvent("tile-verdict", {bubbles: true, detail: result}));
  }
  if (play) motion(badge, [{opacity: 0, transform: "scale(.9)"}, {opacity: 1, transform: "scale(1)"}],
    "dur-nav", {delay, easing: motionToken("ease-pop"), fill: "backwards"});
}

function renderGameCards(list, games, description, artwork, remove, knownVerdicts) {
  const existing = new Map([...list.children].map((item) => [item.dataset.gameId, item]));
  const desired = games.map((game, index) => {
    if (existing.has(game.id)) return existing.get(game.id);
    const item = text("li");
    item.dataset.gameId = game.id;
    const card = link("", gameUrl(game.id));
    card.className = "game-card panel" + (artwork ? " release-card tile-card" : "");
    card.dataset.gameId = game.id;
    const body = text("span", "", "game-card-body");
    const label = text("span");
    label.append(text("strong", game.name));
    const detail = description?.(game);
    if (detail) label.append(text("small", detail));
    body.append(label, icon("right"));
    const image = artwork && steamArtwork(game, artwork);
    if (artwork) {
      const poster = text("span", "", "tile-poster");
      if (image) poster.append(image);
      if (artwork === "library-art") {
        const fallback = text("span", "", "library-poster-fallback");
        fallback.append(icon("bookmark"));
        poster.append(fallback);
      }
      poster.append(text("span", "", "tile-glare"));
      const slot = text("span", "", "tile-verdict-slot");
      slot.append(skeleton("tile-verdict-placeholder"));
      poster.append(slot);
      card.append(poster);
      spotlight(card, true);
      if (list.id === "discover-games" || sessionOnce("tile-enter:" + game.id + ":" + artwork)) {
        revealOnScroll(item, index, artwork === "recent-art" ? "translateX(-8px)" : "translateY(12px)", "stagger-short");
      }
      if (knownVerdicts?.has(game.id)) renderTileVerdict(slot, game.id, knownVerdicts.get(game.id), index);
      else {
        const queueVerdict = () => {
          slot.firstElementChild?.classList.add("near-tile");
          if (!verdictQueue.has(game.id)) verdictQueue.set(game.id, []);
          verdictQueue.get(game.id).push({slot, index});
          if (verdictFrame === undefined) verdictFrame = requestAnimationFrame(flushTileVerdicts);
        };
        // One batch can supply all desktop filter counts for a small collection.
        if (artwork === "library-art" && games.length <= 20 && matchMedia("(min-width: 1024px)").matches) queueVerdict();
        else whenVisible(card, queueVerdict);
      }
    }
    card.append(body);
    item.append(card);
    if (remove) {
      const button = text("button", "×", remove.style);
      button.type = "button";
      button.setAttribute("aria-label", "Remove " + game.name + " from " + remove.collection);
      button.addEventListener("click", () => remove.run(game, item, button));
      item.append(button);
      if (remove.collection === "wishlist") {
        const move = text("button", "Move to library", "secondary move-game");
        move.type = "button";
        move.setAttribute("aria-label", "Move " + game.name + " to library");
        move.addEventListener("click", () => remove.run(game, item, move, true));
        item.append(move);
      }
    }
    return item;
  });
  for (const item of existing.values()) if (!desired.includes(item)) item.remove();
  desired.forEach((item, index) => {
    if (list.children[index] !== item) list.insertBefore(item, list.children[index] || null);
  });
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
  let games = recentGames();

  function persist() {
    try { localStorage.setItem(recentGamesKey, JSON.stringify(games)); } catch { /* Keep in-memory history usable. */ }
  }

  async function remove(game, item) {
    const originalIndex = games.findIndex(({id}) => id === game.id);
    if (originalIndex < 0) return;
    games = games.filter(({id}) => id !== game.id);
    persist();
    const focused = item.contains(document.activeElement);
    item.inert = true;
    const exit = motion(item, [{opacity: 1}, {opacity: 0, transform: "translateX(-8px)"}], "dur-state");
    if (exit) await exit.finished.catch(() => {});
    render();
    if (focused) (list.querySelector("a") || byId("game-search")).focus();
    toast("Removed", {action: "Undo", duration: "dur-undo", run: () => {
      if (!games.some(({id}) => id === game.id)) games.splice(originalIndex, 0, game);
      games = games.slice(0, recentGamesLimit);
      persist();
      render();
    }});
  }

  function updateVisibility() {
    const canExpand = moreList.childElementCount > 0;
    if (!canExpand) expanded = false;
    toggle.hidden = !canExpand;
    toggle.setAttribute("aria-expanded", String(expanded));
    caption.textContent = expanded ? "Show fewer" : "Show all " + (list.childElementCount + moreList.childElementCount);
    setExpanded(more, expanded);
  }

  function render() {
    const action = {run: remove, style: "remove-recent", collection: "recent searches"};
    renderGameCards(list, games.slice(0, recentGamesPreview), ({year}) => year, "recent-art", action);
    renderGameCards(moreList, games.slice(recentGamesPreview), ({year}) => year, "recent-art", action);
    section.hidden = games.length === 0;
    updateVisibility();
  }
  function refresh() {
    games = recentGames();
    render();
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

function libraryPage(collection) {
  for (const node of document.querySelectorAll("[data-resolution]")) node.textContent = preferences.resolution;
  byId("library-target").textContent = preferences.target;
  byId("library-sort").querySelector('[value="fps"]').textContent = "Highest " + preferences.resolution + " FPS";
  byId("comparison-resolution").value = preferences.resolution;
  const list = byId("library-games");
  const status = byId("library-status");
  const empty = byId("library-empty");
  const skeletonGrid = byId("library-skeleton");
  const retry = byId("library-retry");
  const removals = new Set();
  const filters = byId("library-filters");
  const compatibility = byId("library-compatibility");
  const space = byId("library-space");
  const fps = byId("library-fps");
  const sort = byId("library-sort");
  const filterStatus = byId("library-filter-status");
  const search = byId("library-search");
  const clear = byId("library-clear");
  const more = byId("more-filters");
  const extra = byId("extra-filters");
  const view = byId("list-view");
  const desktop = matchMedia("(min-width: 1024px)");
  const quick = byId("verdict-filters");
  const dashboard = byId("performance-dashboard");
  let band = "";
  function fpsBand(score) {
    if (score?.peakFps == null) return "missing";
    return score.peakFps >= preferences.target ? "hit" : "miss";
  }
  function updateDashboard() {
    if (!dashboard) return;
    dashboard.hidden = !games.length;
    byId("dashboard-results").hidden = !metrics;
    byId("dashboard-retry").hidden = true;
    if (!metrics || !games.length) return;
    const counts = {hit: 0, miss: 0, missing: 0, short: 0};
    let compatible = 0;
    for (const {id} of games) {
      const score = metrics.get(id);
      counts[fpsBand(score)]++;
      if (score?.space === "short") counts.short++;
      if (["runs", "playable"].includes(score?.status)) compatible++;
    }
    const known = counts.hit + counts.miss;
    const rate = known ? Math.round(100 * counts.hit / known) + "% reach target" : "No FPS estimates";
    const status = byId("dashboard-status");
    status.replaceChildren(text("strong", rate), text("span", known ? counts.hit + " of " + known + " with FPS data" : ""),
      text("span", compatible + " of " + games.length + " meet minimum requirements"));
    const segments = dashboard.querySelector(".dashboard-meter").children;
    [counts.hit, counts.miss, counts.missing].forEach((value, index) => {
      segments[index].style.flexGrow = value;
    });
    for (const button of dashboard.querySelectorAll("[data-band]")) {
      const key = button.dataset.band;
      button.firstElementChild.textContent = counts[key];
      button.disabled = !counts[key];
      button.setAttribute("aria-pressed", String(key === "short" ? space.value === "short" : band === key));
    }
  }
  if (dashboard) {
    byId("dashboard-goal").textContent = preferences.resolution + " / " + preferences.target + " FPS";
    dashboard.addEventListener("toggle", () => { if (dashboard.open && !metrics) filterGames(); });
    byId("dashboard-retry").addEventListener("click", filterGames);
    for (const button of dashboard.querySelectorAll("[data-band]")) {
      button.addEventListener("click", () => {
        const key = button.dataset.band;
        const active = button.getAttribute("aria-pressed") === "true";
        search.value = compatibility.value = space.value = fps.value = band = "";
        if (!active && key === "short") space.value = "short";
        else if (!active) band = key;
        draw();
      });
    }
    fps.addEventListener("input", () => { band = ""; });
  }
  const tileResults = new Map();
  for (const option of compatibility.options) {
    const button = text("button", option.value === "unknown" ? "Unverified" : option.value ? option.textContent : "All");
    button.type = "button";
    button.value = option.value;
    button.append(text("span"));
    button.addEventListener("click", () => {
      compatibility.value = option.value;
      filterGames();
    });
    quick.append(button);
  }
  function updateCounts() {
    if (!desktop.matches) return;
    const scores = metrics || tileResults;
    const counts = new Map();
    const complete = games.every(({id}) => scores.has(id));
    if (complete) {
      for (const {id} of games) {
        const status = scores.get(id).status;
        counts.set(status, (counts.get(status) || 0) + 1);
      }
    }
    for (const button of quick.children) {
      const count = button.value ? counts.get(button.value) || 0 : games.length;
      button.lastElementChild.textContent = !button.value || complete ? String(count) : "";
      button.setAttribute("aria-pressed", String(button.value === compatibility.value));
    }
  }
  list.addEventListener("tile-verdict", ({detail}) => {
    tileResults.set(detail.appId, detail);
    updateCounts();
  });
  desktop.addEventListener("change", updateCounts);
  more.addEventListener("click", () => {
    extra.hidden = !extra.hidden;
    more.setAttribute("aria-expanded", String(!extra.hidden));
  });
  view.addEventListener("click", () => {
    view.setAttribute("aria-pressed", String(list.classList.toggle("compact-list")));
  });
  search.addEventListener("input", filterGames);
  function updateControls() {
    updateCounts();
    updateDashboard();
    byId("collection-total").textContent = games.length + (games.length === 1 ? " game" : " games");
    const count = Number(Boolean(space.value)) + Number(Boolean(fps.value || !fps.validity.valid));
    more.textContent = count ? "More filters (" + count + ")" : "More filters";
    clear.hidden = !(band || search.value || compatibility.value || count || sort.value !== "recent");
  }
  let games = [];
  let metrics;
  let pending;
  let revision = 0;

  function draw() {
    const threshold = fps.validity.valid ? Number(fps.value) : 0;
    updateControls();
    const query = search.value.trim().toLowerCase();
    const matches = games.filter(({id, name}) => {
      if (!name.toLowerCase().includes(query)) return false;
      const score = metrics?.get(id);
      return (!band || fpsBand(score) === band) && (!compatibility.value || score?.status === compatibility.value) &&
        (!space.value || score?.space === space.value) &&
        (!threshold || (score?.peakFps ?? -1) >= threshold);
    });
    if (sort.value === "name") matches.sort((a, b) => a.name.localeCompare(b.name));
    if (sort.value === "fps") matches.sort((a, b) => (metrics?.get(b.id)?.peakFps ?? -1) - (metrics?.get(a.id)?.peakFps ?? -1));
    renderGameCards(list, matches, ({year}) => year, "library-art",
      {run: remove, style: "remove-library", collection}, metrics);
    empty.hidden = games.length > 0;
    filters.hidden = !games.length;
    report(filterStatus, !matches.length ? "No saved games match these filters." :
      `Showing ${matches.length} of ${games.length} saved ${games.length === 1 ? "game" : "games"}.`);
    if (band) {
      const label = {hit: "At least " + preferences.target + " FPS", miss: "Below " + preferences.target + " FPS", missing: "No FPS data"};
      filterStatus.append(" " + label[band] + ".");
    }
  }

  async function filterGames() {
    updateControls();
    if (!fps.validity.valid && !(dashboard?.open && !metrics)) {
      draw();
      report(filterStatus, "Enter a whole number from 1 to 500 FPS.", true);
      return;
    }
    if (dashboard?.open && !metrics && games.length) byId("dashboard-status").textContent = "Checking your library...";
    const needsMetrics = (dashboard?.open && games.length) || compatibility.value || space.value || fps.value || sort.value === "fps";
    if (!needsMetrics || metrics) { draw(); return; }
    const generation = revision;
    report(filterStatus, "Checking compatibility and " + preferences.resolution + " FPS…");
    try {
      pending ||= (async () => {
        const ids = games.map(({id}) => id);
        const results = new Map();
        for (let start = 0; start < ids.length; start += 20) {
          if (generation !== revision) break;
          const batch = await call("/api/library/metrics", jsonRequest("POST", {...preferences, appIds: ids.slice(start, start + 20)}));
          for (const result of batch.results) results.set(result.appId, result);
          if (dashboard && generation === revision) {
            byId("dashboard-status").textContent = "Checked " + results.size + " of " + ids.length + " games";
          }
        }
        return results;
      })();
      const results = await pending;
      if (generation === revision) {
        metrics = results;
        draw();
        if (!fps.validity.valid) report(filterStatus, "Enter a whole number from 1 to 500 FPS.", true);
      }
    } catch (error) {
      if (generation === revision) {
        report(filterStatus, error.message + " Change a filter to retry.", true);
        if (dashboard) {
          byId("dashboard-status").textContent = "Could not check the full library.";
          byId("dashboard-retry").hidden = false;
        }
      }
    } finally { if (generation === revision) pending = null; }
  }

  async function remove(game, item, button, move = false) {
    if (button.hasAttribute("aria-disabled")) return;
    const actions = item.querySelectorAll("button");
    for (const action of actions) action.setAttribute("aria-disabled", "true");
    report(status, "");
    let copied = false;
    const request = (async () => {
      if (move) {
        await call(collectionApi("library", game.id), {method: "PUT"});
        copied = true;
      }
      await call(collectionApi(collection, game.id), {method: "DELETE"});
    })();
    removals.add(request);
    try {
      await request;
      const focused = item.contains(document.activeElement);
      const neighbor = item.nextElementSibling || item.previousElementSibling;
      games = games.filter(({id}) => id !== game.id);
      if (pending) { revision++; pending = null; }
      await filterGames();
      if (focused) (neighbor?.isConnected ? neighbor.querySelector("a") : empty.hidden ? search : empty.querySelector("a")).focus();
      if (move) {
        toast(game.name + " moved to your library.");
        return;
      }
      toast(game.name + " removed from your " + collection + ".", {
        action: "Undo", duration: "dur-undo", run: async () => {
          try {
            await call(collectionApi(collection, game.id), {method: "PUT"});
            await load();
            (list.querySelector("a") || search).focus();
          } catch (error) {
            toast("Could not restore " + game.name + ". " + error.message, {error: true});
          }
        }
      });
    } catch (error) {
      const message = copied ? "Saved to library. Could not remove from wishlist. " :
        "Could not " + (move ? "move " : "remove ") + game.name + ". ";
      toast(message + error.message, {error: true});
    } finally {
      removals.delete(request);
      for (const action of actions) action.removeAttribute("aria-disabled");
    }
  }

  async function load() {
    const generation = ++revision;
    metrics = pending = null;
    band = "";
    if (dashboard) dashboard.hidden = true;
    const retryFocused = document.activeElement === retry;
    retry.hidden = true;
    list.hidden = true;
    list.inert = true;
    empty.hidden = true;
    skeletonGrid.hidden = false;
    status.classList.add("visually-hidden");
    report(status, `Loading your ${collection}…`);
    await Promise.allSettled(removals);
    try {
      const data = await call("/api/" + collection);
      if (generation !== revision) return;
      games = data.games;
      tileResults.clear();
      list.replaceChildren();
      draw();
      await filterGames();
      report(status, "");
    } catch (error) {
      if (generation !== revision) return;
      list.hidden = true;
      report(status, `Could not load your ${collection}. ` + error.message, true);
      status.classList.remove("visually-hidden");
      retry.hidden = false;
    } finally {
      if (generation === revision) {
        skeletonGrid.hidden = true;
        list.inert = false;
        if (retryFocused && document.activeElement === document.body) {
          (retry.hidden ? (list.querySelector("a") || empty.querySelector("a")) : retry).focus();
        }
      }
    }
  }

  retry.addEventListener("click", load);
  filters.addEventListener("change", filterGames);
  byId("library-clear").addEventListener("click", () => {
    search.value = compatibility.value = space.value = fps.value = "";
    band = "";
    search.focus();
    sort.value = "recent";
    draw();
  });
  if (collection === "library") steamImport(load);
  window.addEventListener("pageshow", ({persisted}) => { if (persisted) load(); });
  load();
}

function steamImport(refreshLibrary) {
  const scan = byId("steam-scan");
  const form = byId("steam-import-form");
  const status = byId("steam-import-status");
  const list = byId("steam-installed-list");
  const preview = byId("steam-scan-preview");
  const toggle = byId("steam-toggle");
  const submit = form.querySelector('[type="submit"]');
  const choices = () => [...list.querySelectorAll('input:not(:disabled)')];
  const savedTag = () => {
    const tag = text("small", "In library", "steam-saved");
    tag.prepend(icon("check"));
    return tag;
  };
  const sync = () => {
    const inputs = choices();
    const count = inputs.filter(({checked}) => checked).length;
    toggle.disabled = !inputs.length;
    toggle.textContent = count && count === inputs.length ? "Clear selection" : "Select all";
    submit.disabled = !count || count > 1000;
    submit.textContent = count ? `Add ${count} to library` : "Add selected to library";
    if (count > 1000) report(status, "Select up to 1,000 apps per import.", true);
  };
  function render(games) {
    list.replaceChildren();
    for (const game of games) {
      const item = text("li");
      const label = text("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = game.id;
      input.checked = input.disabled = game.saved;
      label.append(input, text("span", game.name, "steam-title"));
      if (game.saved) label.append(savedTag());
      item.append(label);
      list.append(item);
    }
    form.hidden = !games.length;
    sync();
    [...list.children].slice(0, 12).forEach((item, index) => {
      motion(item, [{opacity: 0, transform: "translateY(7px)"}, {opacity: 1, transform: "translateY(0)"}],
        "dur-nav", {delay: Math.min(index, 6) * motionTime("stagger-short"), fill: "backwards"});
    });
  }
  const requestScan = () => call("/api/steam-installed");
  scan.addEventListener("click", async () => {
    const restoreFocus = document.activeElement === scan;
    scan.disabled = true;
    busyButton(scan, "Scanning…");
    form.hidden = true;
    preview.hidden = false;
    status.classList.remove("is-success");
    report(status, "Scanning Steam libraries…");
    try {
      const [{games}] = await Promise.all([requestScan(), !reducedMotion.matches && after("dur-nav")]);
      preview.hidden = true;
      render(games);
      report(status, games.length ? `Found ${games.length} installed Steam ${games.length === 1 ? "app" : "apps"}.` : "No installed Steam apps found on this PC.");
    } catch (error) { report(status, error.message, true); }
    finally {
      preview.hidden = true;
      busyButton(scan);
      scan.disabled = false;
      if (restoreFocus && document.activeElement === document.body) scan.focus({preventScroll: true});
    }
  });
  form.addEventListener("change", sync);
  toggle.addEventListener("click", () => {
    const inputs = choices();
    const select = inputs.some(({checked}) => !checked);
    for (const input of inputs) input.checked = select;
    sync();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const inputs = choices();
    const appIds = inputs.filter(({checked}) => checked).map(({value}) => value);
    if (!appIds.length || appIds.length > 1000 || scan.disabled) return;
    const restoreFocus = form.contains(document.activeElement);
    scan.disabled = true;
    form.inert = true;
    busyButton(submit, "Importing…");
    status.classList.remove("is-success");
    report(status, "Adding selected apps…");
    let imported = false;
    try {
      const {added} = await call("/api/steam-installed/import", jsonRequest("POST", {appIds}));
      imported = true;
      for (const input of inputs.filter(({checked}) => checked)) {
        input.disabled = true;
        const row = input.parentElement;
        const tag = savedTag();
        row.append(tag);
        motion(tag, [{opacity: 0, transform: "scale(.9)"}, {opacity: 1, transform: "scale(1)"}], "dur-nav");
        motion(row, [{borderColor: "var(--accent)"}, {borderColor: "var(--border)"}], "dur-number");
      }
      report(status, `Added ${added} ${added === 1 ? "app" : "apps"} to your library.`);
      status.classList.add("is-success");
      revealUpdate(status);
      await refreshLibrary();
    } catch (error) { report(status, error.message, true); }
    finally {
      form.inert = false;
      busyButton(submit);
      scan.disabled = false;
      sync();
      if (restoreFocus && document.activeElement === document.body) {
        (imported ? choices()[0] || scan : submit).focus({preventScroll: true});
      }
    }
  });
}

function setupGameCollection(key, collection) {
  const button = byId(`game-${collection}-action`);
  const label = button.querySelector("span");
  let completionMotion;

  async function update(method) {
    if (button.hasAttribute("aria-disabled")) return;
    button.setAttribute("aria-disabled", "true");
    try {
      const {saved} = await call(collectionApi(collection, key), {method});
      button.dataset.saved = String(saved);
      label.textContent = saved ? `Remove from ${collection}` : `Add to ${collection}`;
      if (method !== "GET") {
        completionMotion?.cancel();
        completionMotion = motion(button, [{scale: ".97"}, {scale: "1.025", offset: .55}, {scale: "1"}], "dur-nav");
        toast(saved ? `Added to your ${collection}.` : `Removed from your ${collection}.`, {group: `${collection}-action`});
      }
    } catch (error) {
      const action = {GET: `check ${collection} status`, PUT: `add to your ${collection}`, DELETE: `remove from your ${collection}`}[method];
      toast("Could not " + action + ". " + error.message, {error: true});
    } finally {
      button.removeAttribute("aria-disabled");
    }
  }

  button.addEventListener("click", () => update(button.dataset.saved === "true" ? "DELETE" : "PUT"));
  button.disabled = false;
  window.addEventListener("pageshow", ({persisted}) => { if (persisted) update("GET"); });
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

function setupGameSearch() {
  const input = byId("game-search");
  const form = byId("search-form");
  const submit = form.querySelector("button");
  const field = input.closest(".search-field");
  const status = byId("search-status");
  const options = byId("search-options");
  const results = byId("search-results");
  const preview = byId("search-skeleton");
  const empty = byId("search-empty");
  const placeholder = byId("search-suggestion");
  const defaultSuggestion = input.placeholder;
  let pending;
  let typing;
  let request;
  let entries = [];
  let active = -1;
  let suggestionIndex = 0;
  let suggestion = "";
  let typed = 0;
  let erasing = false;
  const steamLink = () => {
    const match = input.value.trim().match(/^(?:https?:\/\/)?store\.steampowered\.com\/app\/([1-9][0-9]{0,9})(?:[/?#]|$)/i);
    return match && Number(match[1]) <= 2 ** 32 - 1 ? match[1] : null;
  };

  function setActive(index) {
    active = index;
    results.style.setProperty("--result-index", index);
    results.classList.toggle("has-active", index >= 0);
    entries.forEach((entry, position) => entry.setAttribute("aria-selected", String(position === index)));
    input.removeAttribute("aria-activedescendant");
    if (entries[index]) input.setAttribute("aria-activedescendant", entries[index].id);
  }

  function show(kind, message = "No match. Try the Steam link.") {
    results.hidden = kind !== "results";
    preview.hidden = kind !== "loading";
    empty.hidden = kind !== "empty";
    if (!empty.hidden) empty.textContent = message;
    options.hidden = !kind;
    input.setAttribute("aria-expanded", String(Boolean(kind)));
    if (kind !== "results") setActive(-1);
  }

  function navigate(id) {
    busyButton(submit, "Opening…");
    location.assign(gameUrl(id));
  }
  window.addEventListener("pageshow", () => busyButton(submit));

  async function lookup(openSingle = false) {
    const query = input.value.trim();
    if (!query) return;
    request?.abort();
    const current = request = new AbortController();
    const timer = setTimeout(() => show("loading"), motionTime("dur-hover"));
    try {
      const matches = (await call("/api/games?q=" + encodeURIComponent(query), {signal: current.signal})).slice(0, 6);
      if (current.signal.aborted || query !== input.value.trim()) return;
      if (openSingle && matches.length === 1) return navigate(matches[0].id);
      const highlight = text("li", "", "search-highlight");
      highlight.setAttribute("role", "presentation");
      highlight.setAttribute("aria-hidden", "true");
      results.replaceChildren(highlight);
      entries = matches.map((game, index) => {
        const row = text("li");
        row.setAttribute("role", "presentation");
        const entry = link("", gameUrl(game.id));
        entry.id = "search-match-" + index;
        entry.tabIndex = -1;
        entry.setAttribute("role", "option");
        entry.append(steamArtwork(game, "search-thumb") || text("span", "", "search-thumb"), text("strong", game.name));
        if (game.year) entry.append(text("span", game.year, "cell-note"));
        entry.addEventListener("pointerenter", () => setActive(index));
        entry.addEventListener("pointerdown", (event) => event.preventDefault());
        entry.addEventListener("click", (event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          navigate(game.id);
        });
        row.append(entry);
        results.append(row);
        motion(row, [{opacity: 0}, {opacity: 1}], "dur-enter", {delay: index * motionTime("stagger-search"), fill: "backwards"});
        return entry;
      });
      show(matches.length ? "results" : "empty");
      setActive(openSingle && matches.length ? 0 : -1);
      report(status, matches.length ? matches.length + (matches.length === 1 ? " result" : " results") : "No match. Try the Steam link.");
    } catch (error) {
      if (error.name !== "AbortError") {
        show("empty", error.message);
        report(status, error.message, true);
      }
    } finally {
      clearTimeout(timer);
      if (current === request) request = undefined;
    }
  }

  function resetLookup() {
    clearTimeout(pending);
    request?.abort();
    show(null);
  }

  function updateTyping(delay = "delay-typing") {
    clearTimeout(typing);
    const paused = document.hidden || reducedMotion.matches || input.value || document.activeElement === input;
    field.classList.toggle("suggesting", !reducedMotion.matches && !input.value);
    if (!paused) typing = setTimeout(type, motionTime(delay));
  }
  function type() {
    if (!suggestion) {
      const names = [...new Set([defaultSuggestion, ...recentGames().map(({name}) => name),
        ...[...document.querySelectorAll("#monthly-releases .game-card strong")].slice(0, 6).map((node) => node.textContent),
        "Paste a Steam link…"])];
      suggestion = names[suggestionIndex++ % names.length];
    }
    typed += erasing ? -1 : 1;
    placeholder.textContent = suggestion.slice(0, typed);
    if (!erasing && typed === suggestion.length) {
      erasing = true;
      updateTyping("hold-typing");
    } else if (erasing && !typed) {
      erasing = false;
      suggestion = "";
      updateTyping("delay-typing");
    } else updateTyping(erasing ? "step-erase" : "step-type");
  }

  input.addEventListener("input", () => {
    resetLookup();
    report(status, "");
    const steam = Boolean(steamLink());
    form.classList.toggle("steam-ready", steam);
    submit.setAttribute("aria-label", steam ? "Check this game" : "Search");
    updateTyping();
    if (!steam && input.value.trim()) pending = setTimeout(lookup, motionTime("dur-debounce"));
  });
  input.addEventListener("focus", () => {
    updateTyping();
    if (input.value.trim() && !steamLink()) pending = setTimeout(lookup, motionTime("dur-debounce"));
  });
  input.addEventListener("blur", () => {
    resetLookup();
    updateTyping();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    clearTimeout(pending);
    const steam = steamLink();
    if (steam) return navigate(steam);
    if (!results.hidden && active >= 0) return entries[active].click();
    lookup(true);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      resetLookup();
    } else if (["ArrowDown", "ArrowUp"].includes(event.key) && !results.hidden && entries.length) {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? active + 1 : active < 0 ? entries.length - 1 : active - 1;
      setActive((next + entries.length) % entries.length);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey &&
        !event.target.closest("input, textarea, select, [contenteditable]")) {
      event.preventDefault();
      input.focus();
    }
  });
  document.addEventListener("visibilitychange", () => updateTyping());
  reducedMotion.addEventListener("change", () => updateTyping());
  updateTyping();
}

async function home() {
  setupRecentGames();
  loadMonthlyReleases();
  loadPopularGames();
  setupGameSearch();
  const hero = document.querySelector(".hero");
  spotlight(hero);
  if (sessionOnce("home-hero")) hero.classList.add("hero-entrance");
  call("/api/settings").then(({sources}) => {
    const {data, updated} = sources.catalog;
    const date = updated && new Intl.DateTimeFormat(undefined, {dateStyle: "medium"}).format(updated * 1000);
    const count = data?.games && Number(data.games).toLocaleString() + " titles";
    const catalog = byId("catalog-summary");
    catalog.lastElementChild.textContent = ["Catalog · PCGameBenchmarks", count, date ? "Updated " + date : "Update date unavailable"].filter(Boolean).join(" · ");
    catalog.classList.toggle("fresh", isFresh(updated));
    motion(catalog.firstElementChild, [{transform: "scale(.85)"}, {transform: "scale(1.35)"}, {transform: "scale(1)"}], "dur-tick");
  }).catch(() => {});
  const scanning = sessionOnce("home-hardware");
  if (!scanning) byId("summary").classList.add("static-scan");
  try {
    const {profile, scannedAt, active_laptop} = await call("/api/pc");
    if (active_laptop) byId("hardware-heading").textContent = active_laptop.name;
    const values = {GPU: profile.gpu?.name, CPU: profile.cpu?.trim().replace(/\s+\d+[- ]Core Processor$/i, ""), RAM: gib(profile.ram)};
    byId("summary").replaceChildren(...Object.entries(values).map(([label, value]) => {
      const chip = text("span", "", "chip");
      chip.append(text("small", label), text("strong", value || "Unavailable"));
      return chip;
    }));
    if (scanning) [...byId("summary").children].forEach((chip, index) => motion(chip, [{opacity: .4}, {opacity: 1}],
      "dur-state", {delay: index * motionTime("stagger"), fill: "backwards"}));
    const freshness = byId("hardware-freshness");
    if (active_laptop) {
      freshness.lastElementChild.textContent = "Saved laptop profile · Change in My PC";
    } else if (scannedAt) {
      const updateTime = () => {
        const seconds = Math.max(0, Math.floor(Date.now() / 1000 - scannedAt));
        freshness.classList.toggle("recent-scan", seconds < 300);
        freshness.lastElementChild.textContent = seconds < 60 ? "Detected just now" :
          seconds < 3600 ? "Detected " + Math.floor(seconds / 60) + " min ago" :
            "Detected " + new Intl.RelativeTimeFormat().format(-Math.floor(seconds / 3600), "hour");
      };
      updateTime();
      setInterval(() => { if (!document.hidden) updateTime(); }, 30000);
      document.addEventListener("visibilitychange", updateTime);
    }
  } catch (error) {
    report(byId("summary"), error.message, true);
  }
}

const isFresh = (updated) => Boolean(updated && Date.now() / 1000 - updated < 30 * 86400);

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
  const scanState = byId("scan-state");
  const setScanState = (state, value) => {
    scanState.className = "badge " + state;
    scanState.textContent = value;
    if (state === "pass") scanState.prepend(icon("check"));
  };
  const gpu = byId("gpu-select");
  const drives = byId("drive-options");
  const cpuOverride = byId("cpu-override");
  const ramOverride = byId("ram-override");
  const gpuOverride = byId("gpu-override");
  const gpuVram = byId("gpu-vram");
  const gpuDirectx = byId("gpu-directx");
  const rescan = byId("rescan");
  const form = byId("hardware-form");
  const activeProfile = byId("active-profile");
  const profileSkeleton = byId("profile-skeleton");
  const inventoryList = byId("inventory");
  const inventorySkeleton = byId("inventory-skeleton");
  const formSkeleton = byId("hardware-form-skeleton");
  const submit = form.querySelector('[type="submit"]');
  const saveLabel = submit.textContent.trim();
  let saveTimer;
  let previousScan = new Map();
  let currentInventory;
  let currentLaptop = false;
  let lastFree;
  let initialInventory = true;
  function setHardwareLoading(loading) {
    profileSkeleton.hidden = !loading || !activeProfile.hidden;
    inventorySkeleton.hidden = !loading || !inventoryList.hidden;
    formSkeleton.hidden = !loading || !form.hidden;
    inventoryList.setAttribute("aria-busy", String(loading));
    rescan.disabled = loading;
    for (const control of form.querySelectorAll("button, input, select")) control.disabled = loading || currentLaptop;
    if (!loading && !currentLaptop) simulationState();
  }
  function spec(label, iconName, value, note, merged, selected = false, key = iconName) {
    const card = text("div", "", "panel spec-card");
    const pictogram = text("span", "", "hardware-icon");
    pictogram.append(icon(iconName));
    const description = text("dd");
    description.append(text("strong", value || "Unavailable"));
    if (note) description.append(text("span", note, "cell-note"));
    if (merged > 1) {
      const diagnostics = details(merged + " identical entries merged", "Windows reported this adapter more than once. The scan combined the identical entries into one adapter.");
      diagnostics.className = "hardware-details";
      description.append(diagnostics);
    }
    const term = text("dt", label);
    term.prepend(pictogram);
    if (selected) term.append(badge("neutral", "In use", false));
    card.classList.toggle("secondary-spec", ["cpu", "gpu"].includes(iconName));
    card.dataset.component = key;
    card.dataset.value = JSON.stringify([value, note, merged]);
    spotlight(card);
    card.append(term, description);
    return card;
  }
  function profileValue(value, marker) {
    const content = text("span", "", "profile-value");
    content.append(text("strong", value || "Unavailable"));
    if (marker) content.append(badge("neutral", marker, false));
    return content;
  }
  function profileItem(label, iconName, value) {
    const item = definition(activeProfile, label, value);
    const pictogram = text("span", "", "hardware-icon");
    pictogram.append(icon(iconName));
    item.firstElementChild.prepend(pictogram);
    return item;
  }
  const preview = byId("upgrade-preview");
  let savedSetup;
  function proposedSetup() {
    const adapters = currentInventory.gpus;
    const selected = gpu.value ? adapters.find(({id}) => id === gpu.value) :
      adapters.reduce((best, item) => (item.vram ?? 0) > (best.vram ?? 0) ? item : best, adapters[0]);
    const simulated = gpuOverride.value.trim();
    return {
      CPU: cpuOverride.value.trim() || currentInventory.cpu || "Unknown",
      GPU: simulated || selected?.name || "Unknown",
      RAM: ramOverride.value ? Number(ramOverride.value) + " GB" : gib(currentInventory.ram),
      VRAM: simulated ? (gpuVram.value ? Number(gpuVram.value) + " GB" : "Unknown") : gib(selected?.vram),
      DirectX: simulated && gpuDirectx.value !== "unknown" ? gpuDirectx.value : "Unknown / detected"
    };
  }
  function showChanges() {
    if (!savedSetup || currentLaptop) { preview.hidden = true; return; }
    const body = preview.querySelector("tbody");
    body.replaceChildren();
    for (const [component, value] of Object.entries(proposedSetup())) {
      if (savedSetup[component] === value) continue;
      const row = body.insertRow();
      const label = text("th", component);
      label.scope = "row";
      row.append(label, text("td", savedSetup[component]), text("td", value));
    }
    preview.hidden = !body.rows.length;
  }
  function simulationState() {
    gpuVram.disabled = gpuDirectx.disabled = currentLaptop || !gpuOverride.value.trim();
  }
  function overrideState() {
    simulationState();
    if (!currentInventory) return;
    showChanges();
    const adapters = currentInventory.gpus;
    const adapter = gpu.value ? adapters.find(({id}) => id === gpu.value) : adapters.reduce(
      (best, candidate) => (candidate.vram ?? 0) > (best.vram ?? 0) ? candidate : best, adapters[0]);
    for (const [input, detected] of [[cpuOverride, currentInventory.cpu], [gpuOverride, adapter?.name]]) {
      const label = input.parentElement.firstElementChild;
      const differs = input.value.trim() && input.value.trim().toLowerCase() !== detected?.trim().toLowerCase();
      const present = label.querySelector(".override-chip");
      if (differs && !present) {
        const chip = text("span", "Override active", "badge neutral override-chip");
        label.append(chip);
        motion(chip, [{opacity: 0, transform: "scale(.9)"}, {opacity: 1, transform: "scale(1)"}],
          "dur-nav", {easing: motionToken("ease-pop")});
      } else if (!differs && present && !present.dataset.exiting) {
        const exit = motion(present, [{opacity: 1}, {opacity: 0}], "dur-state");
        if (exit) {
          present.dataset.exiting = "";
          exit.finished.then(() => { present.remove(); overrideState(); }, () => {});
        } else present.remove();
      }
    }
  }

  function driveSummary(drive, animate = false) {
    const entry = byId("active-drive-summary");
    const value = profileValue(drive?.id, drive?.media || (drive ? "Type unknown" : ""));
    const freeValue = text("small", drive?.free == null ? "Free space unavailable" : gib(drive.free) + " free");
    if (drive) value.append(freeValue);
    if (entry) entry.lastElementChild.replaceChildren(value);
    else profileItem("Install drive", "drive", value).id = "active-drive-summary";
    if (animate && drive?.free != null) {
      animateNumber(freeValue, Math.round(drive.free / 1024 ** 3 * 10), {
        previous: lastFree, duration: "dur-number-update",
        format: (tenths) => (tenths / 10).toLocaleString() + " GB free",
      });
    }
    lastFree = drive?.free == null ? undefined : Math.round(drive.free / 1024 ** 3 * 10);
  }

  function render(data, rescanned = false) {
    const {inventory, settings, profile} = data;
    const laptop = data.active_laptop;
    currentLaptop = Boolean(laptop);
    byId("laptop-active").hidden = !laptop;
    byId("laptop-active-label").textContent = laptop ? `${laptop.name} · ${gib(profile.ram)} RAM · ${profile.os || "Windows unknown"}. Game checks use this saved laptop.` : "";
    currentInventory = inventory;
    const hadProfile = !activeProfile.hidden;
    const duplicates = new Map();
    const adapters = inventory.gpus.map((adapter) => {
      const sameName = inventory.gpus.filter((gpu) => gpu.name === adapter.name).length;
      const index = (duplicates.get(adapter.name) || 0) + 1;
      duplicates.set(adapter.name, index);
      return {...adapter, label: sameName > 1 ? adapter.name + " · Adapter " + index : adapter.name};
    });
    const adapter = adapters.find(({id}) => id === profile.gpu?.id);
    const gpuName = laptop || settings.gpu_override ? profile.gpu?.name : adapter?.label ?? profile.gpu?.name;
    const gpuMarker = laptop ? "Laptop profile" : settings.gpu_override ? "Override" : {automatic: "Automatic", manual: "Manual"}[profile.gpu_selection];
    activeProfile.replaceChildren();
    profileItem("Graphics", "gpu", profileValue(gpuName, gpuMarker));
    const processorValue = profileValue(profile.cpu, laptop ? "Laptop profile" : settings.cpu_override ? "Override" : "");
    processorValue.append(text("small", `${gib(profile.ram)} RAM${!laptop && settings.ram_override_gb != null ? " · Override" : ""}`));
    profileItem("Processor & memory", "cpu", processorValue);
    driveSummary(profile.drive);
    activeProfile.hidden = false;
    if (hadProfile) revealUpdate(activeProfile);
    byId("profile-unavailable").hidden = true;
    byId("edit-hardware").hidden = Boolean(laptop);
    byId("simulate-upgrade").hidden = Boolean(laptop);
    inventoryList.replaceChildren(
      spec("Processor", "cpu", inventory.cpu?.trim(), null, null, Boolean(!laptop && inventory.cpu && !settings.cpu_override)),
      adapters.length ? spec("Graphics adapter", "gpu", adapters[0].label, "Dedicated VRAM · " + gib(adapters[0].vram), adapters[0].merged_count, !laptop && !settings.gpu_override && adapters[0].id === adapter?.id, adapters[0].id) : spec("Graphics adapter", "gpu"),
      spec("Installed RAM", "ram", gib(inventory.ram)),
      spec("Operating system", "os", inventory.os, [inventory.arch, inventory.build && "Build " + inventory.build].filter(Boolean).join(" · ")),
      ...adapters.slice(1).map((adapter) => spec("Graphics adapter", "gpu", adapter.label, "Dedicated VRAM · " + gib(adapter.vram), adapter.merged_count, !laptop && !settings.gpu_override && adapter.id === profile.gpu?.id, adapter.id)),
    );
    inventoryList.hidden = false;
    const nextScan = new Map();
    [...inventoryList.children].forEach((card, index) => {
      const {component, value} = card.dataset;
      nextScan.set(component, value);
      if (initialInventory) revealOnScroll(card, index);
      if (!rescanned) return;
      card.style.setProperty("--i", Math.min(index, 5));
      card.classList.add("scan-sweep");
      if (previousScan.get(component) !== value) {
        card.classList.add("scan-changed");
        const changed = text("span", "Changed", "badge neutral");
        card.querySelector("dt").append(changed);
        setTimeout(() => changed.remove(), motionTime("dur-changed"));
      }
    });
    previousScan = nextScan;
    drives.replaceChildren(...inventory.drives.map((item) => {
      const free = profile.drive?.id === item.id ? profile.drive.free : item.free;
      const label = text("label", "", "drive-option");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = "install-drive";
      input.value = item.id;
      input.checked = profile.drive?.id === item.id;
      const heading = text("span", "", "drive-card-heading");
      const pictogram = text("span", "", "drive-icon");
      pictogram.append(icon("drive"));
      heading.append(pictogram, text("strong", item.id), badge("neutral", item.media || "Type unknown", false),
        text("span", "", "drive-radio"));
      const capacity = text("span", "", "drive-capacity");
      const freeLabel = text("span", free == null ? "Free space unavailable" : gib(free) + " free");
      capacity.append(freeLabel);
      if (item.total > 0) capacity.append(text("span", gib(item.total) + " total"));
      label.append(input, heading);
      if (item.total > 0 && free != null) {
        const meter = text("span", "", "storage-meter neutral");
        const fill = text("span");
        fill.style.transform = "scaleX(" + Math.max(0, Math.min(1, (item.total - free) / item.total)) + ")";
        meter.setAttribute("aria-hidden", "true");
        meter.append(fill);
        label.append(meter);
        if (initialInventory) whenVisible(label, () => motion(fill, [{transform: "scaleX(0)"}, {transform: fill.style.transform}], "dur-number-update"));
      }
      label.append(capacity);
      return label;
    }));
    if (!inventory.drives.length) drives.append(text("p", "No install drives detected.", "status-message"));
    gpu.replaceChildren(option("Automatic", ""), ...adapters.map((item) => option(item.label, item.id)));
    gpu.value = profile.gpu_selection === "manual" ? profile.gpu.id : "";
    cpuOverride.value = settings.cpu_override || "";
    ramOverride.value = settings.ram_override_gb ?? "";
    gpuOverride.value = settings.gpu_override || "";
    gpuVram.value = settings.gpu_vram_gb ?? "";
    gpuDirectx.value = settings.gpu_directx || "unknown";
    savedSetup = proposedSetup();
    overrideState();
    form.querySelectorAll("input, select, button").forEach((control) => { control.disabled = Boolean(laptop); });
    simulationState();
    initialInventory = false;
    form.hidden = false;
    const incomplete = !inventory.cpu || !inventory.ram || !inventory.os || !adapters.length || !inventory.drives.length;
    setScanState(incomplete ? "unknown" : "pass", incomplete ? "Partial scan" : "Scan complete");
    if (rescanned) scanState.classList.add("scan-finished");
    return incomplete && inventory.errors.length ? "Some scan details were unavailable." : "";
  }
  async function save(reset = false) {
    const focused = document.activeElement;
    setHardwareLoading(true);
    clearTimeout(saveTimer);
    delete submit.dataset.saved;
    busyButton(submit, "Saving…");
    try {
      const data = await call("/api/pc", {method: "PUT", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({gpu_id: gpu.value || null, drive_id: drives.querySelector(":checked")?.value || null,
          cpu_override: reset ? "" : cpuOverride.value, gpu_override: reset ? "" : gpuOverride.value,
          ram_override_gb: reset || ramOverride.value === "" ? null : Number(ramOverride.value),
          gpu_vram_gb: reset || !gpuOverride.value.trim() || gpuVram.value === "" ? null : Number(gpuVram.value),
          gpu_directx: reset || !gpuOverride.value.trim() ? "unknown" : gpuDirectx.value})});
      notifyDataChange();
      report(status, render(data));
      toast(reset ? "Overrides reset" : "Hardware settings saved");
      if (!reset) {
        submit.dataset.saved = "";
        saveTimer = setTimeout(() => delete submit.dataset.saved, motionTime("dur-saved"));
      }
    } catch (error) {
      toast(error.message, {error: true});
    } finally {
      busyButton(submit);
      setHardwareLoading(false);
      if (form.contains(focused) && document.activeElement === document.body) focused.focus();
    }
  }
  submit.replaceChildren(text("span", saveLabel), text("span", "✓ Saved", "save-done"));
  submit.lastElementChild.setAttribute("aria-hidden", "true");
  form.addEventListener("submit", (event) => { event.preventDefault(); save(); });
  byId("reset").addEventListener("click", () => save(true));
  form.addEventListener("input", overrideState);
  drives.addEventListener("change", (event) => {
    const selected = currentInventory?.drives.find(({id}) => id === event.target.value);
    if (selected) driveSummary(selected, true);
  });
  async function scan(force) {
    const focused = document.activeElement;
    busyButton(rescan, force ? "Scanning…" : null);
    setScanState("neutral", "Scanning…");
    report(status, "");
    setHardwareLoading(true);
    try {
      const [result] = await Promise.allSettled([
        call(force ? "/api/pc/rescan" : "/api/pc", {method: force ? "POST" : "GET"}),
        force && !reducedMotion.matches ? after("dur-scan-min") : undefined,
      ]);
      if (result.status === "rejected") throw result.reason;
      if (force) notifyDataChange();
      const notice = render(result.value, force);
      report(status, [force ? "Hardware scan updated." : "", notice].filter(Boolean).join(" "));
    } catch (error) {
      setScanState("fail", "Scan failed");
      byId("profile-unavailable").hidden = !activeProfile.hidden;
      report(status, error.message, true);
      if (force) toast(error.message, {error: true, action: "Retry", run: () => scan(true)});
    } finally {
      busyButton(rescan);
      setHardwareLoading(false);
      if (focused === rescan && document.activeElement === document.body) rescan.focus();
    }
  }
  rescan.addEventListener("click", () => scan(true));
  byId("use-detected-pc").addEventListener("click", async () => {
    const button = byId("use-detected-pc");
    button.disabled = true;
    try {
      render(await call("/api/pc/laptop", {method: "DELETE"}));
      notifyDataChange();
      report(status, "Game checks now use this PC and its saved hardware settings.");
      byId("profile-heading").setAttribute("tabindex", "-1");
      byId("profile-heading").focus();
    } catch (error) { toast(error.message, {error: true}); }
    finally { button.disabled = false; }
  });
  await scan(false);
  savedProfiles((data) => {
    render(data);
    notifyDataChange();
  });
}

const jsonRequest = (method, body) => ({method, headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
const profileApi = (id) => "/api/profiles/" + encodeURIComponent(id);
function profileDescription(snapshot) {
  const pc = snapshot.profile;
  return [pc.cpu || "CPU unknown", pc.gpu?.name || "GPU unknown", gib(pc.ram) + " RAM",
    pc.os || "Windows unknown", pc.drive ? `${pc.drive.id} ${gib(pc.drive.free)} free (${pc.drive.media || "type unknown"})` : "Drive unknown",
    "Saved " + stamp(snapshot.saved_at)].join(" · ");
}

async function savedProfiles(onRestore) {
  const form = byId("profile-save-form");
  const status = byId("profiles-status");
  const list = byId("saved-profiles");
  async function load() {
    const {profiles} = await call("/api/profiles");
    list.replaceChildren();
    if (!profiles.length) list.append(text("p", "No saved profiles yet. Save your current setup before trying an upgrade."));
    for (const snapshot of profiles) {
      const card = text("article", "", "saved-profile");
      card.append(text("h3", snapshot.name), text("p", profileDescription(snapshot)));
      if (snapshot.laptop) {
        const source = text("p", `${snapshot.laptop.sku} · ${snapshot.laptop.region} · `);
        source.append(link(snapshot.laptop.source_name ? snapshot.laptop.source_name + " specifications" : "Manufacturer specifications", snapshot.laptop.source_url));
        card.append(source);
      }
      const rename = text("form", "", "form-grid profile-editor profile-rename");
      const label = text("label");
      const name = document.createElement("input");
      name.value = snapshot.name;
      name.required = true;
      name.maxLength = 80;
      label.append(text("span", "Profile name"), name);
      const actions = text("div", "", "profile-actions");
      const save = text("button", "Rename", "secondary");
      save.type = "submit";
      const restore = text("button", snapshot.kind === "laptop" ? "Use for game checks" : "Load overrides", "secondary");
      restore.type = "button";
      const remove = text("button", "Delete profile", "secondary profile-delete");
      remove.type = "button";
      actions.append(save, restore, remove);
      rename.append(label, actions);
      card.append(rename);
      list.append(card);
      rename.addEventListener("submit", (event) => {
        event.preventDefault();
        action(save, async () => {
          await call(profileApi(snapshot.id), jsonRequest("PATCH", {name: name.value}));
          await load();
          if (snapshot.kind === "laptop") onRestore(await call("/api/pc"));
        }, "Profile renamed.");
      });
      restore.addEventListener("click", () => action(restore, async () => {
        const data = await call(profileApi(snapshot.id) + "/restore", {method: "POST"});
        onRestore(data);
      }, snapshot.kind === "laptop" ? "Laptop profile selected for game checks." : "CPU, GPU and RAM settings loaded. Windows details still use this PC."));
      remove.addEventListener("click", () => action(remove, async () => {
        await call(profileApi(snapshot.id), {method: "DELETE"});
        await load();
        onRestore(await call("/api/pc"));
        byId("profile-name").focus();
      }, "Profile deleted."));
    }
  }
  async function action(button, run, message) {
    button.disabled = true;
    try { await run(); report(status, message); }
    catch (error) { report(status, error.message, true); }
    finally { button.disabled = false; }
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    action(form.querySelector("button"), async () => {
      await call("/api/profiles", jsonRequest("POST", {name: byId("profile-name").value}));
      form.reset();
      await load();
    }, "Profile saved. Compare it in My Library.");
  });
  laptopPicker(load);
  try { await load(); }
  catch (error) { report(status, error.message + " Reload the page to retry.", true); }
}

function laptopPicker(onCreated) {
  const picker = byId("laptop-picker");
  const searchForm = byId("laptop-search-form");
  const searchSource = byId("laptop-search-source");
  const searchButton = searchForm.querySelector('[type="submit"]');
  const query = byId("laptop-query");
  const results = byId("laptop-results");
  const status = byId("laptop-search-status");
  const editor = byId("laptop-create-form");
  const createStatus = byId("laptop-create-status");
  let selected = null;
  let loaded = false;
  let request = 0;
  let controller;
  let timer;
  let selectionButton;
  let loadingTimer;
  const enter = (node) => {
    node.getAnimations().forEach((animation) => animation.cancel());
    motion(node, [{opacity: 0, transform: "translateY(6px)"}, {opacity: 1, transform: "translateY(0)"}], "dur-enter");
  };
  function searchBusy(working) {
    clearTimeout(loadingTimer);
    busyButton(searchButton, working ? "Searching…" : null);
    searchButton.disabled = working;
    results.setAttribute("aria-busy", String(working));
    if (working) loadingTimer = setTimeout(() => {
      for (let index = 0; index < 2; index++) {
        const card = text("div", "", "laptop-result laptop-result-skeleton");
        card.setAttribute("aria-hidden", "true");
        card.append(skeleton(), skeleton(), skeleton());
        results.append(card);
      }
    }, 150);
  }
  const specs = (item) => `${item.cpu} · ${item.gpu} · ${item.vram_gb == null ? "VRAM unspecified" : item.vram_gb + " GB VRAM"} · ${item.tgp_w ? "Up to " + item.tgp_w + " W GPU power" : "GPU power unspecified"}`;
  const title = (item) => item.name || `${item.brand} ${item.model}`;

  async function choose(candidate, button, verifiedOn) {
    let item = candidate;
    let note = "";
    if (candidate.needs_details) {
      const sequence = ++request;
      controller?.abort();
      controller = new AbortController();
      button.disabled = true;
      busyButton(button, "Loading specs…");
      report(status, `Loading specs for ${title(candidate)}…`);
      try {
        const detail = await call("/api/laptops/" + encodeURIComponent(candidate.id), {signal: controller.signal});
        if (sequence !== request) return;
        item = detail.configuration;
        note = detail.stale ? "Using previously retrieved specifications because the online source is unavailable or offline. " : "";
      } catch (error) {
        if (sequence === request && error.name !== "AbortError") report(status, error.message, true);
        return;
      } finally { button.disabled = false; busyButton(button); }
    }
    selected = item;
    selectionButton = button;
    byId("laptop-selected-name").textContent = title(item);
    byId("laptop-selected-specs").textContent = specs(item);
    const sourceLabel = item.source_name ? item.source_name + " specifications" : "Manufacturer specifications";
    const dateLabel = item.retrieved_at ? "Retrieved " + stamp(item.retrieved_at) : "Verified " + verifiedOn;
    byId("laptop-source").replaceChildren(text("span", `${item.sku} · ${item.region} · ${dateLabel} · `), link(sourceLabel, item.source_url));
    byId("laptop-configuration-note").textContent = note + (item.configuration_note || "Match the product code, CPU and GPU to your laptop before saving.");
    byId("laptop-name").value = (item.source_name ? title(item) : `${title(item)} (${item.sku})`).slice(0, 80);
    byId("laptop-ram").value = item.ram_gb ?? "";
    byId("laptop-os").value = item.os;
    byId("laptop-space").value = "";
    report(createStatus, "");
    report(status, "");
    results.hidden = true;
    searchForm.hidden = true;
    status.hidden = true;
    editor.hidden = false;
    byId("laptop-coverage").hidden = true;
    enter(editor);
    byId("laptop-name").focus({preventScroll: true});
  }

  async function search() {
    clearTimeout(timer);
    if (searchSource.value === "online" && query.value.trim().length < 3) {
      report(status, "Enter at least 3 characters to search.");
      query.focus();
      return;
    }
    const sequence = ++request;
    controller?.abort();
    controller = new AbortController();
    results.replaceChildren();
    searchBusy(true);
    report(status, searchSource.value === "online" ? "Searching Notebookcheck…" : "Searching offline catalog…");
    try {
      const data = await call("/api/laptops?q=" + encodeURIComponent(query.value) + "&source=" + searchSource.value, {signal: controller.signal});
      if (sequence !== request) return;
      clearTimeout(loadingTimer);
      results.replaceChildren();
      loaded = true;
      if (data.source === "online") {
        const count = data.limited ? "Showing 20 laptops. Refine your search for a closer match." : `${data.total} laptop${data.total === 1 ? "" : "s"} found.`;
        report(status, [data.total ? count : "No matching laptops. Try a shorter model name.",
          data.stale ? "Showing saved results; the online catalog is unavailable." : data.cached ? "Using saved results." : ""].filter(Boolean).join(" "));
      } else {
        report(status, data.total ? `${data.total} matching configuration${data.total === 1 ? "" : "s"} · ${data.catalog_total} in the starter catalog` : "No matching configuration in this starter catalog. Try the online catalog or a shorter model name.");
      }
      for (const item of data.configurations) {
        const card = text("article", "", "laptop-result");
        const button = text("button", "Select configuration", "secondary");
        button.type = "button";
        button.setAttribute("aria-label", `Select ${title(item)}${item.needs_details ? "" : " " + item.sku}`);
        card.append(text("h3", title(item)));
        if (item.needs_details) card.append(text("p", "View specs and check that this configuration matches your laptop."));
        else card.append(text("p", `${item.sku} · ${item.region}`, "laptop-sku"), text("p", specs(item)), text("p", `${item.ram_gb} GB RAM · ${item.os}`));
        card.append(button);
        button.addEventListener("click", () => choose(item, button, data.verified_on));
        results.append(card);
      }
      enter(results);
    } catch (error) {
      if (sequence === request && error.name !== "AbortError") {
        results.replaceChildren();
        report(status, error.message + " Select Search laptops to retry.", true);
      }
    } finally { if (sequence === request) searchBusy(false); }
  }
  picker.addEventListener("toggle", () => { if (picker.open && !loaded && searchSource.value === "bundled") search(); });
  searchForm.addEventListener("submit", (event) => { event.preventDefault(); search(); });
  query.addEventListener("input", () => {
    ++request;
    controller?.abort();
    results.replaceChildren();
    clearTimeout(timer);
    searchBusy(false);
    if (searchSource.value === "bundled") timer = setTimeout(search, 200);
    else report(status, "");
  });
  searchSource.addEventListener("change", () => {
    ++request;
    controller?.abort();
    clearTimeout(timer);
    results.replaceChildren();
    searchBusy(false);
    byId("laptop-coverage").textContent = searchSource.value === "online"
      ? "No account needed. Previously loaded specs are available offline."
      : "A small offline catalog. Match the product code to your laptop.";
    if (searchSource.value === "bundled") search();
    else report(status, "");
  });
  byId("laptop-cancel").addEventListener("click", () => {
    editor.hidden = true;
    searchForm.hidden = results.hidden = status.hidden = false;
    byId("laptop-coverage").hidden = false;
    report(status, results.children.length ? "Choose a configuration to review." : "");
    enter(results);
    selected = null;
    (selectionButton?.isConnected ? selectionButton : query).focus();
  });
  editor.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!selected) return;
    const button = editor.querySelector('[type="submit"]');
    if (button.disabled) return;
    const body = {configuration_id: selected.id, name: byId("laptop-name").value,
      ram_gb: Number(byId("laptop-ram").value), os: byId("laptop-os").value,
      free_space_gb: byId("laptop-space").value === "" ? null : Number(byId("laptop-space").value)};
    button.disabled = true;
    busyButton(button, "Creating profile…");
    byId("laptop-cancel").disabled = true;
    report(createStatus, "Creating laptop profile…");
    try {
      await call("/api/profiles/laptop", jsonRequest("POST", body));
      // Creation is complete even if refreshing the list fails; never invite a duplicate retry.
      selected = null;
      editor.hidden = true;
      searchForm.hidden = results.hidden = status.hidden = false;
      byId("laptop-coverage").hidden = false;
      picker.open = false;
      report(byId("profiles-status"), "Laptop profile created. Select Use for game checks below, or compare it in My Library.");
      try { await onCreated(); }
      catch (error) { report(byId("profiles-status"), "Profile created. Reload the page to display it.", true); }
      byId("saved-profiles-heading").setAttribute("tabindex", "-1");
      byId("saved-profiles-heading").focus();
    } catch (error) { report(createStatus, error.message, true); }
    finally { button.disabled = false; busyButton(button); byId("laptop-cancel").disabled = false; }
  });
}

function comparisonFps(container, result) {
  if (!result || !["estimated", "measured"].includes(result.status)) {
    container.append(text("span", "Unavailable"));
    return;
  }
  container.append(text("strong", fpsLabel(result) + " FPS"), badge(result.status));
  if (fpsValue(result) >= preferences.target) container.append(text("span", "Meets " + preferences.target + " FPS target", "cell-note"));
  if (result.status === "measured") container.append(text("span", result.cpu_match === true ? "Matching CPU" : result.cpu_match === false ? "Different CPU" : "CPU match unknown", "cell-note"));
  if (result.cap) container.append(text("span", "Model cap", "cell-note"));
  container.append(details(result.source || "Source details", result.details || "", result.url));
}

function comparisonSkeleton() {
  const preview = text("div", "", "comparison-skeleton");
  preview.setAttribute("aria-hidden", "true");
  const builds = text("div", "", "comparison-builds");
  for (let index = 0; index < 2; index++) {
    const card = text("div", "", "saved-profile skeleton-stack");
    card.append(skeleton("short"), skeleton("heading medium"), skeleton("long"), skeleton("wide"));
    builds.append(card);
  }
  const tabs = text("div", "", "skeleton-chips");
  tabs.append(skeleton("label"), skeleton("label"), skeleton("label"));
  const rows = text("div", "", "comparison-skeleton-rows");
  for (let index = 0; index < 6; index++) {
    const row = text("div");
    row.append(skeleton("medium"), skeleton("wide"), skeleton("wide"));
    rows.append(row);
  }
  preview.append(builds, tabs, rows);
  return preview;
}

async function comparisonPage(collection) {
  const form = byId("comparison-form");
  const baseline = byId("comparison-baseline");
  const candidate = byId("comparison-candidate");
  const button = form.querySelector("button");
  const status = byId("comparison-status");
  const output = byId("comparison-results");
  output.append(comparisonSkeleton());
  try {
    const {profiles} = await call("/api/profiles");
    for (const item of profiles) {
      baseline.append(option(item.name, item.id));
      candidate.append(option(item.name, item.id));
    }
    if (profiles.length < 2) { report(status, "Save at least two PC profiles to compare builds."); return; }
    candidate.selectedIndex = 1;
    button.disabled = false;
    form.hidden = false;
    report(status, "Choose two profiles to compare your saved games.");
  } catch (error) { report(status, error.message + " Reload the page to retry.", true); return; }
  finally { output.replaceChildren(); }
  form.addEventListener("change", () => {
    output.replaceChildren();
    report(status, `Select Compare ${collection} to update the results.`);
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (baseline.value === candidate.value) { report(status, "Choose two different profiles.", true); return; }
    const controls = [...form.querySelectorAll("button, select")];
    controls.forEach((control) => { control.disabled = true; });
    output.replaceChildren();
    output.setAttribute("aria-busy", "true");
    busyButton(button, "Comparing");
    const preview = comparisonSkeleton();
    output.append(preview);
    report(status, `Comparing ${collection}…`);
    try {
      const {games} = await call("/api/" + collection);
      if (!games.length) { report(status, `Add games to your ${collection} to compare them.`); return; }
      const navigation = text("div", "", "comparison-navigation");
      const previous = text("button", "\u2190", "secondary");
      previous.type = "button";
      previous.setAttribute("aria-label", "Previous game");
      const next = text("button", "\u2192", "secondary");
      next.type = "button";
      next.setAttribute("aria-label", "Next game");
      const tabs = text("div", "", "comparison-tabs");
      tabs.setAttribute("role", "tablist");
      tabs.setAttribute("aria-label", "Game comparisons");
      const panels = text("div");
      const entries = [];
      let selected = 0;
      function selectGame(index, focus = false) {
        const changed = selected !== index;
        selected = index;
        entries.forEach(({tab, panel}, position) => {
          const active = position === index;
          tab.setAttribute("aria-selected", String(active));
          tab.tabIndex = active ? 0 : -1;
          panel.hidden = !active;
        });
        if (changed) motion(entries[index].panel,
          [{opacity: 0, transform: "translateY(8px)"}, {opacity: 1, transform: "translateY(0)"}], "dur-enter");
        previous.disabled = index === 0;
        next.disabled = index === entries.length - 1;
        if (focus) entries[index].tab.focus({preventScroll: true});
        const tab = entries[index].tab;
        tabs.scrollTo({left: tab.offsetLeft - tabs.offsetLeft - (tabs.clientWidth - tab.offsetWidth) / 2, behavior: reducedMotion.matches ? "instant" : "smooth"});
      }
      previous.addEventListener("click", () => selectGame(selected - 1));
      next.addEventListener("click", () => selectGame(selected + 1));
      tabs.addEventListener("keydown", (event) => {
        let index = selected;
        if (event.key === "ArrowRight") index = (selected + 1) % entries.length;
        else if (event.key === "ArrowLeft") index = (selected - 1 + entries.length) % entries.length;
        else if (event.key === "Home") index = 0;
        else if (event.key === "End") index = entries.length - 1;
        else return;
        event.preventDefault();
        selectGame(index, true);
      });
      navigation.append(previous, tabs, next);
      for (let start = 0; start < games.length; start += 20) {
        const result = await call("/api/comparison", jsonRequest("POST", {
          baseline: baseline.value, candidate: candidate.value,
          resolution: byId("comparison-resolution").value, appIds: games.slice(start, start + 20).map((game) => game.id),
        }));
        if (start === 0) {
          preview.remove();
          const builds = text("div", "", "comparison-builds");
          for (const [label, snapshot] of [["Baseline", result.baseline], ["Candidate", result.candidate]]) {
            const build = text("article", "", "saved-profile");
            build.append(text("p", label, "comparison-role"), text("h3", snapshot.name));
            const specs = text("div", "", "comparison-specs");
            specs.append(text("span", snapshot.profile.cpu || "CPU unknown"),
              text("span", snapshot.profile.gpu?.name || "GPU unknown"),
              text("span", gib(snapshot.profile.ram) + " RAM"));
            build.append(specs, details("Snapshot details", profileDescription(snapshot)));

            builds.append(build);
          }
          output.append(builds, text("p", "Differences can reflect benchmark CPUs or data sources. Disk space comes from each saved snapshot.", "comparison-note"), navigation, panels);
        }
        for (const game of result.games) {
          const section = text("section", "", "comparison-game");
          const name = game.name || games.find((item) => item.id === game.id)?.name || game.id;
          const index = entries.length;
          const tab = text("button", name, "comparison-tab");
          tab.title = name;
          tab.type = "button";
          tab.id = "comparison-tab-" + index;
          tab.setAttribute("role", "tab");
          tab.setAttribute("aria-controls", "comparison-panel-" + index);
          section.id = "comparison-panel-" + index;
          section.setAttribute("role", "tabpanel");
          section.setAttribute("aria-labelledby", tab.id);
          section.tabIndex = 0;
          tab.addEventListener("click", () => selectGame(index));
          entries.push({tab, panel: section});
          tabs.append(tab);
          panels.append(section);
          selectGame(selected);
          const heading = text("h3");
          heading.append(link(name, gameUrl(game.id)));
          section.append(heading);
          if (game.error) { section.append(text("p", game.error)); continue; }
          if (game.partial) section.append(text("p", "Partial requirements: verdicts cover available requirements only."));
          const [grid, body] = table([result.resolution, result.baseline.name, result.candidate.name], "comparison-table");
          grid.createCaption().textContent = "Compatibility and average FPS by preset";
          for (const tier of ["minimum", "recommended"]) {
            const row = body.insertRow();
            column(row, TIERS[tier]);
            for (const side of ["baseline", "candidate"]) {
              const entry = game[side].tiers[tier];
              row.insertCell().append(badge(entry.status, tierLabel(entry)));
            }
          }
          for (const preset of PERFORMANCE_PRESETS) {
            const row = body.insertRow();
            column(row, preset);
            for (const side of ["baseline", "candidate"]) comparisonFps(row.insertCell(), game[side].fpsRows.find((entry) => entry.preset === preset));
          }
          const scroll = text("div", "", "comparison-scroll");
          scroll.tabIndex = 0;
          scroll.setAttribute("role", "region");
          scroll.setAttribute("aria-label", game.name + " comparison");
          scroll.append(grid);
          section.append(text("p", "Scroll sideways to see both profiles.", "comparison-scroll-hint"));
          section.append(scroll);

        }
        report(status, `Compared ${Math.min(start + 20, games.length)} of ${games.length} saved games.`);
      }
    } catch (error) { report(status, error.message + ` Select Compare ${collection} to retry.`, true); }
    finally {
      preview.remove();
      busyButton(button);
      controls.forEach((control) => { control.disabled = false; });
      output.setAttribute("aria-busy", "false");
    }
  });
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

function requiredSpace(bytes) {
  return gib(Math.ceil(bytes * 10 / 1024 ** 3) * 1024 ** 3 / 10);
}

function failureLabel(row, tier) {
  if (row.key === "storage" && row.space) return "Free up " + requiredSpace(row.space.needed - row.space.free);
  if (row.key === "ram" && row.shortfall) return "Requires " + requiredSpace(row.shortfall) + " more RAM";
  if (row.key === "os") return "Operating system incompatible";
  return row.label + " below " + tier;
}

function tierLabel(tier) {
  const failures = tier.rows.filter((row) => row.status === "fail");
  return failures.length === 1 && failures[0].key === "storage" ? "Needs space" : VERDICTS[tier.status];
}

function renderCompatibility(data, tiers, status, entrance = false) {
  const {minimum, recommended} = tiers;
  let headline = "Compatibility is unverified";
  let description = "Review the individual checks and source details below.";
  let shortfallTier;
  let tone = "unknown";
  let marker = "?";
  const matchesAvailable = (tier) => data.game.partial && tier.status === "unknown" &&
    tier.rows.length > 0 && tier.rows.every((row) => row.status === "pass");
  if (status === "runs") {
    headline = "Meets recommended requirements";
    description = "All minimum and recommended checks pass.";
    tone = "pass";
    marker = icon("check");
  } else if (status === "playable") {
    const passingTier = minimum.status === "pass" ? "minimum" : "recommended";
    const otherTier = passingTier === "minimum" ? "recommended" : "minimum";
    const otherStatus = tiers[otherTier].status;
    const otherMessage = {
      fail: "Below " + otherTier + " requirements.",
      unknown: "Unable to verify " + otherTier + " requirements.",
      missing: "No " + otherTier + " requirements available.",
    }[otherStatus];
    headline = "Playable";
    description = "1 of 2 requirement tiers passed. Meets " + passingTier + " requirements. " + otherMessage;
    tone = "pass";
    marker = icon("check");
    if (otherStatus === "fail") shortfallTier = otherTier;
  } else if (status === "space") {
    const {needed, free} = minimum.rows.find((row) => row.key === "storage" && row.status === "fail").space;
    headline = "Free up " + requiredSpace(needed - free);
    const hardware = minimum.rows.filter((row) => row.key !== "storage");
    description = "Choose another install drive in My PC or clear space on this drive. " +
      (hardware.length && !data.game.partial && hardware.every((row) => row.status === "pass")
        ? "All other minimum checks pass." : "Some hardware requirements remain unverified.");
    shortfallTier = "minimum";
    tone = "fail";
    marker = "!";
  } else if (status === "below") {
    const failures = minimum.rows.filter((row) => row.status === "fail" && row.key !== "storage");
    const issue = failures[0];
    headline = failures.length === 1 ? failureLabel(issue, "minimum") : "Below minimum requirements";
    description = "Estimated FPS assumes the game starts. Hardware below the minimum can cause crashes or prevent launch.";
    shortfallTier = "minimum";
    tone = "fail";
    marker = "×";
  } else {
    const availableTiers = Object.keys(TIERS).filter((tier) => matchesAvailable(tiers[tier]));
    if (availableTiers.length) {
      description = "All listed " + availableTiers.join(" and ") + " checks pass. The catalog has partial requirements.";
      tone = "pass";
    }
  }
  const resultPanel = byId("game-summary");
  resultPanel.className = "panel result-summary " + tone;
  byId("result-title").textContent = headline;
  byId("result-icon").replaceChildren(marker);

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
      const jump = link(failureLabel(row, shortfallTier), "#" + requirementRowId(key));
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
    const state = tier.status === "missing" && key === "recommended" ? "No recommended requirements available" :
      (matchesAvailable(tier) ? "Matches available requirements" : tierLabel(tier));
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
    if (tier.target) {
      const notes = text("details");
      notes.append(text("summary", "Performance notes"), text("p", tier.target));
      card.append(notes);
    }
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
  const target = byId("requirements");
  target.replaceChildren(keys.size ? comparison : text("p", "Requirements are unavailable.", "empty-row"));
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
function pickPreset(rows, target = 60) {
  const available = rows.filter((row) => ["measured", "estimated"].includes(row.status) && Number.isFinite(fpsValue(row)));
  available.sort((a, b) => PERFORMANCE_PRESETS.indexOf(b.preset) - PERFORMANCE_PRESETS.indexOf(a.preset));
  return available.find((row) => fpsValue(row) >= target) ||
    available.reduce((best, row) => !best || fpsValue(row) > fpsValue(best) ? row : best, null);
}

function renderFps(rows, resolution, {initial = false, fullReveal = false, target = 60, headline = pickPreset(rows, target)} = {}) {
  const panel = byId("fps-results");
  let table = panel.querySelector("table");
  if (!table) {
    table = text("table", "", "fps-table");
    table.setAttribute("aria-label", "Average FPS by preset");
    table.createTBody();
    panel.replaceChildren(table);
    panel.classList.remove("error");
  }
  const body = table.tBodies[0];
  const ceiling = Math.max(120, target, ...rows.map((row) => row.range?.[1] ?? row.fps ?? 0));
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
    const previousGrowth = fill.growth;
    const previousTone = track.hidden ? null : track.classList[1];
    const previousScale = previousGrowth?.playState === "running"
      ? new DOMMatrixReadOnly(getComputedStyle(fill).transform).a : fill.dataset.scale || 0;
    previousGrowth?.cancel();
    const fraction = valid ? Math.max(0, fps / scale) : 0;
    number.fps = valid ? result.range || fps : undefined;
    number.textContent = valid ? fpsLabel(result) : "No data";
    if (result.cap) number.append(text("small", "Model cap"));
    track.hidden = !valid;
    track.className = "fps-track " + (fps >= 60 ? "pass" : fps >= 30 ? "unknown" : "fail");
    const nextTone = track.classList[1];
    fill.style.transform = "scaleX(" + fraction + ")";
    fill.dataset.scale = fraction;
    tick.style.left = (target / scale) * 100 + "%";
    tick.classList.toggle("at-start", target / scale < .15);
    tick.classList.toggle("at-end", target / scale > .85);
    tick.replaceChildren();
    if (valid && !tickLabeled) {
      tick.append(text("span", target + " FPS", "fps-tick-label"));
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
      const growth = fill.growth = motion(fill, [{transform: "scaleX(" + previousScale + ")"}, {transform: fill.style.transform}],
        duration, {delay, fill: "backwards"});
      if (previousTone && nextTone !== previousTone && !initial && !reducedMotion.matches) {
        const previousFill = text("span", "", "fps-fill-previous " + previousTone);
        fill.replaceChildren(previousFill);
        const fade = motion(previousFill, [{opacity: 1}, {opacity: 0}], "dur-state");
        if (fade) fade.finished.then(() => previousFill.remove(), () => previousFill.remove());
        else previousFill.remove();
      }
      if (fps >= target) growth?.finished.then(() => {
        motion(tick, [{opacity: 0}, {opacity: 1}, {opacity: 0}], "dur-tick");
      }, () => {});
    });
    else if (!initial && previous !== undefined) motion(number, [{opacity: .35}, {opacity: 1}], "dur-state");
    source.replaceChildren(badge(result.status));
    if (result.status === "measured") source.append(text("span", result.cpu_match === true ? "Matching CPU" : result.cpu_match === false ? "Different CPU" : "CPU match unknown", "cell-note"));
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
  const targetResult = byId("fps-target-result");
  if (!headline) {
    report(targetResult, "No FPS data for " + resolution + ".");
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
  if (headline.status === "measured" && headline.cpu_match !== true) metadata.push(headline.cpu_match === false ? "Different CPU" : "CPU match unknown");
  highlight.replaceChildren(value, text("p", metadata.join(" · "), fullReveal ? "preset-note preset-entrance" : "preset-note"));
  if (initial && !fullReveal) digits.textContent = formatFps(next);
  else animateNumber(digits, next, {previous, format: formatFps, duration: initial ? "dur-number" : "dur-number-update",
    delay: fullReveal ? motionTime("delay-fps") : 0});
  const meetsTarget = fpsValue(headline) >= target;
  const message = meetsTarget ? `Best preset for ${target} FPS` :
    rows.some((row) => row.range?.[1] >= target) ? `Lower estimates are below ${target} FPS` : `No preset reaches ${target} FPS`;
  highlight.append(text("p", message, "preset-context"));
  report(targetResult, meetsTarget ? `${headline.preset} reaches ${target} FPS at ${resolution}.` : `${message} at ${resolution}.`);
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
  setupGameCollection(key, "library");
  setupGameCollection(key, "wishlist");
  const source = byId("game-source");
  let sequence = 0;
  let fpsRequest;
  let displayedResolution;
  let displayedRows;
  let rowResolution;
  let baseResult;
  const resolution = byId("resolution");
  const fpsResults = byId("fps-results");
  const fpsStatus = byId("fps-status");
  const targetInput = byId("fps-target");
  let target = DEFAULT_FPS;
  const initialResolution = preferences.resolution;
  resolution.querySelector('[value="' + initialResolution + '"]').checked = true;
  targetInput.value = target;
  const shortcuts = byId("target-shortcuts");
  function markTarget() {
    for (const button of shortcuts.children) {
      button.setAttribute("aria-pressed", String(Number(button.value) === target));
    }
  }
  for (const option of targetInput.list.options) {
    const button = text("button", option.value);
    button.type = "button";
    button.value = option.value;
    button.setAttribute("aria-label", option.value + " FPS");
    button.addEventListener("click", () => {
      targetInput.value = option.value;
      targetInput.dispatchEvent(new Event("change"));
    });
    shortcuts.append(button);
  }
  markTarget();
  targetInput.addEventListener("keydown", (event) => { if (event.key === "Enter") targetInput.blur(); });
  targetInput.addEventListener("change", () => {
    if (!targetInput.validity.valid || !targetInput.value) {
      targetInput.value = target;
      report(byId("fps-target-help"), "Enter a whole number from 1 to 500 FPS.", true);
      return;
    }
    target = Number(targetInput.value);
    markTarget();
    report(byId("fps-target-help"), "Choose a target to highlight the highest preset that reaches it.");
    if (displayedRows) renderFps(displayedRows, rowResolution, {target});
  });
  setupExplanationHelp();

  byId("fps-retry").addEventListener("click", () => reloadFps(true));
  async function reloadFps(force = false) {
    fpsRequest?.abort();
    fpsRequest = new AbortController();
    const captured = ++sequence;
    const selected = resolution.querySelector(":checked").value;
    byId("fps-retry").hidden = true;
    fpsResults.setAttribute("aria-busy", "true");
    report(fpsStatus, "Loading " + selected + "…" + (displayedResolution ? " Showing " + displayedResolution + "." : ""));
    try {
      const original = force !== true && selected === initialResolution && baseResult;
      const rows = original ? original.fpsRows : await call(gameApi(key, "fps") + "?resolution=" +
        encodeURIComponent(selected), {signal: fpsRequest.signal});
      if (captured === sequence) {
        byId("fps-retry").hidden = hasFps(rows);
        displayedRows = rows;
        rowResolution = selected;
        renderFps(rows, selected, {target});
        displayedResolution = hasFps(rows) ? selected : null;
        report(fpsStatus, selected + " · By graphics preset");
      }
    } catch (error) {
      if (captured === sequence && error.name !== "AbortError") {
        byId("fps-retry").hidden = false;
        report(fpsStatus, "Could not load " + selected + "." + (displayedResolution ? " Showing " + displayedResolution + "." : ""));
        if (!displayedResolution) {
          byId("best-preset").replaceChildren(text("p", "Could not load FPS · " + selected, "preset-note"));
          report(fpsResults, error.message, true);
        }
      }
    } finally {
      if (captured === sequence) {
        fpsResults.setAttribute("aria-busy", "false");
      }
    }
  }
  try {
    const query = initialResolution === "1080p" ? "" : "?" + new URLSearchParams({resolution: initialResolution, target});
    const data = await call(gameApi(key, "result") + query);
    baseResult = data;
    rememberGame(data.game);
    byId("game-title").textContent = data.game.name;
    const artwork = steamArtwork(data.game, "game-heading-art");
    if (artwork) {
      const backdrop = byId("game-backdrop");
      const clearPreview = () => {
        if (!backdrop.style.viewTransitionName) backdrop.querySelector(".transition-art")?.remove();
      };
      artwork.addEventListener("load", clearPreview);
      backdrop.append(artwork);
    }
    document.title = data.game.name + " · Can I Run It?";
    const publisher = link(data.game.source, data.game.url);
    publisher.className = "source-link";
    publisher.append(icon("external"));
    source.replaceChildren(publisher, text("span",
      [data.profile.gpu?.name ? "Evaluated on " + data.profile.gpu.name : "No evaluation GPU detected",
        data.game.partial && "Partial data", data.game.stale && "Cached " + stamp(data.game.updated)].filter(Boolean).join(" · ")));
    const fullReveal = sessionOnce("verdict:" + data.game.id);
    byId("main").classList.add(fullReveal ? "verdict-entrance" : "verdict-return");
    renderCompatibility(data, data.tiers, data.status, true);
    byId("game-content").hidden = false;
    displayedRows = data.fpsRows;
    rowResolution = initialResolution;
    renderFps(displayedRows, rowResolution, {initial: true, target, fullReveal});
    byId("fps-retry").hidden = hasFps(displayedRows);
    const matchBackdrop = () => {
      const main = byId("main");
      const height = byId("game-summary").getBoundingClientRect().bottom - main.getBoundingClientRect().top;
      main.style.setProperty("--backdrop-height", Math.max(0, height) + "px");
    };
    matchBackdrop();
    if ("ResizeObserver" in window) new ResizeObserver(matchBackdrop).observe(byId("main"));
    displayedResolution = hasFps(data.fpsRows) ? initialResolution : null;
    report(fpsStatus, initialResolution + " · By graphics preset");
    resolution.addEventListener("change", (event) => {
      if (!savePreferences(event.target.value, preferences.target)) toast("Preferences apply to this page only.");
      reloadFps();
    });
    const explain = byId("explain");
    explain?.addEventListener("click", async () => {
      const output = byId("explanation");
      const status = byId("explanation-status");
      const preview = byId("explanation-skeleton");
      const focused = document.activeElement === explain;
      explain.disabled = true;
      busyButton(explain, "Explaining…");
      preview.hidden = !output.hidden;
      status.classList.add("visually-hidden");
      report(status, "Estimating performance…");
      try {
        const result = await call(gameApi(key, "explain"), {method: "POST"});
        renderExplanation(output, result);
        revealUpdate(output);
        status.classList.add("visually-hidden");
        report(status, "AI performance estimates ready.");
        if (result.tiers) renderCompatibility(data, result.tiers, result.verdictStatus);
      } catch (error) {
        status.classList.remove("visually-hidden");
        report(status, error.message, true);
      } finally {
        preview.hidden = true;
        busyButton(explain);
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

async function discoverPage() {
  const form = byId("discover-form");
  const list = byId("discover-games");
  const more = byId("discover-more");
  const any = byId("discover-any");
  const status = byId("discover-status");
  form.elements.resolution.value = preferences.resolution;
  form.elements.target.value = preferences.target;
  const modes = document.querySelectorAll(".discover-modes button");
  const preview = byId("discover-preview");
  const criteria = byId("discover-criteria");
  const toggle = byId("discover-toggle");
  const performanceFields = byId("discover-performance");
  const submit = form.querySelector(".primary");
  function expandFilters(open) {
    toggle.setAttribute("aria-expanded", String(open));
    setExpanded(performanceFields, open);
    toggle.firstChild.textContent = open ? "Fewer filters " : "More filters ";
  }
  toggle.addEventListener("click", () => expandFilters(performanceFields.hidden));
  form.elements.target.addEventListener("invalid", () => expandFilters(true));
  byId("discover-reset").addEventListener("click", () => {
    form.elements.q.value = genre.value = "";
    form.elements.tier.value = "minimum";
    form.elements.resolution.value = preferences.resolution;
    form.elements.preset.value = "High";
    form.elements.target.value = preferences.target;
    form.requestSubmit();
  });
  revealOnScroll(form, 0, "translateY(8px)");
  const picker = byId("similar-picker");
  const seed = byId("discover-seed");
  const query = byId("seed-query");
  const genre = byId("discover-genre");
  const restore = byId("discover-restore");
  const context = byId("discover-context");
  const saved = new Map();
  let mode, dismissed = false, lookup, lookupTimer, total = 0;
  let request, filters, offset, games;

  function showSources(sources) {
    seed.replaceChildren(...sources.map(({name, id}) => option(name, id)));
    if (!sources.length) seed.append(option("Choose a game", ""));
  }

  function personalContext() {
    const count = saved.size === total ? total : saved.size + " of " + total;
    return `Based on ${count} saved ${total === 1 ? "game" : "games"} in My Library and Wishlist. Adjust the FPS limit under More filters.`;
  }

  function switchMode(next, source) {
    mode = next;
    for (const button of modes) button.setAttribute("aria-pressed", String(button.value === mode));
    setExpanded(picker, mode === "similar");
    byId("genre-field").hidden = mode === "browse";
    restore.hidden = !dismissed || mode === "browse";
    form.elements.q.value = "";
    form.elements.target.value = preferences.target;
    if (source) {
      query.value = "";
      clearTimeout(lookupTimer);
      lookup?.abort();
      showSources([source, ...[...saved.values()].filter(item => item.id !== source.id)]);
      seed.value = source.id;
      report(byId("seed-status"), "");
      genre.value = "";
    }
    context.textContent = mode === "browse" ? "Browse the full catalog, including your saved games." :
      mode === "similar" ? "Pick a saved game or search for a title. Results exclude your library and wishlist." :
      saved.size ? personalContext() :
      total ? "Your saved titles have no matching data yet. Try Similar Games or Browse All." :
      "Save games to My Library or Wishlist to personalize this page.";
    revealUpdate(context);
    search(true);
  }

  query.addEventListener("input", () => {
    clearTimeout(lookupTimer);
    lookup?.abort();
    const q = query.value.trim();
    const hint = byId("seed-status");
    showSources(q ? [] : [...saved.values()]);
    report(hint, q ? "Searching..." : "");
    if (!q) return;
    lookup = new AbortController();
    const {signal} = lookup;
    lookupTimer = setTimeout(async () => {
      try {
        const choices = await call("/api/recommendations/sources?q=" + encodeURIComponent(q), {signal});
        if (signal.aborted) return;
        showSources(choices);
        report(hint, choices.length ? "Select a title and choose Find games." : "No matching titles with similarity data.");
      } catch (error) {
        if (!signal.aborted) report(hint, error.message, true);
      }
    }, 250);
  });
  seed.addEventListener("change", () => form.requestSubmit());

  function decorate(game, item) {
    if (!game.reason || item.classList.contains("suggestion")) return;
    item.classList.add("suggestion", "panel");
    const reason = text("p", "Like ");
    reason.append(text("strong", game.reason.source), " for " + game.reason.shared.join(", ") + ".");
    const actions = text("div", "", "suggestion-actions");
    function action(label, run) {
      const button = text("button", label, "secondary");
      button.type = "button";
      button.addEventListener("click", async () => {
        button.disabled = true;
        try { await run(); }
        catch (error) { toast(error.message, {error: true}); }
        finally { button.disabled = false; }
      });
      button.setAttribute("aria-label", label + " - " + game.name);
      actions.append(button);
    }
    async function leaveCard() {
      const exit = motion(item, [{opacity: 1, scale: 1}, {opacity: 0, scale: .96}], "dur-state");
      if (exit) await exit.finished.catch(() => {});
      if (!item.isConnected) return;
      const next = item.nextElementSibling || item.previousElementSibling;
      const positions = new Map();
      if (!reducedMotion.matches) {
        for (const node of list.children) positions.set(node, node.getBoundingClientRect());
      }
      item.remove();
      games = games.filter(entry => entry.id !== game.id);
      if (offset !== null) offset = Math.max(0, offset - 1);
      if (!games.length) {
        search(true);
        submit.focus({preventScroll: true});
        return;
      }
      report(status, matchCount());
      for (const [node, before] of positions) {
        if (node === item) continue;
        const after = node.getBoundingClientRect();
        const dx = before.left - after.left;
        const dy = before.top - after.top;
        if (dx || dy) motion(node, [{translate: dx + "px " + dy + "px"}, {translate: "0 0"}], "dur-nav");
      }
      next?.querySelector("a")?.focus({preventScroll: true});
    }
    action("Add to wishlist", async () => {
      await call(collectionApi("wishlist", game.id), {method: "PUT"});
      saved.set(game.id, game);
      total++;
      if (!query.value) seed.append(option(game.name, game.id));
      if (mode === "personal") context.textContent = personalContext();
      await leaveCard();
      toast("Added " + game.name + " to your wishlist.");
    });
    action("More like this", () => {
      switchMode("similar", game);
      seed.focus({preventScroll: true});
      form.scrollIntoView({block: "center", behavior: reducedMotion.matches ? "instant" : "smooth"});
    });
    action("Not interested", async () => {
      await call("/api/recommendations/dismissed/" + encodeURIComponent(game.id), {method: "PUT"});
      dismissed = true;
      await leaveCard();
      restore.hidden = mode === "browse";
    });
    item.append(reason, actions);
  }

  restore.addEventListener("click", async () => {
    try {
      await call("/api/recommendations/dismissed", {method: "DELETE"});
      dismissed = false;
      restore.hidden = true;
      search(true);
    } catch (error) { toast(error.message, {error: true}); }
  });

  function matchCount() {
    return games.length + (games.length === 1 ? " match" : " matches");
  }

  async function search(reset) {
    request?.abort();
    request = new AbortController();
    const {signal} = request;
    if (reset) {
      filters = new URLSearchParams(new FormData(form));
      filters.set("mode", mode);
      if (mode !== "browse") {
        filters.set("genre", genre.value);
        filters.set("goal", preferences.target);
      }
      if (mode === "similar") filters.set("seed", seed.value);
      if (!filters.get("target")) filters.delete("target");
      offset = 0;
      games = [];
      list.replaceChildren();
      list.hidden = true;
      more.hidden = any.hidden = true;
      criteria.textContent = "";
      preview.hidden = true;
      list.removeAttribute("aria-busy");
      submit.removeAttribute("aria-busy");
      if ((mode === "personal" && !saved.size) || (mode === "similar" && !seed.value)) {
        report(status, mode === "personal" ? "" : "Choose a game to see similar titles.");
        return;
      }
    }
    more.disabled = true;
    any.hidden = true;
    preview.hidden = !reset;
    list.setAttribute("aria-busy", "true");
    submit.setAttribute("aria-busy", "true");
    report(status, reset ? "Checking games for your PC..." : "Finding more games...");
    try {
      const result = await call("/api/discover?" + filters + "&offset=" + offset, {signal});
      if (signal.aborted) return;
      const shown = new Set(games.map(game => game.id));
      games.push(...result.games.filter(game => !shown.has(game.id)));
      offset = result.next;
      const verdicts = new Map(games.map((game) => [game.id, game.partial ?
        {status: "unknown", unknownReason: "partial"} : {status: "match"}]));
      renderGameCards(list, games, ({year, fps}) => [year, fps ?
        "Est. " + formatFps(fps.range || fps.fps) + " FPS" + (fps.cap ? " (capped)" : "") :
        "No FPS estimate"].filter(Boolean).join(" / "), "library-art", null, verdicts);
      if (mode !== "browse") games.forEach((game, i) => decorate(game, list.children[i]));
      criteria.textContent = [filters.get("genre"), filters.get("tier") === "minimum" ? "Minimum" : "Recommended",
        filters.get("resolution"), filters.get("preset"), filters.has("target") ? filters.get("target") + "+ FPS" : "Any FPS"]
        .filter(Boolean).join(" \u00b7 ");
      report(status, games.length ? matchCount() :
        offset === null ? "No matches. Try changing your filters." : "No matches yet. Check more games below.");
      revealUpdate(status);
      any.hidden = games.length > 0 || !filters.has("target");
      more.hidden = offset === null;
      more.textContent = games.length ? "Find more games" : "Check more games";
    } catch (error) {
      if (signal.aborted) return;
      report(status, error.message, true);
      more.textContent = "Try again";
      more.hidden = false;
    } finally {
      if (!signal.aborted) {
        preview.hidden = true;
        list.removeAttribute("aria-busy");
        submit.removeAttribute("aria-busy");
        more.disabled = false;
      }
    }
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    search(true);
  });
  any.addEventListener("click", () => {
    form.elements.target.value = "";
    form.requestSubmit();
  });
  more.addEventListener("click", () => search(false));
  for (const button of modes) button.addEventListener("click", () => switchMode(button.value));
  try {
    const options = await call("/api/recommendations");
    for (const game of options.seeds) saved.set(game.id, game);
    for (const value of options.genres) genre.append(option(value, value));
    total = options.saved;
    dismissed = options.dismissed > 0;
    showSources([...saved.values()]);
    switchMode(mode || (total ? "personal" : "browse"));
  } catch (error) {
    switchMode("browse");
    report(context, "Could not load saved games. " + error.message, true);
  }
  window.addEventListener("pageshow", ({persisted}) => {
    if (persisted) location.reload();
  });
}

async function settingsPage() {
  const form = byId("performance-settings");
  form.elements.resolution.value = preferences.resolution;
  form.elements.target.value = preferences.target;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const saved = savePreferences(form.elements.resolution.value, form.elements.target.valueAsNumber);
    report(byId("preference-status"), saved ? "Preferences saved." : "Browser storage is disabled. Preferences could not be saved.", !saved);
  });
  const status = byId("settings-status");
  const button = byId("refresh");
  const sources = byId("sources");
  const services = byId("services");
  const names = {catalog: "PCGameBenchmarks", benchmarks: "Open GPU Benchmarks",
    rankings: "FPSHQ hardware rankings", cpu_reference: "Blender Open Data"};
  const urls = {catalog: "https://huggingface.co/datasets/pcgamebenchmarks/pc-game-system-requirements-fps",
    benchmarks: "https://opengpubenchmarks.com/license/", rankings: "https://fpshq.com/en/data/",
    cpu_reference: "https://opendata.blender.org/download/"};
  const labels = {catalog: "Game catalog", benchmarks: "FPS benchmarks",
    rankings: "Online hardware scores", cpu_reference: "Offline CPU scores"};
  const entries = new Map();
  const active = new Set();
  const dateTime = new Intl.DateTimeFormat("en-GB", {day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"});

  const onlineKeys = ["catalog", "benchmarks", "rankings"];
  function summarizeSources() {
    const rows = onlineKeys.map((key) => entries.get(key)?.group.dataset);
    if (rows.some((row) => !row)) return;
    const fresh = rows.filter((row) => row.fresh === "true").length;
    const failed = rows.filter((row) => row.sourceState === "failed").length;
    const summary = byId("source-summary");
    summary.textContent = rows.some((row) => row.sourceState === "loading") ? "Refreshing sources..." :
      fresh + " of " + rows.length + " online sources updated in the last 30 days" +
      (failed ? " (" + failed + (failed === 1 ? " refresh failed)" : " refreshes failed)") : "");
  }
  function updateSource(key, entry, state) {
    let row = entries.get(key);
    if (!row) {
      const info = text("div", "", "source-info");
      const stateLabel = text("span", "", "source-state");
      const title = text("div", "", "source-title");
      title.append(text("span", "", "status-dot"), link(names[key], urls[key]), stateLabel);
      const timestamp = text("p", "", "cell-note source-time");
      const progress = text("span", "", "source-progress");
      progress.setAttribute("aria-hidden", "true");
      const outcome = text("div", "", "source-outcome");
      const technical = text("details", "", "source-version");
      const versionId = text("code");
      technical.append(text("summary", "Version"), versionId);
      info.append(title, timestamp, technical, progress, outcome);
      const group = definition(sources, labels[key], info);
      row = {group, timestamp, stateLabel, outcome, technical, versionId};
      entries.set(key, row);
    }
    const updated = entry.updated || (entry.data?.generated_at ? Date.parse(entry.data.generated_at) / 1000 : null);
    const tone = state === "failed" ? "fail" : isFresh(updated) ? "pass" : key === "cpu_reference" ? "neutral" : "unknown";
    row.group.dataset.sourceState = state || "";
    row.group.dataset.sourceTone = tone;
    row.group.dataset.fresh = String(isFresh(updated));
    summarizeSources();
    row.stateLabel.textContent = {fail: "Refresh failed", pass: "Fresh", unknown: updated ? "Stale" : "Update time unavailable", neutral: "Bundled"}[tone];
    row.technical.hidden = !entry.data?.version;
    row.versionId.textContent = entry.data?.version || "";
    const version = [entry.data?.games ? entry.data.games.toLocaleString() + " titles" : null].filter(Boolean);
    version.push(state === "done" ? "Updated just now" : updated ? "Updated " + dateTime.format(updated * 1000) : "Update time unavailable");
    row.timestamp.textContent = version.join(" · ");
    row.outcome.replaceChildren();
    if (state === "done") {
      const check = text("span", "", "source-check");
      check.append(icon("check"), text("span", "Updated", "visually-hidden"));
      row.outcome.append(check);
      revealUpdate(row.timestamp);
    }
    if (state === "failed") {
      row.outcome.append(text("span", "Refresh failed. Last available data was kept.", "cell-note error"));
      const retry = text("button", "Retry", "source-retry");
      retry.type = "button";
      retry.addEventListener("click", () => refresh([key]));
      row.outcome.append(retry);
    }
    row.entry = entry;
    return row;
  }

  async function refresh(keys) {
    const next = keys.filter((key) => !active.has(key));
    if (!next.length) return;
    const focused = document.activeElement;
    busyButton(button, "Refreshing…");
    button.disabled = true;
    const outcomes = await Promise.all(next.map(async (key) => {
      active.add(key);
      const row = entries.get(key);
      updateSource(key, row.entry, "loading");
      try {
        const result = await call("/api/settings/refresh?source=" + key, {method: "POST"});
        if (!result[key]?.ok) throw new Error("Refresh failed");
        const {sources} = await call("/api/settings");
        updateSource(key, sources[key], "done");
        notifyDataChange();
        return true;
      } catch {
        updateSource(key, row.entry, "failed");
        return false;
      } finally {
        active.delete(key);
      }
    }));
    if (!active.size) {
      busyButton(button);
      button.disabled = false;
    }
    if (focused !== document.body && document.activeElement === document.body) {
      (next.length === 1 && !outcomes[0] ? entries.get(next[0]).outcome.querySelector("button") : button)?.focus();
    }
    const failed = outcomes.filter((ok) => !ok).length;
    toast(failed ? (failed === next.length ? "Data refresh failed" : "Some data sources could not be refreshed") :
      next.length === 1 ? names[next[0]] + " refreshed" : "Data refreshed", {error: failed > 0});
  }

  button.disabled = true;
  try {
    const result = await call("/api/settings");
    for (const key of Object.keys(names)) updateSource(key, result.sources[key]);
    const groq = text("span");
    groq.append(text("span", result.groq ? "Configured" : "Optional", "badge neutral"));
    if (!result.groq) groq.append(text("span", "Set GROQ_API_KEY before launch", "cell-note"));
    definition(services, "Groq", groq);
    definition(services, "Network", result.offline ? "Offline mode" : "Online providers enabled");
    if (!result.offline) {
      button.addEventListener("click", () => refresh(onlineKeys));
      button.disabled = false;
    }
    report(status, "");
  } catch (error) {
    report(status, error.message, true);
  } finally {
    for (const panel of [sources, services]) {
      byId(panel.id + "-skeleton").hidden = true;
      panel.hidden = !panel.hasChildNodes();
    }
    status.classList.remove("visually-hidden");
  }
}


const page = document.body.dataset.page;
if (page === "/") home();
else if (page === "/discover") discoverPage();
else if (page === "/library" || page === "/wishlist") {
  const collection = page.slice(1);
  libraryPage(collection);
  comparisonPage(collection);
}
else if (page === "/my-pc") myPc();
else if (page === "/settings") settingsPage();
else gamePage(document.body.dataset.game);
