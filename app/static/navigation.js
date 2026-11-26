"use strict";

const posterTransfer = "canirunit.posterTransition";
const navigationMotion = matchMedia("(prefers-reduced-motion: reduce)");

function settleTransition(transition, cleanup = () => {}) {
  transition.ready.catch(() => {});
  transition.updateCallbackDone.catch(() => {});
  transition.finished.then(cleanup, cleanup);
}

let selectedPoster;
document.addEventListener("click", (event) => {
  selectedPoster = undefined;
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const tile = event.target.closest("a.tile-card");
  const poster = tile?.querySelector(".tile-poster");
  const image = poster?.querySelector("img");
  if (image?.complete && image.naturalWidth) selectedPoster = {tile, image, poster};
});

window.addEventListener("pageswap", ({viewTransition, activation}) => {
  if (!viewTransition) return;
  settleTransition(viewTransition);
  if (navigationMotion.matches) return viewTransition.skipTransition();
  if (!selectedPoster || selectedPoster.tile.href !== activation?.entry?.url) return;
  const {tile, image, poster} = selectedPoster;
  const name = "poster-" + tile.dataset.gameId;
  try {
    sessionStorage.setItem(posterTransfer, JSON.stringify({path: new URL(tile.href).pathname, src: image.currentSrc}));
  } catch { return; }
  const previous = poster.style.viewTransitionName;
  poster.style.viewTransitionName = name;
  poster.classList.add("poster-transfer");
  settleTransition(viewTransition, () => {
    poster.style.viewTransitionName = previous;
    poster.classList.remove("poster-transfer");
  });
});

window.addEventListener("pagereveal", ({viewTransition}) => {
  if (!viewTransition) return;
  settleTransition(viewTransition);
  if (navigationMotion.matches) return viewTransition.skipTransition();
  let saved;
  try {
    saved = JSON.parse(sessionStorage.getItem(posterTransfer));
    sessionStorage.removeItem(posterTransfer);
  } catch { return; }
  const backdrop = document.getElementById("game-backdrop");
  const id = document.body?.dataset.game;
  const allowed = "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/" + id + "/";
  if (!backdrop || saved?.path !== location.pathname || !saved.src?.startsWith(allowed)) return;
  const image = document.createElement("img");
  image.className = "game-heading-art transition-art";
  image.alt = "";
  image.src = saved.src;
  backdrop.prepend(image);
  backdrop.style.viewTransitionName = "poster-" + id;
  settleTransition(viewTransition, () => {
    backdrop.style.removeProperty("view-transition-name");
    if (backdrop.querySelector(".game-heading-art:not(.transition-art)")?.complete) image.remove();
  });
});
