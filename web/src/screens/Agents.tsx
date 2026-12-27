import { useEffect, useState } from "preact/hooks";
import { api, errorMessage, loginUrl, type Agent, type AgentRequest } from "../api.ts";
import { HttpError } from "../sync/syncer.ts";
import { useApp } from "../ui/context.tsx";
import { Confirm, CopyLink, Screen } from "../ui/widgets.tsx";

/** The AI assistants that can get to the user's recipes, and how to connect one. */
export function Agents() {
  const { toast } = useApp();
  const [agents, setAgents] = useState<Agent[]>();
  const [error, setError] = useState<string>();
  const [removing, setRemoving] = useState<Agent>();
  const load = () => api.agents().then(setAgents, (err) => setError(errorMessage(err)));
  useEffect(() => void load(), []);
  const remove = async (agent: Agent) => {
    setRemoving(undefined);
    try {
      await api.removeAgent(agent.id);
      await load();
    } catch (err) {
      toast({ text: errorMessage(err) });
    }
  };
  const date = (ms: number) => new Date(ms).toLocaleDateString();
  return (
    <Screen title="AI assistants" back="/account">
      <p class="hint lead">Let an assistant such as Claude tidy up your recipes: correct them, tag them, and write down how to prepare each ingredient.</p>
      <CopyLink label="Address for assistants" text="Add this address in the assistant, as a custom connector or MCP server. It then sends you back here to allow it." url={`${location.origin}/mcp`} />
      <p class="hint">What it changes can’t be undone here. Make an export first if it’s going through many recipes.</p>
      {error && <p class="hint">{error}</p>}
      {agents && agents.length > 0 && (
        <>
          <h2>Connected</h2>
          <ul class="rows" aria-label="Connected assistants">
            {agents.map((a) => (
              <li key={a.id}>
                <span>
                  {a.name}
                  <small>
                    Added {date(a.createdAt)}, last used {date(a.usedAt)}
                  </small>
                </span>
                <button type="button" aria-label={`Remove ${a.name}`} onClick={() => setRemoving(a)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {removing && (
        <Confirm
          title={`Remove ${removing.name}?`}
          text="It can’t read or change your recipes anymore. What it changed stays."
          action="Remove"
          onClose={() => setRemoving(undefined)}
          onConfirm={() => void remove(removing)}
        />
      )}
    </Screen>
  );
}

/** Where an assistant sends people to ask for access. */
export function Connect() {
  const query = location.search;
  const [asked, setAsked] = useState<AgentRequest>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const failed = (err: unknown) => {
    if (err instanceof HttpError && err.status === 401) location.href = loginUrl();
    else setError(err instanceof HttpError && err.status === 400 ? "This request isn’t valid. Try to connect again from the assistant." : errorMessage(err));
    setBusy(false);
  };
  useEffect(() => void api.agentRequest(query).then(setAsked, failed), []);
  return (
    <Screen title="Connect an assistant" back="/account/assistants">
      {error && <p class="empty">{error}</p>}
      {asked && !error && (
        <div class="empty">
          <p>
            <strong>{asked.name}</strong> wants to use Butterbean as {asked.user}.
          </p>
          <p>It can read your recipes and change any you can edit, including recipes in shared books.</p>
          <p>It can see the names and IDs of households you can edit, custom category names from your lists and ingredient category choices. It can change those choices for the whole household.</p>
          <p class="hint">
            {asked.local ? "It’s a program on this computer. " : `Your answer goes to ${asked.host}. `}
            Only allow it if you just asked for this yourself. You can remove it under Account.
          </p>
          <button
            type="button"
            class="primary wide"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void api.allowAgent(query).then(({ redirect }) => location.assign(redirect), failed);
            }}
          >
            Allow
          </button>
          <button type="button" class="wide below" disabled={busy} onClick={() => location.assign(asked.deny)}>
            Don’t allow
          </button>
        </div>
      )}
    </Screen>
  );
}
