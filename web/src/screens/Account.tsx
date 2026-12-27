import { useEffect, useState } from "preact/hooks";
import { api, errorMessage } from "../api.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { useWaitingPhotos } from "../ui/photo.tsx";
import { Link } from "../ui/router.tsx";
import { Confirm, count, Icon, Screen } from "../ui/widgets.tsx";
import { AtHome } from "./AtHome.tsx";

export function Account() {
  const { user, status, signOut, toast } = useApp();
  const waiting = useStore().unsyncedCount;
  const photos = useWaitingPhotos();
  const [confirming, setConfirming] = useState(false);
  const [atHome, setAtHome] = useState(false);
  const [passkeys, setPasskeys] = useState(false);
  useEffect(() => void api.signInOptions().then((o) => setPasskeys(o.passkeys), () => {}), []);
  const leave = () => signOut().catch((err) => toast({ text: errorMessage(err) }));
  return (
    <Screen title="Account">
      <ul class="rows">
        <li>
          <span>
            {user.name}
            {user.email && <small>{user.email}</small>}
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
        <li>
          <button type="button" class="row-link" onClick={() => setAtHome(true)}>
            <span>
              What’s at home
              <small>Staples you needn’t buy, and things to use up</small>
            </span>
            <Icon name="next" />
          </button>
        </li>
        <li>
          <Link href="/account/ingredients" class="row-link">
            <span>
              Skipped and replaced ingredients
              <small>What you always leave out or swap in recipes</small>
            </span>
            <Icon name="next" />
          </Link>
        </li>
        <li>
          <Link href="/account/move" class="row-link">
            <span>
              Export and import
              <small>Take a household to another Butterbean, recipes and all</small>
            </span>
            <Icon name="next" />
          </Link>
        </li>
        <li>
          <Link href="/account/assistants" class="row-link">
            <span>
              AI assistants
              <small>Let one tidy up your recipes</small>
            </span>
            <Icon name="next" />
          </Link>
        </li>
        {passkeys && (
          <li>
            <Link href="/account/passkeys" class="row-link">
              <span>
                Passkeys
                <small>Sign in on other devices, or remove a lost one</small>
              </span>
              <Icon name="next" />
            </Link>
          </li>
        )}
        {photos > 0 && (
          <li>
            <span>Photos</span>
            <span class="hint">{count(photos, "photo")} waiting</span>
          </li>
        )}
      </ul>
      <button type="button" class="wide" onClick={() => (waiting + photos > 0 ? setConfirming(true) : void leave())}>
        Sign out
      </button>
      {atHome && <AtHome always onClose={() => setAtHome(false)} />}
      {confirming && (
        <Confirm
          title="Sign out now?"
          text={`${[waiting > 0 && count(waiting, "change"), photos > 0 && count(photos, "photo")].filter(Boolean).join(" and ")} on this device didn’t reach the server yet and will be lost.`}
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
