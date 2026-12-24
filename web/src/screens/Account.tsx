import { useState } from "preact/hooks";
import { errorMessage } from "../api.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Confirm, count, Screen } from "../ui/widgets.tsx";

export function Account() {
  const { user, status, signOut, toast } = useApp();
  const waiting = useStore().unsyncedCount;
  const [confirming, setConfirming] = useState(false);
  const leave = () => signOut().catch((err) => toast({ text: errorMessage(err) }));
  return (
    <Screen title="Account">
      <ul class="rows">
        <li>
          <span>
            {user.name}
            <small>{user.email}</small>
          </span>
        </li>
        <li>
          <span>Sync</span>
          <span class="hint">
            {waiting > 0
              ? `${count(waiting, "change")} waiting`
              : { synced: "Up to date", syncing: "Syncing…", offline: "Offline", signedOut: "Signed out" }[status]}
          </span>
        </li>
      </ul>
      <button type="button" class="wide" onClick={() => (waiting > 0 ? setConfirming(true) : void leave())}>
        Sign out
      </button>
      {confirming && (
        <Confirm
          title="Sign out now?"
          text={`${count(waiting, "change")} on this device didn’t reach the server yet and will be lost.`}
          action="Sign out anyway"
          onClose={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void leave();
          }}
        />
      )}
    </Screen>
  );
}
