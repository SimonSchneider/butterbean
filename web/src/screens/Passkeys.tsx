import { useEffect, useState } from "preact/hooks";
import { api, errorMessage, type Passkey } from "../api.ts";
import { canUsePasskeys, createPasskey, passkeyError } from "../passkeys.ts";
import { useApp } from "../ui/context.tsx";
import { Confirm, CopyLink, Screen } from "../ui/widgets.tsx";

/** The user's passkeys, and ways to add another. */
export function Passkeys() {
  const { toast } = useApp();
  const [passkeys, setPasskeys] = useState<Passkey[]>();
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<string>();
  const [removing, setRemoving] = useState<Passkey>();
  const load = () => api.passkeys().then(setPasskeys, (err) => setError(errorMessage(err)));
  useEffect(() => void load(), []);

  const add = async () => {
    try {
      await createPasskey({});
      toast({ text: "Passkey added" });
      await load();
    } catch (err) {
      toast({ text: passkeyError(err) });
    }
  };
  const makeLink = async () => {
    try {
      const { token } = await api.createPasskeyLink();
      setLink(`${location.origin}/passkey/${token}`);
    } catch (err) {
      toast({ text: errorMessage(err) });
    }
  };
  const remove = async (passkey: Passkey) => {
    setRemoving(undefined);
    try {
      await api.removePasskey(passkey.id);
      await load();
    } catch (err) {
      toast({ text: errorMessage(err) });
    }
  };
  const date = (ms: number) => new Date(ms).toLocaleDateString();
  return (
    <Screen title="Passkeys" back="/account">
      <p class="hint lead">A passkey lets you sign in with your face, finger or screen lock. Apple, Google and password managers usually copy it to your other devices.</p>
      {error && <p class="hint">{error}</p>}
      {passkeys?.length === 0 && <p class="empty">No passkeys yet</p>}
      <ul class="rows">
        {passkeys?.map((p) => (
          <li key={p.id}>
            <span>
              {p.name}
              <small>
                Added {date(p.createdAt)}, last used {date(p.usedAt)}
              </small>
            </span>
            <button type="button" aria-label={`Remove ${p.name}`} onClick={() => setRemoving(p)}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      {canUsePasskeys() && (
        <button type="button" class="primary wide" disabled={!passkeys} onClick={() => void add()}>
          Add a passkey on this device
        </button>
      )}
      <button type="button" class="wide below" disabled={!passkeys} onClick={() => void makeLink()}>
        Sign in on another device
      </button>
      {link && <CopyLink label="Passkey link" text="Open this link on your other device within 10 minutes. It works once. Anyone who opens it gets into your account, so don’t share it." url={link} />}
      {removing && (
        <Confirm
          title={`Remove ${removing.name}?`}
          text="Every device that signed in with this passkey is signed out, which may include this one."
          action="Remove"
          onClose={() => setRemoving(undefined)}
          onConfirm={() => void remove(removing)}
        />
      )}
    </Screen>
  );
}
