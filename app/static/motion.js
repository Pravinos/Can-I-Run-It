"use strict";

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const finePointer = matchMedia("(hover: hover) and (pointer: fine)");
const motionToken = (name) => getComputedStyle(document.documentElement).getPropertyValue("--" + name).trim();
const motionTime = (name) => parseFloat(motionToken(name));
const after = (name) => new Promise((resolve) => setTimeout(resolve, motionTime(name)));

function motion(node, frames, duration, options = {}) {
  if (reducedMotion.matches || document.hidden) return;
  return node.animate(frames, {duration: motionTime(duration), easing: motionToken("ease-out"), ...options});
}

document.addEventListener("visibilitychange", () => {
  document.documentElement.classList.toggle("tab-hidden", document.hidden);
});
document.documentElement.classList.toggle("tab-hidden", document.hidden);

const visibilityTasks = new WeakMap();
const observers = new Map();
function whenVisible(node, run, threshold = .15) {
  if (!("IntersectionObserver" in window)) return run();
  if (!observers.has(threshold)) {
    observers.set(threshold, new IntersectionObserver((entries, observer) => {
      for (const {target, isIntersecting} of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        const tasks = visibilityTasks.get(target)?.get(threshold) || [];
        visibilityTasks.get(target)?.delete(threshold);
        if (target.isConnected) tasks.forEach((task) => task());
      }
    }, {threshold}));
  }
  if (!visibilityTasks.has(node)) visibilityTasks.set(node, new Map());
  const tasks = visibilityTasks.get(node);
  if (!tasks.has(threshold)) tasks.set(threshold, []);
  tasks.get(threshold).push(run);
  observers.get(threshold).observe(node);
}

function revealOnScroll(node, index = 0, from = "translateY(12px)", stagger = "stagger") {
  whenVisible(node, () => motion(node, [{opacity: .55, transform: from}, {opacity: 1, transform: "none"}],
    "dur-enter", {delay: Math.min(index, 6) * motionTime(stagger), fill: "backwards"}));
}

function sessionOnce(key) {
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, "1");
  } catch { /* The current document remains usable. */ }
  return true;
}

function animateNumber(node, value, {previous, duration = "dur-number", delay = 0, format = String} = {}) {
  activeNumbers.get(node)?.();
  const final = format(value);
  node.setAttribute("aria-label", final);
  const accessible = document.createElement("span");
  accessible.className = "visually-hidden";
  accessible.textContent = final;
  const visual = document.createElement("span");
  visual.className = "number-visual";
  const earlier = previous === undefined ? "" : format(previous);
  visual.dataset.final = earlier.length > final.length ? earlier : final;
  visual.setAttribute("aria-hidden", "true");
  const digits = document.createElement("span");
  digits.textContent = final;
  visual.append(digits);
  node.replaceChildren(accessible, visual);
  if (reducedMotion.matches || document.hidden) return;
  const from = Array.isArray(previous) ? previous : (value instanceof Array ? value.map(() => previous ?? 0) : previous ?? 0);
  const start = performance.now() + delay;
  const total = motionTime(duration);
  let frame;
  function finish() {
    cancelAnimationFrame(frame);
    digits.textContent = final;
    activeNumbers.delete(node);
  }
  function draw(now) {
    if (!node.isConnected || reducedMotion.matches || document.hidden) return finish();
    const progress = Math.min(1, Math.max(0, (now - start) / total));
    const ease = 1 - (1 - progress) ** 3;
    const interpolate = (end, begin) => Math.round(begin + (end - begin) * ease);
    const next = format(Array.isArray(value)
      ? value.map((end, index) => interpolate(end, from[index] ?? 0))
      : interpolate(value, Array.isArray(from) ? from[0] : from));
    if (digits.textContent !== next) digits.textContent = next;
    if (progress < 1) frame = requestAnimationFrame(draw);
    else finish();
  }
  activeNumbers.set(node, finish);
  frame = requestAnimationFrame(draw);
}
const activeNumbers = new WeakMap();

function spotlight(container, tile = false) {
  container.classList.add("spotlight");
  let frame;
  container.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch" || !finePointer.matches || reducedMotion.matches) return;
    cancelAnimationFrame(frame);
    const {clientX, clientY} = event;
    frame = requestAnimationFrame(() => {
      const bounds = container.getBoundingClientRect();
      const x = clientX - bounds.left;
      const y = clientY - bounds.top;
      container.style.setProperty("--mx", x + "px");
      container.style.setProperty("--my", y + "px");
      if (tile) {
        container.style.setProperty("--rx", (4 - 8 * y / bounds.height) + "deg");
        container.style.setProperty("--ry", (8 * x / bounds.width - 4) + "deg");
      }
      container.classList.add("spotlit");
    });
  });
  container.addEventListener("pointerleave", () => {
    cancelAnimationFrame(frame);
    container.classList.remove("spotlit");
  });
}

function toast(message, {error = false, action, run, duration = "dur-toast", group} = {}) {
  const region = document.getElementById("toasts");
  if (group) region.querySelector(`[data-toast-group="${CSS.escape(group)}"]`)?.remove();
  while (region.children.length >= 3) region.firstElementChild.remove();
  const item = document.createElement("div");
  item.className = "toast" + (error ? " toast-error" : "");
  if (group) item.dataset.toastGroup = group;
  const announcement = document.createElement("span");
  if (error) announcement.setAttribute("role", "alert");
  announcement.textContent = message;
  item.append(announcement);
  let timer;
  let started;
  let remaining = motionTime(duration);
  function dismiss() {
    clearTimeout(timer);
    item.inert = true;
    const exit = motion(item, [{opacity: 1}, {opacity: 0, transform: "translateY(8px)"}], "dur-toast-exit");
    if (exit) exit.finished.then(() => item.remove(), () => item.remove());
    else item.remove();
  }
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = action;
    button.addEventListener("click", () => { run(); dismiss(); });
    item.append(button);
  }
  const close = document.createElement("button");
  close.type = "button";
  close.setAttribute("aria-label", "Dismiss notification");
  close.textContent = "×";
  close.addEventListener("click", dismiss);
  item.append(close);
  const schedule = () => {
    if (error || timer !== undefined || !item.isConnected || item.inert || item.matches(":hover, :focus-within")) return;
    started = performance.now();
    timer = setTimeout(dismiss, Math.max(0, remaining));
  };
  const pause = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    remaining -= performance.now() - started;
  };
  item.addEventListener("pointerenter", pause);
  item.addEventListener("pointerleave", schedule);
  item.addEventListener("focusin", pause);
  item.addEventListener("focusout", () => queueMicrotask(schedule));
  region.append(item);
  motion(item, [{opacity: 0, transform: "translateY(12px)"}, {opacity: 1, transform: "none"}], "dur-nav");
  schedule();
}

function busyButton(button, label) {
  button.setAttribute("aria-busy", String(Boolean(label)));
  button.toggleAttribute("data-working", Boolean(label));
  button.querySelector(".busy-label")?.remove();
  if (label) {
    const waiting = document.createElement("span");
    waiting.className = "busy-label";
    waiting.textContent = label;
    button.append(waiting);
  }
}

const nav = document.querySelector(".top nav");
const pill = nav.querySelector(".nav-pill");
const currentTab = nav.querySelector("[aria-current]");
function placeNav(tab) {
  if (!tab) return;
  pill.style.setProperty("--nav-x", tab.offsetLeft + "px");
  pill.style.setProperty("--nav-width", tab.offsetWidth + "px");
  nav.classList.add("nav-ready");
}
placeNav(currentTab);
requestAnimationFrame(() => requestAnimationFrame(() => nav.classList.add("nav-animated")));
if ("ResizeObserver" in window) new ResizeObserver(() => placeNav(currentTab)).observe(nav);
window.addEventListener("pageshow", () => placeNav(currentTab));
nav.addEventListener("click", (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const tab = event.target.closest("a");
  if (tab) placeNav(tab);
});

const dataChangeKey = "canirunit.dataChanged";
function dataChange() {
  try { return localStorage.getItem(dataChangeKey); } catch { return null; }
}
function notifyDataChange() {
  try { localStorage.setItem(dataChangeKey, String(Date.now())); } catch { /* A new navigation still fetches new data. */ }
}
const loadedDataVersion = dataChange();
window.addEventListener("pageshow", (event) => {
  if (event.persisted && (document.body.dataset.page === "/" || document.body.dataset.game) &&
      loadedDataVersion !== dataChange()) location.reload();
});
