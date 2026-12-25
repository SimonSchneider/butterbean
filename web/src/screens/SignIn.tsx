import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api, errorMessage, providerUrl, type InvitePreview, type SignInOptions } from "../api.ts";
import { canUsePasskeys, createPasskey, passkeyError, signInWithPasskey } from "../passkeys.ts";
import { HttpError } from "../sync/syncer.ts";
import { match } from "../ui/router.tsx";
import { InvitedTo, joined, usedUp } from "./Invite.tsx";

/** Only paths of this site, as the address may come from anyone. */
export function safeReturn(path: string | null): string {
  try {
    const url = new URL(path ?? "/", location.origin);
    if (url.origin === location.origin && url.pathname !== "/signin") return url.pathname + url.search;
  } catch {
    // not an address
  }
  return "/";
}

/** For people who aren't signed in. `asked` is when they chose to sign in, rather than just opened the app. */
export function SignIn(props: { returnTo: string; asked?: boolean; offline?: boolean }) {
  const { returnTo } = props;
  const [offline, setOffline] = useState(props.offline ?? false);
  const [options, setOptions] = useState<SignInOptions>();
  const [invite, setInvite] = useState<InvitePreview>();
  const [error, setError] = useState<string>();
  const token = match("/invite/:token", returnTo)?.["token"];

  useEffect(() => {
    if (offline) return;
    void (async () => {
      try {
        const got = await api.signInOptions();
        if (props.asked && got.provider && !got.passkeys) return location.replace(providerUrl(returnTo));
        if (got.passkeys && token) {
          await api.previewInviteToNewcomer(token).then(setInvite, (err) => {
            if (!(err instanceof HttpError && err.status === 404)) throw err;
            setError(usedUp);
          });
        }
        setOptions(got);
      } catch {
        setOffline(true);
      }
    })();
  }, []);

  if (offline) {
    return (
      <Welcome text="Butterbean can’t reach its server. You need a connection to sign in.">
        <button type="button" class="primary" onClick={() => location.reload()}>
          Try again
        </button>
      </Welcome>
    );
  }
  if (!options) return null;
  const provider = (label: string, primary: boolean) => (
    <a class={primary ? "button primary" : "button"} href={providerUrl(returnTo)}>
      {label}
    </a>
  );
  if (!options.passkeys) return <Welcome>{provider("Sign in", true)}</Welcome>;
  if (!canUsePasskeys()) {
    return (
      <Welcome text={options.provider ? undefined : "This browser can’t use passkeys. Open Butterbean in another one, or update this one."}>
        {options.provider && provider("Sign in", true)}
      </Welcome>
    );
  }
  const signIn = (primary: boolean) => (
    <Action label={options.provider ? "Sign in with a passkey" : "Sign in"} primary={primary} run={signInWithPasskey} then={() => location.assign(returnTo)} />
  );
  if (options.setup) {
    return (
      <Welcome text="Create the first account. You can invite others after that.">
        <NewAccount code action="Create account" create={(name, code) => createPasskey({ setup: code, name })} then={() => location.assign("/")} />
        {options.provider && provider("Sign in another way", false)}
      </Welcome>
    );
  }
  if (invite && token) {
    return (
      <Welcome text={<InvitedTo invite={invite} />}>
        <NewAccount action="Create account and join" create={(name) => createPasskey({ invite: token, name })} then={(made) => location.assign(joined(made.type ?? "", made.scope ?? ""))} />
        <p class="hint">Already have an account?</p>
        {signIn(false)}
        {options.provider && provider("Sign in another way", false)}
      </Welcome>
    );
  }
  return (
    <Welcome>
      {error && <p class="error">{error}</p>}
      {signIn(true)}
      {options.provider ? provider("Sign in another way", false) : <p class="hint">New here? Ask someone who uses this Butterbean for an invitation.</p>}
    </Welcome>
  );
}

/** Opened from a link that adds a passkey to an account. */
export function AddByLink({ token }: { token: string }) {
  const [name, setName] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(
    () =>
      void api.previewPasskeyLink(token).then(
        (l) => setName(l.name),
        (err) => setError(err instanceof HttpError && err.status === 404 ? "This link was already used, or has expired. Make a new one." : errorMessage(err)),
      ),
    [token],
  );
  if (error) {
    return (
      <Welcome text={error}>
        <a class="button" href="/">
          Go to Butterbean
        </a>
      </Welcome>
    );
  }
  if (!name) return null;
  return (
    <Welcome text={`Sign in to ${name}’s account on this device. It gets a passkey, so next time your face, finger or screen lock is enough.`}>
      {canUsePasskeys() ? <Action label="Add passkey" primary run={() => createPasskey({ link: token })} then={() => location.assign("/")} /> : <p class="error">This browser can’t use passkeys. Open the link in another one.</p>}
    </Welcome>
  );
}

function Welcome(props: { text?: ComponentChildren; children: ComponentChildren }) {
  const text = props.text ?? "Recipes, meal plans and shopping lists for your household.";
  return (
    <main class="welcome">
      <img src="/icon.svg" alt="" width="96" height="96" />
      <h1>Butterbean</h1>
      {typeof text === "string" ? <p>{text}</p> : text}
      {props.children}
    </main>
  );
}

function NewAccount<T>(props: { code?: boolean; action: string; create: (name: string, code: string) => Promise<T>; then: (result: T) => void }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      {props.code && (
        <label class="field">
          <span>Setup code, from the server’s settings</span>
          <input type="password" value={code} autocomplete="off" onInput={(e) => setCode(e.currentTarget.value)} />
        </label>
      )}
      <label class="field">
        <span>Your name, as others see it</span>
        <input value={name} maxLength={100} autocomplete="name" onInput={(e) => setName(e.currentTarget.value)} />
      </label>
      <Action label={props.action} primary submit disabled={!name.trim() || (props.code && !code)} run={() => props.create(name.trim(), code.trim())} then={props.then} />
      <p class="hint">There’s no password. You sign in with your face, finger or screen lock.</p>
    </form>
  );
}

/** A button for something that takes a while and may fail. */
function Action<T>(props: { label: string; primary?: boolean; submit?: boolean; disabled?: boolean | undefined; run: () => Promise<T>; then: (result: T) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async () => {
    setBusy(true);
    setError(undefined);
    try {
      props.then(await props.run());
    } catch (err) {
      setError(passkeyError(err));
      setBusy(false);
    }
  };
  return (
    <>
      <button type={props.submit ? "submit" : "button"} class={props.primary ? "primary" : ""} disabled={busy || props.disabled} onClick={() => void run()}>
        {props.label}
      </button>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
