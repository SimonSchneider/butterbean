// The parts of the server's API that need a connection.
import type { Branch, BranchOffers } from "./offers/offers.ts";
import type { KnownPrices } from "./offers/regular.ts";
import type { Role, SyncRequest, SyncResponse } from "./sync/protocol.ts";
import { HttpError } from "./sync/syncer.ts";

export interface User {
  id: string;
  name: string;
  email: string;
}

/** How people can sign in on this server. */
export interface SignInOptions {
  provider: boolean;
  passkeys: boolean;
  /** Nobody has an account yet. */
  setup: boolean;
}

export interface Passkey {
  id: string;
  name: string;
  createdAt: number;
  usedAt: number;
}

/** A program that may read and change the user's recipes. */
export interface Agent {
  id: string;
  name: string;
  createdAt: number;
  usedAt: number;
}

/** Lets a program download everything the user can see. */
export interface BackupToken {
  id: string;
  createdAt: number;
  usedAt: number | null;
}

/** A program that asks for that. */
export interface AgentRequest {
  name: string;
  /** Where the answer goes. */
  host: string;
  /** It runs on this computer. */
  local: boolean;
  /** Where to go to say no. */
  deny: string;
  /** The name of who would allow it. */
  user: string;
}

/** Something for a passkey to sign. */
export interface Challenge {
  challenge: string;
  site: string;
  /** For a new passkey. */
  user?: User;
  known?: string[];
}

/** What entitles someone to a new passkey, unless they're signed in. */
export type Entitlement = { setup: string; name: string } | { invite: string; name: string } | { link: string } | Record<string, never>;

export interface Sharing {
  members: { id: string; name: string; role: Role }[];
  households: { id: string; name: string; role: Role }[];
  invites: { id: string; role: Role; expiresAt: number }[];
}

export interface InvitePreview {
  scope: string;
  type: string;
  name: string;
  role: Role;
  invitedBy: string;
}

/** A recipe as a website describes it. */
export interface WebRecipe {
  title: string;
  description: string;
  servings: string;
  prepMinutes: number;
  cookMinutes: number;
  ingredients: string[];
  steps: { text: string; heading: boolean }[];
  tags: string[];
  nutrition: string;
  sourceName: string;
  sourceUrl: string;
  photoUrl: string;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, signal: AbortSignal.timeout(30_000) };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { "Content-Type": "application/json" };
  }
  const res = await fetch(path, init);
  const text = await res.text();
  // A proxy in front of the server may answer with something else than JSON.
  const isJson = res.headers.get("Content-Type")?.startsWith("application/json") ?? false;
  const data = isJson ? JSON.parse(text) : undefined;
  if (!res.ok) throw new HttpError(res.status, data?.error ?? `${method} ${path}: ${res.status}`);
  if (res.status !== 204 && !isJson) throw new HttpError(502, `${method} ${path}: the answer isn't JSON`);
  return data as T;
}

/** Like call, for photos instead of JSON. */
async function callPhoto(method: string, path: string, body?: BodyInit, type?: string): Promise<Blob> {
  const res = await fetch(path, { method, signal: AbortSignal.timeout(60_000), body: body ?? null, ...(type && { headers: { "Content-Type": type } }) });
  if (!res.ok) throw new HttpError(res.status, `${method} ${path}: ${res.status}`);
  return res.blob();
}

const id = encodeURIComponent;

export const api = {
  me: () => call<User>("GET", "/api/me"),
  sync: (req: SyncRequest) => call<SyncResponse>("POST", "/api/sync", req),
  logout: () => call<void>("POST", "/auth/logout"),

  signInOptions: () => call<SignInOptions>("GET", "/auth/options"),
  signInChallenge: () => call<Challenge>("POST", "/auth/passkeys/signin/challenge"),
  signIn: (answer: unknown) => call<User>("POST", "/auth/passkeys/signin", answer),
  passkeyChallenge: (by: Entitlement) => call<Challenge>("POST", "/auth/passkeys/challenge", by),
  addPasskey: (answer: unknown) => call<{ user: User; scope?: string; type?: string }>("POST", "/auth/passkeys", answer),
  passkeys: () => call<Passkey[]>("GET", "/auth/passkeys"),
  removePasskey: (passkey: string) => call<void>("DELETE", `/auth/passkeys/${id(passkey)}`),
  createPasskeyLink: () => call<{ token: string }>("POST", "/auth/links"),
  previewPasskeyLink: (token: string) => call<{ name: string }>("GET", `/auth/links/${id(token)}`),
  /** Like previewInvite, for someone who isn't signed in. Only on servers with passkeys. */
  previewInviteToNewcomer: (token: string) => call<InvitePreview>("GET", `/auth/invites/${id(token)}`),

  backupTokens: () => call<BackupToken[]>("GET", "/api/backup/tokens"),
  createBackupToken: () => call<{ token: string }>("POST", "/api/backup/tokens"),
  removeBackupToken: (token: string) => call<void>("DELETE", `/api/backup/tokens/${id(token)}`),

  agents: () => call<Agent[]>("GET", "/api/agents"),
  removeAgent: (agent: string) => call<void>("DELETE", `/api/agents/${id(agent)}`),
  /** The query is that of the address where the agent sent the user. */
  agentRequest: (query: string) => call<AgentRequest>("GET", `/api/agents/request${query}`),
  allowAgent: (query: string) => call<{ redirect: string }>("POST", `/api/agents/request${query}`),

  sharing: (scope: string) => call<Sharing>("GET", `/api/scopes/${id(scope)}/sharing`),
  createInvite: (scope: string, role: Role) => call<{ token: string }>("POST", `/api/scopes/${id(scope)}/invites`, { role }),
  deleteInvite: (scope: string, invite: string) => call<void>("DELETE", `/api/scopes/${id(scope)}/invites/${id(invite)}`),
  setMemberRole: (scope: string, member: string, role: Role) =>
    call<void>("PUT", `/api/scopes/${id(scope)}/members/${id(member)}`, { role }),
  removeMember: (scope: string, member: string) => call<void>("DELETE", `/api/scopes/${id(scope)}/members/${id(member)}`),
  shareWithHousehold: (scope: string, household: string, role: Role) =>
    call<void>("PUT", `/api/scopes/${id(scope)}/households/${id(household)}`, { role }),
  unshareWithHousehold: (scope: string, household: string) =>
    call<void>("DELETE", `/api/scopes/${id(scope)}/households/${id(household)}`),

  importRecipe: (url: string) => call<WebRecipe>("POST", "/api/import", { url }),

  /** Refused with 404 for chains whose offers the server can't read. */
  branches: (chain: string) => call<Branch[]>("GET", `/api/chains/${id(chain)}/branches`),
  branchOffers: (chain: string, branch: string) => call<BranchOffers>("GET", `/api/chains/${id(chain)}/branches/${id(branch)}/offers`),
  prices: (names: string[]) => call<Record<string, KnownPrices>>("GET", `/api/prices?${new URLSearchParams(names.map((n) => ["name", n]))}`),
  getPhoto: (photo: string) => callPhoto("GET", `/api/photos/${id(photo)}`),
  putPhoto: async (photo: string, data: Blob) => void (await callPhoto("PUT", `/api/photos/${id(photo)}`, data, data.type)),
  importPhoto: (url: string) => callPhoto("POST", "/api/import/photo", JSON.stringify({ url }), "application/json"),

  previewInvite: (token: string) => call<InvitePreview>("GET", `/api/invites/${id(token)}`),
  acceptInvite: (token: string) => call<InvitePreview>("POST", `/api/invites/${id(token)}/accept`),
};

/** Explains a failed call to the user. */
export function errorMessage(err: unknown): string {
  if (err instanceof HttpError) {
    if (err.status === 401) return "Sign in again to do this.";
    if (err.status === 403) return "Only owners can do this.";
    if (err.status === 404) return "This no longer exists, or you no longer have access.";
    if (err.status === 409) return "There has to be at least one owner.";
    if (err.status === 422) return err.message; // written for the user
    return "Something went wrong on the server. Try again in a moment.";
  }
  return "This needs a connection to the server. Try again when you’re online.";
}

/** The screen where people sign in, in whichever way the server offers. */
export function loginUrl(returnTo = location.pathname + location.search): string {
  return `/signin?return=${encodeURIComponent(returnTo)}`;
}

/** Signs in through the login provider. */
export function providerUrl(returnTo: string): string {
  return `/auth/login?return=${encodeURIComponent(returnTo)}`;
}
