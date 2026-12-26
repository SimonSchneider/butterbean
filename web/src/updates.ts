// Moves on to a new version of the app. The service worker fetches it in the
// background, but an open page goes on with the old one until it's loaded
// again. This does that at a moment when nobody notices.
import { onNavigate } from "./ui/router.tsx";

const MINUTE = 60_000;
/** Going back and then on to another screen, or showing a message there, takes a moment. */
const SETTLED = 300;

/** Whether a newer version is there than the one that runs. The first visit gets its service worker late, which isn't news. */
let outdated = false;
/** Whether anything was done on this screen, which loading it again might undo. */
let touched = false;

if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
  navigator.serviceWorker.addEventListener("controllerchange", () => (outdated = true));
}
for (const type of ["pointerdown", "keydown", "wheel"]) addEventListener(type, () => (touched = true), { capture: true, passive: true });

/**
 * Loads the page again for a new version, on a screen that has just opened.
 * It first asks whether that's all right, for what a screen can't know.
 */
export function followUpdates(mayReload: () => Promise<boolean>): void {
  if (!("serviceWorker" in navigator)) return;
  let timer: ReturnType<typeof setTimeout>;
  const reloadSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (outdated && !touched && (await mayReload()) && !touched) location.reload();
    }, SETTLED);
  };
  let checked = Date.now(); // the browser does it when the page loads
  const check = async () => {
    if (document.visibilityState !== "visible" || Date.now() - checked < MINUTE) return;
    checked = Date.now();
    await (await navigator.serviceWorker.getRegistration())?.update().catch(() => {}); // offline, for one
  };
  navigator.serviceWorker.addEventListener("controllerchange", reloadSoon);
  document.addEventListener("visibilitychange", check);
  addEventListener("focus", check); // another window may have been in front, without hiding this one
  onNavigate(() => {
    touched = false;
    reloadSoon();
    void check();
  });
  reloadSoon();
}
