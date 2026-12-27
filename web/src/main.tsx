import { render } from "preact";
import { api, type User } from "./api.ts";
import { App, openSession } from "./app.tsx";
import { AddByLink, SignIn } from "./screens/SignIn.tsx";
import { safeReturn, saveUser, savedUser, timersRun } from "./session.ts";
import { HttpError } from "./sync/syncer.ts";
import { match, restoreScroll } from "./ui/router.tsx";
import { followUpdates } from "./updates.ts";

const root = document.getElementById("app")!;

async function start(): Promise<void> {
  // These come before anyone's data is opened, as they may be for someone else.
  if (location.pathname === "/signin") return render(<SignIn returnTo={safeReturn(new URLSearchParams(location.search).get("return"), location.origin)} asked />, root);
  const link = match("/passkey/:token", location.pathname);
  if (link) return render(<AddByLink token={link["token"]!} />, root);

  let user = savedUser();
  if (user) {
    // Start right away, and catch up on a changed name for next time.
    const id = user.id;
    api.me().then((me) => me.id === id && saveUser(me), () => {});
  } else {
    user = await firstLogin();
    if (!user) return;
  }
  const session = await openSession(user);
  render(<App session={session} />, root);
  restoreScroll();
  followUpdates(async () => {
    try {
      await session.store.saved();
    } catch {
      return false;
    }
    // A message may offer to undo something, and only a tap lets a timer make a sound again.
    return !session.toasting && !timersRun();
  });
  void navigator.storage?.persist?.(); // ask the browser not to clear our data when space runs low
}

async function firstLogin(): Promise<User | undefined> {
  try {
    const user = await api.me();
    saveUser(user);
    return user;
  } catch (err) {
    const offline = !(err instanceof HttpError && err.status === 401);
    render(<SignIn returnTo={location.pathname + location.search} offline={offline} />, root);
    return undefined;
  }
}

if ("serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js");
}

start().catch((err) => {
  console.error(err);
  root.textContent = "Butterbean couldn’t open its data on this device. Check that your browser isn’t in private mode, then reload.";
});
