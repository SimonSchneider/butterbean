import { useEffect, useState } from "preact/hooks";
import { api, errorMessage, loginUrl, type InvitePreview } from "../api.ts";
import { openPlan } from "../plan.ts";
import { HttpError } from "../sync/syncer.ts";
import { navigate } from "../ui/router.tsx";
import { Screen } from "../ui/widgets.tsx";

export const usedUp = "This invitation was already used, or has expired. Ask for a new one.";

export function InvitedTo({ invite }: { invite: InvitePreview }) {
  return (
    <p>
      {invite.invitedBy} invited you to the {{ book: "recipe book", plan: "meal plan" }[invite.type] ?? invite.type} <strong>{invite.name}</strong>.
    </p>
  );
}

/** Where to go after joining something. */
export function joined(type: string, scope: string): string {
  if (type === "plan") openPlan(scope);
  return { list: `/lists/${scope}`, book: `/books/${scope}`, plan: "/plan" }[type] ?? "/households";
}

export function Invite(props: { token: string; onAccepted: () => void }) {
  const [invite, setInvite] = useState<InvitePreview>();
  const [error, setError] = useState<string>();
  const failed = (err: unknown) => {
    if (err instanceof HttpError && err.status === 401) location.href = loginUrl();
    else if (err instanceof HttpError && err.status === 404) setError(usedUp);
    else setError(errorMessage(err));
  };
  useEffect(() => void api.previewInvite(props.token).then(setInvite, failed), [props.token]);
  return (
    <Screen title="Invitation" back="/">
      {error && <p class="empty">{error}</p>}
      {invite && !error && (
        <div class="empty">
          <InvitedTo invite={invite} />
          <button
            type="button"
            class="primary wide"
            onClick={() =>
              void api.acceptInvite(props.token).then(() => {
                props.onAccepted();
                navigate(joined(invite.type, invite.scope), { replace: true });
              }, failed)
            }
          >
            Join {invite.name}
          </button>
        </div>
      )}
    </Screen>
  );
}
