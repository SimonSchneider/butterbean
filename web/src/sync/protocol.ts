// The sync protocol, matching internal/store/sync.go.

export type Json = string | number | boolean | null;
export type Fields = Record<string, Json>;
export type Role = "viewer" | "editor" | "owner";

/** One edit: some fields of one entity. The stamp doubles as the edit's id. */
export interface Op {
  type: string;
  id: string;
  scope: string;
  fields: Fields;
  stamp: string;
  /** What the user started from, for fields where edits can be combined. */
  was?: Fields;
  /** What was added to a quantity or taken away from it. */
  add?: Fields;
  take?: Fields;
  create?: boolean;
  household?: string;
}

/** The merged state of an entity as the server knows it. */
export interface Entity {
  id: string;
  type: string;
  scope: string;
  fields: Fields;
  stamps: Record<string, string>;
}

/** The user's view of a scope, the unit of sharing. */
export interface Scope {
  id: string;
  type: string;
  role: Role;
  /** How many people have access. */
  members: number;
  /** Which of the user's households it is shared with. */
  households: string[];
  /** Opaque server checkpoint. Only send it back for this scope. */
  cursor: number;
}

export interface SyncRequest {
  user: string;
  device: string;
  ops: Op[];
  cursors: Record<string, number>;
}

export type Rejection = "" | "invalid" | "forbidden" | "conflict";

export interface SyncResponse {
  results: Rejection[];
  scopes: (Scope & { reset: boolean })[];
  changes: Entity[];
  more: boolean;
  now: number;
}
