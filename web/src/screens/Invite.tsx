import { useEffect, useState } from "preact/hooks";
import { api, errorMessage, loginUrl, type InvitePreview } from "../api.ts";
import { openPlan } from "../plan.ts";
import { HttpError } from "../sync/syncer.ts";
import { navigate } from "../ui/router.tsx";
import { Screen } from "../ui/widgets.tsx";

export function Invite(props: { token: string; onAccepted: () => void }) {
  const [invite, setInvite] = useState<InvitePreview>();
  const [error, setError] = useState<string>();
  const failed = (err: unknown) => {
    if (err instanceof HttpError && err.status === 401) location.href = loginUrl();
    else if (err instanceof HttpError && err.status === 404) setError("This invitation was already used, or has expired. Ask for a new one.");
    else setError(errorMessage(err));
  };
  useEffect(() => void api.previewInvite(props.token).then(setInvite, failed), [props.token]);
  return (
    <Screen title="Invitation" back="/">
      {error && <p class="empty">{error}</p>}
      {invite && !error && (
        <div class="empty">
          <p>
            {invite.invitedBy} invited you to the {{ book: "recipe book", plan: "meal plan" }[invite.type] ?? invite.type} <strong>{invite.name}</strong>.
          </p>
          <button
            type="button"
            class="primary wide"
            onClick={() =>
              void api.acceptInvite(props.token).then(() => {
                props.onAccepted();
                if (invite.type === "plan") openPlan(invite.scope);
                navigate({ list: `/lists/${invite.scope}`, book: `/books/${invite.scope}`, plan: "/plan" }[invite.type] ?? "/households", { replace: true });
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
