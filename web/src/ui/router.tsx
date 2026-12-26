import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";

const CHANGED = "butterbean:navigate";

/** What a place in the browser's history remembers, for coming back to it. */
interface Place {
  /** How many of the app's own screens come before it. */
  depth?: number;
  scroll?: number;
  /** What a screen wants to find again, such as a search. */
  kept?: unknown;
}

const place = (): Place => history.state ?? {};

// The browser would do it before the screen is there.
history.scrollRestoration = "manual";

export function navigate(path: string, opts: { replace?: boolean } = {}): void {
  const { depth = 0 } = place();
  if (opts.replace) history.replaceState({ depth }, "", path);
  else {
    history.replaceState({ ...place(), scroll: scrollY }, "");
    history.pushState({ depth: depth + 1 }, "", path);
  }
  scrollTo(0, 0);
  dispatchEvent(new Event(CHANGED));
}

/**
 * Returns to the screen the user came from, or to a given one if the app was
 * opened here. Can then replace that screen with another.
 */
export function goBack(otherwise: string, then?: string): void {
  if (!place().depth) return navigate(then ?? otherwise, { replace: true });
  if (then) addEventListener("popstate", () => navigate(then, { replace: true }), { once: true });
  history.back();
}

/** Calls f whenever another screen opens. */
export function onNavigate(f: () => void): void {
  addEventListener("popstate", f);
  addEventListener(CHANGED, f);
}

/** Goes to where the user was on this screen, after the page was loaded again. */
export function restoreScroll(): void {
  const { scroll = 0 } = place();
  requestAnimationFrame(() => scrollTo(0, scroll));
}

/** Remembers something about this screen for when the user comes back to it. */
export function keep(value: unknown): void {
  history.replaceState({ ...place(), kept: value }, "");
}

export const kept = (): unknown => place().kept;

export const usePath = (): string => useAddress(() => location.pathname);

/** What's after the "?" in the address. */
export const useSearch = (): string => useAddress(() => location.search);

function useAddress(read: () => string): string {
  const [value, setValue] = useState(read);
  useEffect(() => {
    const update = () => setValue(read());
    update(); // it may have changed since the first render
    const returned = () => {
      const { scroll = 0 } = place();
      update();
      requestAnimationFrame(() => scrollTo(0, scroll)); // once the screen has rendered
    };
    addEventListener("popstate", returned);
    addEventListener(CHANGED, update);
    return () => {
      removeEventListener("popstate", returned);
      removeEventListener(CHANGED, update);
    };
  }, []);
  return value;
}

/** Matches "/lists/:id" style patterns and returns the parameters. */
export function match(pattern: string, path: string): Record<string, string> | undefined {
  const want = pattern.split("/");
  const got = path.replace(/(.)\/$/, "$1").split("/");
  if (want.length !== got.length) return undefined;
  const params: Record<string, string> = {};
  for (const [i, part] of want.entries()) {
    const value = got[i]!;
    if (part.startsWith(":") && value) params[part.slice(1)] = value;
    else if (part !== value) return undefined;
  }
  return params;
}

export function Link({
  onFollow = navigate,
  ...props
}: {
  href: string;
  class?: string;
  children: ComponentChildren;
  "aria-current"?: "page" | undefined;
  "aria-label"?: string;
  /** What to do instead of opening the address. */
  onFollow?: (href: string) => void;
}) {
  return (
    <a
      {...props}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onFollow(props.href);
      }}
    />
  );
}
