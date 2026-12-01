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
const libraryApi = (key) => "/api/library/" + encodeURIComponent(key);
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
      body: JSON.stringify({appIds: [...batch.keys()]})});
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
  const states = {runs: ["RUNS", "pass"], playable: ["PLAYABLE", "mixed"],
    below: ["BELOW MIN", "fail"], unknown: ["NO DATA", "neutral"]};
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
  if (play) motion(badge, [{opacity: 0, transform: "scale(.9)"}, {opacity: 1, transform: "scale(1)"}],
    "dur-nav", {delay, easing: motionToken("ease-pop"), fill: "backwards"});
}

function renderGameCards(list, games, description, artwork, remove) {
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
      if (sessionOnce("tile-enter:" + game.id + ":" + artwork)) {
        revealOnScroll(item, index, artwork === "recent-art" ? "translateX(-8px)" : "translateY(12px)", "stagger-short");
      }
      whenVisible(card, () => {
        slot.firstElementChild?.classList.add("near-tile");
        if (!verdictQueue.has(game.id)) verdictQueue.set(game.id, []);
        verdictQueue.get(game.id).push({slot, index});
        if (verdictFrame === undefined) verdictFrame = requestAnimationFrame(flushTileVerdicts);
      });
    }
    card.append(body);
    item.append(card);
    if (remove) {
      const button = text("button", "×", remove.style);
      button.type = "button";
      button.setAttribute("aria-label", "Remove " + game.name + " from " + remove.collection);
      button.addEventListener("click", () => remove.run(game, item, button));
      item.append(button);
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

function libraryPage() {
  const list = byId("library-games");
  const status = byId("library-status");
  const empty = byId("library-empty");
  const skeletonGrid = byId("library-skeleton");
  const retry = byId("library-retry");
  const removals = new Set();

  async function remove(game, item, button) {
    if (button.hasAttribute("aria-disabled")) return;
    button.setAttribute("aria-disabled", "true");
    report(status, "");
    const request = call(libraryApi(game.id), {method: "DELETE"});
    removals.add(request);
    try {
      await request;
      const focused = item.contains(document.activeElement);
      const neighbor = item.nextElementSibling || item.previousElementSibling;
      item.remove();
      empty.hidden = list.childElementCount > 0;
      list.hidden = !empty.hidden;
      if (focused) (neighbor?.querySelector("a") || empty.querySelector("a")).focus();
      report(status, game.name + " removed from your library.");
    } catch (error) {
      toast("Could not remove " + game.name + ". " + error.message, {error: true});
    } finally {
      removals.delete(request);
      button.removeAttribute("aria-disabled");
    }
  }

  async function load() {
    const retryFocused = document.activeElement === retry;
    retry.hidden = true;
    list.hidden = true;
    list.inert = true;
    empty.hidden = true;
    skeletonGrid.hidden = false;
    status.classList.add("visually-hidden");
    report(status, "Loading your library…");
    await Promise.allSettled(removals);
    try {
      const {games} = await call("/api/library");
      list.replaceChildren();
      renderGameCards(list, games, ({year}) => year, "library-art",
        {run: remove, style: "remove-library", collection: "library"});
      empty.hidden = games.length > 0;
      report(status, "");
    } catch (error) {
      list.hidden = true;
      report(status, "Could not load your library. " + error.message, true);
      status.classList.remove("visually-hidden");
      retry.hidden = false;
    } finally {
      skeletonGrid.hidden = true;
      list.inert = false;
      if (retryFocused && document.activeElement === document.body) {
        (retry.hidden ? (list.querySelector("a") || empty.querySelector("a")) : retry).focus();
      }
    }
  }

  retry.addEventListener("click", load);
  window.addEventListener("pageshow", ({persisted}) => { if (persisted) load(); });
  load();
}

function setupGameLibrary(key) {
  const button = byId("game-library-action");
  const label = button.querySelector("span");
  let completionMotion;

  async function update(method) {
    if (button.hasAttribute("aria-disabled")) return;
    button.setAttribute("aria-disabled", "true");
    try {
      const {saved} = await call(libraryApi(key), {method});
      button.dataset.saved = String(saved);
      label.textContent = saved ? "Remove from library" : "Add to library";
      if (method !== "GET") {
        completionMotion?.cancel();
        completionMotion = motion(button, [{scale: ".97"}, {scale: "1.025", offset: .55}, {scale: "1"}], "dur-nav");
        toast(saved ? "Added to your library." : "Removed from your library.", {group: "library-action"});
      }
    } catch (error) {
      const action = {GET: "check library status", PUT: "add to your library", DELETE: "remove from your library"}[method];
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
    const {profile, scannedAt} = await call("/api/pc");
    const values = {GPU: profile.gpu?.name, CPU: profile.cpu?.trim().replace(/\s+\d+[- ]Core Processor$/i, ""), RAM: gib(profile.ram)};
    byId("summary").replaceChildren(...Object.entries(values).map(([label, value]) => {
      const chip = text("span", "", "chip");
      chip.append(text("small", label), text("strong", value || "Unavailable"));
      return chip;
    }));
    if (scanning) [...byId("summary").children].forEach((chip, index) => motion(chip, [{opacity: .4}, {opacity: 1}],
      "dur-state", {delay: index * motionTime("stagger"), fill: "backwards"}));
    const freshness = byId("hardware-freshness");
    if (scannedAt) {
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
  let lastFree;
  let initialInventory = true;
  function setHardwareLoading(loading) {
    profileSkeleton.hidden = !loading || !activeProfile.hidden;
    inventorySkeleton.hidden = !loading || !inventoryList.hidden;
    formSkeleton.hidden = !loading || !form.hidden;
    inventoryList.setAttribute("aria-busy", String(loading));
    rescan.disabled = loading;
    for (const control of form.querySelectorAll("button, input, select")) control.disabled = loading;
    if (!loading) simulationState();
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
  function simulationState() {
    gpuVram.disabled = gpuDirectx.disabled = !gpuOverride.value.trim();
  }
  function overrideState() {
    simulationState();
    if (!currentInventory) return;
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
    const gpuName = settings.gpu_override ? profile.gpu?.name : adapter?.label ?? profile.gpu?.name;
    const gpuMarker = settings.gpu_override ? "Override" : {automatic: "Automatic", manual: "Manual"}[profile.gpu_selection];
    activeProfile.replaceChildren();
    profileItem("Graphics", "gpu", profileValue(gpuName, gpuMarker));
    profileItem("Processor", "cpu", profileValue(profile.cpu, settings.cpu_override ? "Override" : ""));
    driveSummary(profile.drive);
    activeProfile.hidden = false;
    if (hadProfile) revealUpdate(activeProfile);
    byId("profile-unavailable").hidden = true;
    byId("edit-hardware").hidden = false;
    inventoryList.replaceChildren(
      spec("Processor", "cpu", inventory.cpu?.trim(), null, null, Boolean(inventory.cpu && !settings.cpu_override)),
      adapters.length ? spec("Graphics adapter", "gpu", adapters[0].label, "Dedicated VRAM · " + gib(adapters[0].vram), adapters[0].merged_count, !settings.gpu_override && adapters[0].id === adapter?.id, adapters[0].id) : spec("Graphics adapter", "gpu"),
      spec("Installed RAM", "ram", gib(inventory.ram)),
      spec("Operating system", "os", inventory.os, [inventory.arch, inventory.build && "Build " + inventory.build].filter(Boolean).join(" · ")),
      ...adapters.slice(1).map((adapter) => spec("Graphics adapter", "gpu", adapter.label, "Dedicated VRAM · " + gib(adapter.vram), adapter.merged_count, !settings.gpu_override && adapter.id === profile.gpu?.id, adapter.id)),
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
    gpuOverride.value = settings.gpu_override || "";
    gpuVram.value = settings.gpu_vram_gb ?? "";
    gpuDirectx.value = settings.gpu_directx || "unknown";
    overrideState();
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
    panel.classList.remove("error");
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
      const growth = fill.growth = motion(fill, [{transform: "scaleX(" + previousScale + ")"}, {transform: fill.style.transform}],
        duration, {delay, fill: "backwards"});
      if (previousTone && nextTone !== previousTone && !initial && !reducedMotion.matches) {
        const previousFill = text("span", "", "fps-fill-previous " + previousTone);
        fill.replaceChildren(previousFill);
        const fade = motion(previousFill, [{opacity: 1}, {opacity: 0}], "dur-state");
        if (fade) fade.finished.then(() => previousFill.remove(), () => previousFill.remove());
        else previousFill.remove();
      }
      if (fps >= 60) growth?.finished.then(() => {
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
  if (headline.status === "measured" && headline.cpu_match !== true) metadata.push(headline.cpu_match === false ? "Different CPU" : "CPU match unknown");
  highlight.replaceChildren(value, text("p", metadata.join(" · "), fullReveal ? "preset-note preset-entrance" : "preset-note"));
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
  setupGameLibrary(key);
  const source = byId("game-source");
  let sequence = 0;
  let fpsRequest;
  let displayedResolution;
  let baseResult;
  const resolution = byId("resolution");
  const fpsResults = byId("fps-results");
  const fpsStatus = byId("fps-status");
  setupExplanationHelp();

  async function reloadFps() {
    fpsRequest?.abort();
    fpsRequest = new AbortController();
    const captured = ++sequence;
    const selected = resolution.querySelector(":checked").value;
    fpsResults.setAttribute("aria-busy", "true");
    report(fpsStatus, "Loading " + selected + "…" + (displayedResolution ? " Showing " + displayedResolution + "." : ""));
    try {
      const original = selected === "1080p" && baseResult;
      const rows = original ? original.fpsRows : await call(gameApi(key, "fps") + "?resolution=" +
        encodeURIComponent(selected), {signal: fpsRequest.signal});
      if (captured === sequence) {
        renderFps(rows, selected, original ? {headline: original.headlineFps} : {});
        displayedResolution = hasFps(rows) ? selected : null;
        report(fpsStatus, selected + " · By graphics preset");
      }
    } catch (error) {
      if (captured === sequence && error.name !== "AbortError") {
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
    const data = await call(gameApi(key, "result"));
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
    displayedResolution = hasFps(data.fpsRows) ? "1080p" : null;
    report(fpsStatus, "1080p · By graphics preset");
    resolution.addEventListener("change", reloadFps);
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
        if (result.tiers) renderCompatibility({...data, status: result.verdictStatus}, result.tiers);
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
  const labels = {catalog: "Game catalog", benchmarks: "FPS benchmarks",
    rankings: "Online hardware scores", cpu_reference: "Offline CPU scores"};
  const entries = new Map();
  const active = new Set();
  const dateTime = new Intl.DateTimeFormat("en-GB", {day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"});

  function updateSource(key, entry, state) {
    let row = entries.get(key);
    if (!row) {
      const info = text("div", "", "source-info");
      const stateLabel = text("span", "", "visually-hidden");
      const title = text("div", "", "source-title");
      title.append(text("span", "", "status-dot"), link(names[key], urls[key]), stateLabel);
      const timestamp = text("p", "", "cell-note source-time");
      const progress = text("span", "", "source-progress");
      progress.setAttribute("aria-hidden", "true");
      const outcome = text("div", "", "source-outcome");
      info.append(title, timestamp, progress, outcome);
      const group = definition(sources, labels[key], info);
      row = {group, timestamp, stateLabel, outcome};
      entries.set(key, row);
    }
    const updated = entry.updated || (entry.data?.generated_at ? Date.parse(entry.data.generated_at) / 1000 : null);
    const tone = state === "failed" ? "fail" : isFresh(updated) ? "pass" : key === "cpu_reference" ? "neutral" : "unknown";
    row.group.dataset.sourceState = state || "";
    row.group.dataset.sourceTone = tone;
    row.stateLabel.textContent = {fail: "Refresh failed", pass: "Fresh", unknown: updated ? "Stale" : "Update time unavailable", neutral: "Bundled"}[tone];
    const version = [entry.data?.version, entry.data?.games ? entry.data.games.toLocaleString() + " titles" : null].filter(Boolean);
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
      button.addEventListener("click", () => refresh(["catalog", "benchmarks", "rankings"]));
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
else if (page === "/library") libraryPage();
else if (page === "/my-pc") myPc();
else if (page === "/settings") settingsPage();
else gamePage(document.body.dataset.game);
