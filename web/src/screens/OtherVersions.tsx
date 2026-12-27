import { choices, dismiss, useOther, type Choice } from "../overwritten.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Icon } from "../ui/widgets.tsx";

/** What two people changed in different ways, for choosing the version that lost. */
export function OtherVersions(props: { scope: string; about?: string }) {
  const store = useStore();
  const { toast } = useApp();
  const found = choices(store, props.scope, props.about);
  if (found.length === 0 || !store.can("editor", props.scope)) return null;
  const choose = (c: Choice) => toast({ text: "Changed to the other version", action: { label: "Undo", run: useOther(store, c) } });
  return (
    <section class="other-versions" aria-label="Other versions">
      <h2>Changed in two places at once</h2>
      <ul>
        {found.map((c) => (
          <li key={c.row.id}>
            {c.label && <small>{c.label}</small>}
            <p>
              <span class="hint">Now:</span> {c.now === undefined ? "deleted" : c.now || "nothing"}
            </p>
            <p>
              <span class="hint">Other version:</span> {c.other}
            </p>
            <div>
              <button type="button" onClick={() => choose(c)}>
                {c.now === undefined ? "Bring it back" : "Use this instead"}
              </button>
              <button type="button" class="icon-button quiet" aria-label="Keep it as it is" onClick={() => dismiss(store, c)}>
                <Icon name="close" />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
