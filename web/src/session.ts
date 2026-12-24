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
  localStorage.removeItem(KEY);
}
