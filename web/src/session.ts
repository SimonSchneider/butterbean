import type { User } from "./api.ts";

// Who last signed in on this device. It says which on-device database to open,
// so the app can start without asking the server.
const KEY = "butterbean.user";

export function savedUser(): User | undefined {
  try {
    const user = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return typeof user?.id === "string" ? user : undefined;
  } catch {
    return undefined;
  }
}

export function saveUser(user: User): void {
  localStorage.setItem(KEY, JSON.stringify(user));
}

export function forgetUser(): void {
  for (const key of Object.keys(localStorage)) if (key === KEY || key.startsWith(SHOP)) localStorage.removeItem(key);
}

// Which shop a list was last filtered by. That depends on where this device
// is, so it isn't synced.
const SHOP = "butterbean.shop.";

export function savedShop(list: string): string | undefined {
  return localStorage.getItem(SHOP + list) ?? undefined;
}

export function saveShop(list: string, shop: string | undefined): void {
  if (shop) localStorage.setItem(SHOP + list, shop);
  else localStorage.removeItem(SHOP + list);
}

/** Where to go after signing in. Only paths of this site, as the address may come from anyone. */
export function safeReturn(path: string | null, origin: string): string {
  try {
    const url = new URL(path ?? "/", origin);
    // "/.//evil.example" is a path here, but becomes "//evil.example", which isn't.
    if (url.origin === origin && !url.pathname.startsWith("//") && url.pathname !== "/signin") return url.pathname + url.search;
  } catch {
    // not an address
  }
  return "/";
}
