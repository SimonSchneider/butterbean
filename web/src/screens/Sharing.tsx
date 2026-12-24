import { useEffect, useState } from "preact/hooks";
import { api, errorMessage, type Sharing as SharingInfo } from "../api.ts";
import { categories, shops } from "../lists.ts";
import { maxLength } from "../schema.gen.ts";
import type { Role } from "../sync/protocol.ts";
import type { Row } from "../sync/store.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Link, navigate } from "../ui/router.tsx";
import { Confirm, count, Icon, NameField, Screen } from "../ui/widgets.tsx";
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
  // Switches people flipped, until the server's answer has come through.
  const [flipped, setFlipped] = useState<Record<string, boolean>>({});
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

  useEffect(() => setFlipped({}), [scope.households.join()]);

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

  const leave = async () => {
    setConfirming(undefined);
    try {
      await api.removeMember(root.id, user.id);
      navigate(home);
    } catch (err) {
      toast({ text: errorMessage(err) });
    }
  };

  const direct = info?.members.some((m) => m.id === user.id);
  const households = store.all("household").sort((a, b) => a.name.localeCompare(b.name));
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

      {!isHousehold && isOwner && households.length > 0 && (
        <>
          <h2>Households</h2>
          <ul class="rows">
            {households.map((h) => (
              <li key={h.id}>
                <label class="switch">
                  <span>Everyone in {h.name}</span>
                  <input
                    type="checkbox"
                    checked={flipped[h.id] ?? scope.households.includes(h.id)}
                    disabled={!info}
                    onChange={(e) => {
                      const on = e.currentTarget.checked;
                      setFlipped({ ...flipped, [h.id]: on });
                      const action = on ? api.shareWithHousehold(root.id, h.id, "editor") : api.unshareWithHousehold(root.id, h.id);
                      action.catch(() => setFlipped({}));
                      void change(action);
                    }}
                  />
                </label>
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
      {confirming === "leave" && (
        <Confirm
          title={`Leave ${root.name}?`}
          text="You need a new invitation to come back."
          action="Leave"
          onClose={() => setConfirming(undefined)}
          onConfirm={() => void leave()}
        />
      )}
    </Screen>
  );
}
