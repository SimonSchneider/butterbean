import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./widgets.tsx";

interface Drag {
  id: string;
  from: number;
  to: number;
  /** How far the row has moved, and where the pointer took hold of it. */
  by: number;
  start: number;
  rows: { middle: number; height: number }[];
}

/** Rows that can be dragged by a handle, or moved with the arrow keys. */
export function Sortable<T extends { id: string; name: string }>(props: {
  label: string;
  items: T[];
  disabled: boolean;
  onMove: (from: number, to: number) => void;
  children: (item: T) => ComponentChildren;
}) {
  const { items, onMove } = props;
  const list = useRef<HTMLUListElement>(null);
  const pointer = useRef(0);
  const [drag, setDrag] = useState<Drag>();

  const follow = () =>
    setDrag((d) => {
      if (!d) return d;
      const by = pointer.current + scrollY - d.start;
      const middle = d.rows[d.from]!.middle + by;
      return { ...d, by, to: d.rows.filter((r, i) => i !== d.from && r.middle < middle).length };
    });

  // Scrolls while the row is held near the top or bottom.
  const dragging = drag !== undefined;
  useEffect(() => {
    if (!dragging) return;
    let frame = requestAnimationFrame(function step() {
      const edge = 96;
      const speed = pointer.current < edge ? -8 : pointer.current > innerHeight - edge ? 8 : 0;
      const before = scrollY;
      if (speed) scrollBy(0, speed);
      if (scrollY !== before) follow();
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [dragging]);

  const shift = (i: number): number => {
    if (!drag) return 0;
    if (i === drag.from) return drag.by;
    const height = drag.rows[drag.from]!.height;
    return i > drag.from && i <= drag.to ? -height : i < drag.from && i >= drag.to ? height : 0;
  };

  return (
    <ul class={dragging ? "rows sorting" : "rows"} aria-label={props.label} ref={list}>
      {items.map((item, i) => (
        <li key={item.id} class={drag?.id === item.id ? "held" : undefined} style={{ transform: dragging ? `translateY(${shift(i)}px)` : "" }}>
          {props.children(item)}
          {!props.disabled && (
            <button
              type="button"
              class="icon-button quiet handle"
              aria-label={`Move ${item.name}`}
              onKeyDown={(e) => {
                const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : -1;
                if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                if (to < 0 || to >= items.length) return;
                const handle = e.currentTarget;
                onMove(i, to);
                requestAnimationFrame(() => handle.focus());
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                pointer.current = e.clientY;
                const rows = [...list.current!.children].map((row) => {
                  const box = row.getBoundingClientRect();
                  return { middle: box.top + scrollY + box.height / 2, height: box.height };
                });
                setDrag({ id: item.id, from: i, to: i, by: 0, start: e.clientY + scrollY, rows });
              }}
              onPointerMove={(e) => {
                pointer.current = e.clientY;
                follow();
              }}
              onPointerUp={() => {
                setDrag(undefined);
                // Someone else may have changed the rows in the meantime.
                if (drag && drag.from !== drag.to && items.length === drag.rows.length && items[drag.from]?.id === drag.id) onMove(drag.from, drag.to);
              }}
              onPointerCancel={() => setDrag(undefined)}
            >
              <Icon name="handle" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
