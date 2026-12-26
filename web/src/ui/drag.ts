import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

const HOLD = 350; // milliseconds
const EDGE = 96; // pixels from the top and bottom where the page scrolls along

interface Press {
  id: string;
  row: HTMLElement;
  pointer: number;
  touch: boolean;
  /** Where the pointer went down, and where it is now, on the screen. */
  from: { x: number; y: number };
  x: number;
  y: number;
  moved: boolean;
}

export interface Dragging {
  id: string;
  /** The data-drop of the place it's over. */
  over: string | undefined;
}

/**
 * Lets rows be dragged to places in the container, which are elements with
 * data-drop. By touch people hold a row first, as moving at once scrolls. With
 * a mouse they just drag. More places may appear during a drag: the row stays
 * under the finger. Rows have to be elements with data-row, their id. Places
 * may be in several columns, where rows can also be dragged sideways.
 */
export function useDrag(props: {
  container: RefObject<HTMLElement | null>;
  onDrop: (id: string, place: string) => void;
  /** Held and let go without moving. */
  onHold: (id: string) => void;
  sideways: boolean;
}): {
  drag: Dragging | undefined;
  onPointerDown: (id: string, e: PointerEvent & { currentTarget: HTMLElement }) => void;
  /** Whether a click is only the end of a drag. */
  wasDrag: () => boolean;
} {
  const [drag, setDrag] = useState<Dragging>();
  const press = useRef<Press>(undefined);
  const active = useRef(false);
  /** How far below the row's top the pointer took hold of it. */
  const grip = useRef(0);
  const dropped = useRef<{ id: string; top: number }>(undefined);
  const ended = useRef(-Infinity);
  const stop = useRef(() => {});
  const { container, sideways } = props;

  const place = ({ x, y }: { x: number; y: number }) => {
    let all = [...container.current!.querySelectorAll<HTMLElement>("[data-drop]")];
    if (sideways) {
      const aside = (p: HTMLElement) => {
        const { left, right } = p.getBoundingClientRect();
        return Math.max(left - x, x - right, 0);
      };
      const least = Math.min(...all.map(aside));
      all = all.filter((p) => aside(p) === least);
    }
    return (all.findLast((p) => p.getBoundingClientRect().top <= y) ?? all[0])?.dataset["drop"];
  };
  const follow = () => {
    const p = press.current!;
    const box = p.row.parentElement!.getBoundingClientRect(); // unlike the row, it stays
    p.row.style.transform = `translate(${sideways ? p.x - p.from.x : 0}px, ${p.y - grip.current - (box.top + p.row.offsetTop - p.row.parentElement!.offsetTop)}px)`;
    const over = place(p);
    setDrag((d) => (d?.id === p.id && d.over === over ? d : { id: p.id, over }));
  };

  const down = (id: string, e: PointerEvent & { currentTarget: HTMLElement }) => {
    stop.current();
    if (e.button !== 0 || !e.isPrimary) return;
    const p: Press = { id, row: e.currentTarget, pointer: e.pointerId, touch: e.pointerType !== "mouse", from: { x: e.clientX, y: e.clientY }, x: e.clientX, y: e.clientY, moved: false };
    press.current = p;
    const begin = () => {
      active.current = true;
      grip.current = p.from.y - p.row.getBoundingClientRect().top;
      setDrag({ id, over: place(p) });
    };
    const timer = p.touch ? setTimeout(begin, HOLD) : undefined;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== p.pointer) return;
      p.x = e.clientX;
      p.y = e.clientY;
      const far = Math.hypot(e.clientX - p.from.x, e.clientY - p.from.y) > 8;
      if (active.current) {
        p.moved ||= far;
        follow();
      } else if (far && p.touch) stop.current();
      else if (far) {
        p.moved = true;
        begin();
      }
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== p.pointer) return;
      const [dragged, over] = [active.current, active.current ? place(p) : undefined];
      if (dragged) dropped.current = { id, top: p.row.getBoundingClientRect().top };
      stop.current();
      if (!dragged) return;
      ended.current = performance.now();
      if (!p.moved) props.onHold(id);
      else if (over !== undefined) props.onDrop(id, over);
    };
    const cancel = (e: PointerEvent) => e.pointerId === p.pointer && stop.current();
    const key = (e: KeyboardEvent) => e.key === "Escape" && stop.current();
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", cancel);
    addEventListener("keydown", key);
    stop.current = () => {
      stop.current = () => {};
      clearTimeout(timer);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
      removeEventListener("keydown", key);
      p.row.style.transform = "";
      active.current = false;
      press.current = undefined;
      setDrag(undefined);
    };
  };

  useEffect(() => {
    // Once a row is held, moving mustn't scroll, nor may holding open a menu.
    const still = (e: Event) => active.current && e.preventDefault();
    const menu = (e: Event) => press.current?.touch && e.preventDefault();
    document.addEventListener("touchmove", still, { passive: false });
    document.addEventListener("contextmenu", menu);
    return () => {
      document.removeEventListener("touchmove", still);
      document.removeEventListener("contextmenu", menu);
      stop.current();
    };
  }, []);

  const dragging = drag !== undefined;
  // Places came or went, so the row has to be brought back to the finger.
  useLayoutEffect(() => {
    if (dragging && press.current) {
      const p = press.current;
      p.row.style.transform = "";
      scrollBy(0, p.row.getBoundingClientRect().top - (p.y - grip.current));
      follow();
    } else if (dropped.current) {
      const { id, top } = dropped.current;
      dropped.current = undefined;
      const row = container.current?.querySelector(`[data-row="${id}"]`);
      if (row) scrollBy(0, row.getBoundingClientRect().top - top);
    }
  }, [dragging]);

  useEffect(() => {
    if (!dragging) return;
    let frame = requestAnimationFrame(function step() {
      const y = press.current?.y;
      const before = scrollY;
      if (y !== undefined && press.current!.moved) scrollBy(0, y < EDGE ? -8 : y > innerHeight - EDGE ? 8 : 0);
      if (scrollY !== before) follow();
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [dragging]);

  return { drag, onPointerDown: down, wasDrag: () => performance.now() - ended.current < 100 };
}
