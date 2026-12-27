import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

const SLOP = 4; // pixels before it's clear which way a finger goes
const FAR = 96; // pixels down that close it, however slowly
const FAST = 0.5; // pixels per millisecond that close it, however short

/**
 * Lets a dialog be dragged down to close it by touch. What scrolls in it does
 * that first, and closes it from its top. The page behind never moves.
 */
export function useDragToClose(ref: RefObject<HTMLDialogElement | null>, onClose: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const dialog = ref.current!;
    let from: { x: number; y: number } | undefined;
    /** Undefined until it's clear. The browser handles what's native. */
    let kind: "drag" | "block" | "native" | undefined;
    let last = { y: 0, at: 0 };
    let speed = 0;

    const settle = (to: string, done?: () => void) => {
      const start = dialog.style.transform;
      dialog.style.transform = to;
      const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 160;
      const animation = dialog.animate([{ transform: start || "none" }, { transform: to || "none" }], { duration, easing: "ease-out" });
      if (done) animation.onfinish = done;
    };
    const start = (e: TouchEvent) => {
      if (kind === "drag") settle("");
      kind = undefined;
      const touch = e.touches[0]!;
      from = e.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : undefined;
    };
    const move = (e: TouchEvent) => {
      if (!from || e.touches.length > 1) return;
      const { clientX, clientY } = e.touches[0]!;
      const [x, y] = [clientX - from.x, clientY - from.y];
      if (!kind) {
        if (Math.hypot(x, y) < SLOP) return;
        const outside = e.target === dialog;
        if (Math.abs(x) > Math.abs(y)) kind = outside ? "block" : "native";
        else if (scrolls(e.target as Element, dialog, y > 0)) kind = "native";
        else kind = y > 0 && !outside ? "drag" : "block";
        last = { y, at: e.timeStamp };
        speed = 0;
      }
      if (kind === "native") return;
      if (e.cancelable) e.preventDefault();
      if (kind === "block") return;
      if (e.timeStamp > last.at) speed = (y - last.y) / (e.timeStamp - last.at);
      last = { y, at: e.timeStamp };
      dialog.style.transform = `translateY(${Math.max(0, y)}px)`;
    };
    const end = (e: TouchEvent) => {
      from = undefined;
      if (kind !== "drag") return;
      kind = undefined;
      const held = e.timeStamp - last.at > 100;
      const away = last.y > FAR || (speed > FAST && !held);
      if (e.type === "touchend" && away) settle(`translateY(${innerHeight - dialog.offsetTop}px)`, () => close.current());
      else settle("");
    };
    dialog.addEventListener("touchstart", start, { passive: true });
    dialog.addEventListener("touchmove", move, { passive: false });
    dialog.addEventListener("touchend", end);
    dialog.addEventListener("touchcancel", end);
    return () => {
      dialog.removeEventListener("touchstart", start);
      dialog.removeEventListener("touchmove", move);
      dialog.removeEventListener("touchend", end);
      dialog.removeEventListener("touchcancel", end);
    };
  }, []);
}

/** Whether something from the element up to the dialog can scroll the way that the finger goes. */
function scrolls(element: Element, dialog: Element, down: boolean): boolean {
  for (let e: Element | null = element; e; e = e === dialog ? null : e.parentElement) {
    const room = down ? e.scrollTop : e.scrollHeight - e.clientHeight - e.scrollTop;
    if (room >= 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return true;
  }
  return false;
}
