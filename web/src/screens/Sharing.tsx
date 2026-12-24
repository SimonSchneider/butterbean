import { useEffect, useState } from "preact/hooks";
import { api, errorMessage, type Sharing as SharingInfo } from "../api.ts";
import { categories, shops } from "../lists.ts";
import { maxLength } from "../schema.gen.ts";
import type { Role } from "../sync/protocol.ts";
import type { Row, Store } from "../sync/store.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Link, navigate } from "../ui/router.tsx";
import { Confirm, count, Icon, NameField, Screen, Sheet } from "../ui/widgets.tsx";
import { Missing } from "./Missing.tsx";

const roleNames: Record<Role, string> = { viewer: "Can view", editor: "Can edit", owner: "Owner" };

/** Settings and access of any root entity. */
export function Sharing(props: { id: string }) {
  const store = useStore();
  const root = store.get("list", props.id) ?? store.get("book", props.id) ?? store.get("plan", props.id) ?? store.get("household", props.id);
  if (!root) return <Missing what="page" back="/" />;
  return <SharingOf key={root.id} root={root} />;
}

function SharingOf({ root }: { root: Row<"list"> | Row<"book"> | Row<"plan"> | Row<"household"> }) {
  const store = useStore();
  const { user, toast, status } = useApp();
  const [info, setInfo] = useState<SharingInfo>();
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<string>();
  const [confirming, setConfirming] = useState<"delete" | "leave">();

  const isHousehold = root.type === "household";
  const { noun, back, home } = {
    household: { noun: "household", back: "/households", home: "/households" },
    list: { noun: "list", back: `/lists/${root.id}`, home: "/" },
    book: { noun: "recipe book", back: `/books/${root.id}`, home: "/recipes" },
    plan: { noun: "meal plan", back: "/plan", home: "/plan" },
  }[root.type];
  const isOwner = store.can("owner", root.id);
  const scope = store.scope(root.id)!;

  const load = () =>
    api.sharing(root.id).then(
      (i) => {
        setInfo(i);
        setError(undefined);
      },
      (err) => setError(errorMessage(err)),
    );
  // The cursor moves with every sync, so this follows changes made elsewhere.
  // A cursor of 0 means the server hasn't heard of this scope yet.
  useEffect(() => {
    if (scope.cursor > 0) void load();
    else if (status === "offline" || status === "signedOut") setError(errorMessage(undefined));
  }, [scope.cursor, scope.members, scope.households.join(), scope.role, status]);

  const change = (action: Promise<unknown>) => action.then(load, (err) => toast({ text: errorMessage(err) }));

  const invite = async () => {
    try {
      const { token } = await api.createInvite(root.id, "editor");
      const url = `${location.origin}/invite/${token}`;
      setLink(url);
      void load();
      if ("share" in navigator) await navigator.share({ title: `Join ${root.name} on Butterbean`, url }).catch(() => {});
    } catch (err) {
      toast({ text: errorMessage(err) });
    }
  };

  /** Leaves, and first takes these away from the household. If that fails, the user is still in it. */
  const leave = async (unshare: { id: string }[] = []) => {
    setConfirming(undefined);
    try {
      for (const { id } of unshare) await api.unshareWithHousehold(id, root.id);
      await api.removeMember(root.id, user.id);
      navigate(home);
    } catch (err) {
      toast({ text: errorMessage(err) });
    }
  };

  /** What the household would keep using, or lose, if the user left it. */
  const lent = isHousehold ? sharedByMe(store, root.id) : [];
  const direct = info?.members.some((m) => m.id === user.id);
  const mine = store.all("household").sort((a, b) => a.name.localeCompare(b.name));
  // Also those the user isn't in, or has left: they have access all the same.
  const others = info?.households.filter((h) => !mine.some((m) => m.id === h.id)) ?? [];
  return (
    <Screen title={root.name} back={back}>
      <NameField
        label="Name"
        value={root.name}
        maxLength={maxLength[root.type].name}
        disabled={!store.can("editor", root.id)}
        onSave={(name) => store.update(root as Row<"list">, { name })}
      />

      {root.type === "list" && (
        <ul class="rows">
          <li>
            <Link href={`/lists/${root.id}/stores`} class="row-link">
              <span>
                Stores
                <small>
                  {shops(store, root.id)
                    .map((s) => s.name)
                    .join(", ") || "None yet"}
                </small>
              </span>
              <Icon name="next" />
            </Link>
          </li>
          <li>
            <Link href={`/lists/${root.id}/categories`} class="row-link">
              <span>
                Categories
                <small>{count(categories(store, root.id).length, "section")} in the order you choose</small>
              </span>
              <Icon name="next" />
            </Link>
          </li>
        </ul>
      )}

      <h2>People</h2>
      {error && <p class="hint">{error}</p>}
      <ul class="rows">
        {info?.members.map((m) => (
          <li key={m.id}>
            <span>
              {m.name}
              {m.id === user.id && " (you)"}
            </span>
            {isOwner && m.id !== user.id ? (
              <select
                aria-label={`Access for ${m.name}`}
                value={m.role}
                onChange={(e) => {
                  const value = e.currentTarget.value as Role | "remove";
                  void change(value === "remove" ? api.removeMember(root.id, m.id) : api.setMemberRole(root.id, m.id, value));
                }}
              >
                {(Object.keys(roleNames) as Role[]).map((r) => (
                  <option key={r} value={r}>
                    {roleNames[r]}
                  </option>
                ))}
                <option value="remove">Remove</option>
              </select>
            ) : (
              <span class="hint">{roleNames[m.role]}</span>
            )}
          </li>
        ))}
        {info?.invites.map((i) => (
          <li key={i.id}>
            <span>
              Unused invitation
              <small>Works until {new Date(i.expiresAt).toLocaleDateString()}</small>
            </span>
            <button type="button" onClick={() => void change(api.deleteInvite(root.id, i.id))}>
              Cancel
            </button>
          </li>
        ))}
      </ul>
      {isOwner && (
        <button type="button" class="primary wide" disabled={!info} onClick={() => void invite()}>
          Invite someone
        </button>
      )}
      {link && (
        <label class="field">
          <span>Send this link to one person. It works once, for a week.</span>
          <input readOnly value={link} aria-label="Invitation link" onFocus={(e) => e.currentTarget.select()} />
          <button
            type="button"
            onClick={() =>
              navigator.clipboard.writeText(link).then(
                () => toast({ text: "Link copied" }),
                () => toast({ text: "Couldn’t copy. Select the link instead." }),
              )
            }
          >
            Copy link
          </button>
        </label>
      )}

      {isHousehold && <SharedWith household={root.id} disabled={!info} />}

      {!isHousehold && isOwner && mine.length + others.length > 0 && (
        <>
          <h2>Households</h2>
          <ul class="rows">
            {mine.map((h) => (
              <ShareSwitch key={h.id} name={`Everyone in ${h.name}`} scope={root.id} household={h.id} on={scope.households.includes(h.id)} disabled={!info} onChanged={load} />
            ))}
            {others.map((h) => (
              <ShareSwitch key={h.id} name={`Everyone in ${h.name}`} hint="You aren’t in this household" scope={root.id} household={h.id} on={true} disabled={false} onChanged={load} />
            ))}
          </ul>
        </>
      )}
      {!isHousehold && !isOwner && info && info.households.length > 0 && (
        <>
          <h2>Households</h2>
          <ul class="rows">
            {info.households.map((h) => (
              <li key={h.id}>
                <span>Everyone in {h.name}</span>
                <span class="hint">{roleNames[h.role]}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <div class="danger-zone">
        {direct && info!.members.length > 1 && (
          <button type="button" class="wide" onClick={() => setConfirming("leave")}>
            Leave this {noun}
          </button>
        )}
        {isOwner && (
          <button type="button" class="danger wide" onClick={() => setConfirming("delete")}>
            Delete this {noun}
          </button>
        )}
      </div>
      {confirming === "delete" && (
        <Confirm
          title={`Delete ${root.name}?`}
          text={
            isHousehold
              ? "Its members lose access to everything shared with the household. This can’t be undone."
              : root.type === "book"
                ? "The book and all its recipes disappear for everyone who uses it. This can’t be undone."
                : root.type === "plan"
                  ? "The calendar, the queue and the record of what you cooked disappear for everyone who uses it. This can’t be undone."
                  : "It disappears for everyone who uses it. This can’t be undone."
          }
          action="Delete"
          onClose={() => setConfirming(undefined)}
          onConfirm={() => {
            store.remove(root);
            navigate(home);
          }}
        />
      )}
      {confirming === "leave" && lent.length === 0 && (
        <Confirm
          title={`Leave ${root.name}?`}
          text="You need a new invitation to come back."
          action="Leave"
          onClose={() => setConfirming(undefined)}
          onConfirm={() => void leave()}
        />
      )}
      {confirming === "leave" && lent.length > 0 && (
        <Sheet title={`Leave ${root.name}?`} onClose={() => setConfirming(undefined)}>
          <p>You need a new invitation to come back. The household uses these things of yours:</p>
          <ul class="rows">
            {lent.map((e) => (
              <li key={e.id}>
                <span>
                  {e.name}
                  <small>{kinds[e.type]}</small>
                </span>
              </li>
            ))}
          </ul>
          <div class="choices leaving">
            <button type="button" class="wide" onClick={() => void leave()}>
              Leave and keep sharing them
            </button>
            <button type="button" class="wide" onClick={() => void leave(lent)}>
              Leave and stop sharing them
            </button>
            <button type="button" class="wide" onClick={() => setConfirming(undefined)}>
              Cancel
            </button>
          </div>
        </Sheet>
      )}
    </Screen>
  );
}

/** Gives a household access to something, or takes it away. */
function ShareSwitch(props: { name: string; hint?: string; scope: string; household: string; on: boolean; disabled: boolean; onChanged?: () => Promise<unknown> }) {
  const { toast } = useApp();
  const { scope, household, on } = props;
  // What people flipped it to, until the server's answer has come through.
  const [flipped, setFlipped] = useState<boolean>();
  useEffect(() => setFlipped(undefined), [on]);
  const flip = async (to: boolean) => {
    setFlipped(to);
    try {
      await (to ? api.shareWithHousehold(scope, household, "editor") : api.unshareWithHousehold(scope, household));
      await props.onChanged?.();
    } catch (err) {
      setFlipped(undefined);
      toast({ text: errorMessage(err) });
    }
  };
  return (
    <li>
      <label class="switch">
        <span>
          {props.name}
          {props.hint && <small>{props.hint}</small>}
        </span>
        <input type="checkbox" checked={flipped ?? on} disabled={props.disabled} onChange={(e) => void flip(e.currentTarget.checked)} />
      </label>
    </li>
  );
}

const kinds = { list: "Shopping list", book: "Recipe book", plan: "Meal plan" } as const;
const everything = (store: Store) =>
  (Object.keys(kinds) as (keyof typeof kinds)[]).flatMap((type) => store.all(type).sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)));
const isShared = (store: Store, scope: string, household: string) => store.scope(scope)?.households.includes(household) ?? false;
const sharedByMe = (store: Store, household: string) => everything(store).filter((e) => store.can("owner", e.id) && isShared(store, e.id, household));

/** What a household can use, and what the user could let it use. */
function SharedWith(props: { household: string; disabled: boolean }) {
  const store = useStore();
  const rows = everything(store).filter((e) => store.can("owner", e.id) || isShared(store, e.id, props.household));
  if (rows.length === 0) return null;
  return (
    <>
      <h2>What everyone here can use</h2>
      <ul class="rows">
        {rows.map((e) =>
          store.can("owner", e.id) ? (
            <ShareSwitch
              key={e.id}
              name={e.name}
              hint={kinds[e.type]}
              scope={e.id}
              household={props.household}
              on={isShared(store, e.id, props.household)}
              // The server has to know about it first.
              disabled={props.disabled || store.scope(e.id)?.cursor === 0}
            />
          ) : (
            <li key={e.id}>
              <span>
                {e.name}
                <small>{kinds[e.type]}</small>
              </span>
              <span class="hint">Shared</span>
            </li>
          ),
        )}
      </ul>
    </>
  );
}
