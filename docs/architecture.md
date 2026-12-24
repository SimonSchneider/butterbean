# Architecture

```
cmd/butterbean      the application
cmd/devoidc         login provider for development and browser tests
cmd/genschema       writes web/src/schema.gen.ts
internal/schema     every synced entity type, declared once
internal/store      SQLite: users, sessions, sharing, sync
internal/auth       OIDC sign-in and session cookies
internal/server     HTTP API, live updates, static files
web/src/sync        on-device database, merging, talking to the server
web/src/screens     one file per screen
e2e                 browser tests
testdata            merge cases that the Go and TypeScript code must agree on
```

## Entities and scopes

All synced data consists of **entities**: an id, a type, and fields with simple values. The server stores them in one table, with the fields as JSON, so a new type needs no migration.

Every entity belongs to one **scope**, the unit of sharing. A scope is created by its **root entity** and has the same id. A list is a root entity, and its items are in its scope. Entities never move to another scope: to move something, create a copy and delete the original.

A **grant** gives a user, or everyone in a household, a role in a scope:

| Role | May |
| --- | --- |
| viewer | read |
| editor | read and write, including the root entity's fields |
| owner | also share and delete the scope |

A household is a scope too, and is the place for things its members share outside any one list. Through a household, nobody gets a higher role than they have in the household itself. Households can't be members of households. The SQL view `access` in [001_initial.sql](../internal/store/migrations/001_initial.sql) is the one definition of who can see what.

A scope always keeps at least one user as an owner. Deleting a scope can't be undone.

## Sync

There is one endpoint, `POST /api/sync`. The device sends its edits and a cursor per scope. The answer has:

- a result for every edit: accepted, or why it was rejected
- all scopes the user can see now
- the entities in those scopes that changed since the cursors

**Merging.** Each edit carries a stamp: time, counter and device id, in a form that sorts as text. The server remembers the stamp of every field and keeps the value with the greatest one. So the order in which edits arrive doesn't matter, and sending one twice is harmless. Devices correct their clocks by the server's time, and the server brings back stamps from more than a minute in the future. Deleting is a write to the field `deleted`.

**Revoking access.** A device deletes everything in scopes that the answer doesn't mention. Getting access (again) starts with an empty cursor, which fetches the whole scope.

**On the device.** [store.ts](../web/src/sync/store.ts) keeps what the server confirmed apart from the outbox of edits it hasn't. Screens see the outbox merged onto the confirmed state. Edits therefore show immediately, and undo themselves if the server rejects them.

**Live updates.** `GET /api/events` is a server-sent event stream that only says "sync now". It never carries data, so access is checked in one place. When several tabs are open, one visible tab syncs, and the others follow through the shared database.

**Order of changes.** Every change to an entity takes the next number of one counter. Transactions take SQLite's write lock at the start, so numbers become visible in order and a cursor can't skip any.

## Signing in

The OIDC provider is only involved in signing in. After that the device has Butterbean's own session cookie, valid for 90 days by default. The app opens with the on-device data without asking the server at all. If the session has ended, the app keeps working and holds on to edits until the user signs in again.

Each user has a separate on-device database. The device names its user in every sync, and the server refuses if the session is someone else's, so edits can't end up in the wrong account.

## Online-only features

Imports, scraping and sharing are ordinary JSON endpoints, called through [api.ts](../web/src/api.ts). If the result should be available offline, write it as entities. When the server itself changes entities, it has to go through the store's merging with a stamp from its own clock, and then notify the users concerned, as `Sync` does. Nothing needs this yet.

## The app shell

[sw.ts](../web/src/sw.ts) caches the app's own files, never data. A new version is fetched in the background and used the next time the app opens.
