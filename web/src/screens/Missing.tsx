import { useApp } from "../ui/context.tsx";
import { Screen } from "../ui/widgets.tsx";

/** Shown for things that were deleted, unshared, or haven't synced yet. */
export function Missing(props: { what: string; back: string }) {
  const { status } = useApp();
  return (
    <Screen title="Not here" back={props.back}>
      <p class="empty">{status === "syncing" ? "Looking for it…" : `This ${props.what} was deleted, or isn’t shared with you.`}</p>
    </Screen>
  );
}
