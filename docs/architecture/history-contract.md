# Generic history contract

This document defines the data boundary for the future workspace history coordinator.
It is a contract, not an implementation: the current notes API and note-specific
`Action` model remain unchanged until the engine and migration are separately built
and verified.

## Design boundary

Domains own the meaning of commands. A registered domain handler validates a
forward-intent payload, authorizes its target, reads the current domain state, and
plans a human-readable summary plus three declarative patch recipes:

- `apply`: make the requested change.
- `undo`: reverse that change according to the domain's compatibility semantics.
- `redo`: reapply it.

The generic coordinator does not branch on command names. It validates contract
versions, checks workspace ownership and revision, checks patch preconditions,
applies the selected recipe to a domain state adapter, sequences and appends the
event, advances history state, and records the idempotency result atomically.
It treats recipe patches as data and has no `undoMoveCard` or `undoCreateNote`
functions. Domain handlers never receive arbitrary client-supplied patches.

Recipes describe a state-transition cycle. If `apply` moves state `S0 -> S1`,
`undo` must be applicable to `S1` and move it to `S2`; `redo` must be applicable
to `S2` and restore `S1`. For ordinary reversible commands, `S2` is `S0`. These
relationships are semantic preconditions checked by the future engine when it
applies and tests recipe sequences; JSON schema validation can validate shape but
cannot prove that arbitrary domain patches compose correctly.

Three recipes are deliberate: undoing creation of an existing note currently
moves that note to Trash, rather than physically removing it. Its declarative
cycle is: `apply` creates an active resource; `undo` changes `deletedAt` from
`null` to a timestamp while retaining that resource; `redo` changes the timestamp
back to `null`. Thus redo restores the post-create active state, while undo keeps
the current Trash behavior, without note-specific branches in the coordinator.

## JSON, targets, and patches

Contract values are finite JSON primitives, arrays, and plain objects. The v1
schemas cap string values at 10,000 characters, arrays at 1,000 entries, nesting
at 12 levels, each JSON value at 5,000 nodes, object keys at 1,000 total, and
encoded JSON at 64 KiB. Command payloads additionally allow at most 64 top-level
keys and 64 KiB total encoded size. These are contract defaults and may only be
changed with a versioned compatibility review.
Functions, undefined, dates, buffers, non-finite numbers, and cyclic values are
not contract values. Timestamps are ISO-8601 UTC strings.

A patch targets a resource by `{ type, id }`. A `scope: "resource"` patch has no
property path and creates or removes the whole resource using before/after
presence and value. A `scope: "property"` patch adds a non-empty property path.
A segment is a bounded ordinary property name: prototype-sensitive
names (`__proto__`, `prototype`, `constructor`), Mongo-style `$` prefixes,
slashes, dots, empty segments, and control characters are forbidden. Arrays are
replaced as whole JSON values; numeric index paths are not supported. Domain
adapters map the typed resource reference and path to their storage representation;
paths are never passed to MongoDB as operators.

Each patch has `before` and `after` states shaped as `{ present, value? }`.
`present: false` means the property must be absent and `value` must be omitted.
`present: true` means it exists and `value` is required; its value may be JSON
`null`. This makes absence distinct from explicit null. At application time the
adapter must compare the actual presence and value with `before` before writing
`after`. A mismatch is a conflict, not a best-effort overwrite.

Patch order is significant. A recipe's inverse, if needed for diagnostics or
validation, is constructed by reversing patch order and swapping `before` and
`after`. Normal undo/redo uses the explicitly registered `undo` and `redo`
recipes, so compatibility behavior can be declarative and data-driven.
Duplicate writes to the same target path in one recipe are rejected; handlers
must produce one unambiguous change per path.

## Client command and registration

A client command request contains:

```json
{
  "contractVersion": 1,
  "command": { "domain": "board", "type": "card.move", "version": 1 },
  "workspaceId": "workspace-id",
  "expectedRevision": 12,
  "idempotencyKey": "client-generated-unique-key",
  "payload": {
    "cardId": "card-id",
    "fromColumnId": "backlog",
    "toColumnId": "doing",
    "beforeCardId": null
  }
}
```

`payload` is strict JSON data. It expresses intent only; it cannot contain a patch,
owner ID, sequence, revision override, or persistence operator. The server resolves
the registry entry by exact `(domain, type, version)`. Each registration supplies
a payload validator and a planning function. In conceptual terms:

```js
registry.register({
  domain: 'board',
  type: 'card.move',
  version: 1,
  validatePayload,
  async plan({ workspace, actor, payload, state }) {
    // Domain-specific validation and authorization.
    // Return summary and apply/undo/redo patch recipes; do not persist.
  },
});
```

This interface is illustrative only; registration code is not added in this phase.
The history core consumes a common plan shape and must not inspect command names.
Handlers must validate referenced resources belong to the requested workspace and
actor; authorization is checked again by the coordinator/repository boundary.

## Event envelopes

All persisted events are append-only and workspace-scoped. A command event has
`eventVersion: 1`, `workspaceId`, monotonically increasing `sequence`, `actorId`,
`createdAt`, `revisionBefore`, `revisionAfter`, the versioned command identity,
target references, a bounded display summary, and the complete server-produced
`apply`, `undo`, and `redo` recipes. Revision advances exactly once per committed
command. Sequence and revision are workspace-local and do not imply wall-clock
ordering across workspaces.

Undo and redo append transition events; they do not mutate or delete the original
command event. A transition records `kind: "undo" | "redo"`, its `targetEventId`,
its own idempotency key, the same workspace and actor metadata, sequence,
timestamp, revision boundary, and the recipe actually applied. The target must be
an applicable command on the relevant stack. Timeline history therefore remains
auditable even after a redo branch is abandoned.

Event/command schema versions are explicit. Unknown versions fail closed with a
clear unsupported-version error. A new incompatible shape gets a new version and
reader/migration support; old immutable records are not rewritten in place.
Readers may support several versions during a migration window, but writers emit
only the current version.

## Revision, conflict, and idempotency rules

Every mutating request includes `expectedRevision`. Within one transaction the
coordinator checks workspace ownership and revision, resolves the applicable
recipe, checks all patch preconditions, persists domain changes, appends the event,
advances the revision/sequence and history projection, and stores the idempotency
receipt. All of these commit or none do. A stale revision or failed precondition
returns a conflict (HTTP 409) with the latest revision and a reloadable state
reference; it never partially mutates the domain or history.

An idempotency key is unique within `(workspaceId, actorId)`, has 16–128 bounded
printable characters, and is retained for at least as long as events for the
prototype. `historyIdempotencyReceiptSchemaV1` defines the persisted receipt:
receipt version, workspace and actor IDs, key, SHA-256 request hash, timestamp,
and the original successful HTTP status/body. The stored receipt includes a
canonical request hash and response:

- Same key and same canonical request: return the original result without
  executing, incrementing revision, or appending another event.
- Same key with a different request: return a conflict.
- Concurrent requests with the same key: a unique constraint plus transaction
  retry/readback yields one committed result and identical replay response.

The workspace revision is intentionally coarse for the first release. Independent
card changes can conflict when submitted from the same old revision; the client
reloads and asks the user to retry. Fine-grained merging is not part of this
contract.

## Security and resource limits

The server authenticates every request, checks workspace ownership before
planning, validates the registered payload, generates patches server-side, and
validates its own plan before persistence. Unknown commands, extra object keys,
unknown versions, unsafe paths, oversized payloads/patches/events, invalid
resource references, and failed preconditions are rejected explicitly.
Idempotency receipts and events are scoped by workspace and actor. Event contents
may include user-authored text: do not log payloads/patches, and enforce the same
ownership checks for event listings and detail reads as for mutations.

The first release retains history indefinitely. Retention, export, and coordinated
user-data deletion are future product/operations decisions; indefinite retention
must not be mistaken for a claim that event data is safe to retain forever.
External effects (email, payments, third-party APIs) are not made reversible by
this patch contract; they require explicit compensating commands.

## Schema and lifecycle tests

The isolated schemas under `server/src/contracts` encode the v1 envelope and
request shapes. Their tests validate shape and rejection boundaries, not patch
execution or runtime behavior. The pure-core phase separately tests precondition
checking, recipe execution, replay, and inverse consistency where applicable.
Persistence and API integration add transaction and ownership verification.
Migration tests must prove existing note data, action order, current state, and
undo/redo behavior before any cutover.

## Pure history core (Phase 3)

The storage-independent core lives under `server/src/history-core`. Its patch
functions operate on an in-memory `Map` keyed by typed resource identity and
return a new map; they never mutate the supplied map or call a database adapter.
Property paths traverse existing plain-object parents only. A missing parent,
stale before-state, or resource mismatch is a `PATCH_CONFLICT`; the core does not
silently create intermediate objects or merge concurrent changes.

`CommandRegistry` resolves exact `(domain, type, version)` registrations. A
registration provides a Zod payload schema and an asynchronous planner. The
planner receives the parsed command intent plus caller context and returns a plan
that is checked against the generic plan schema and registration identity. The
registry does not persist data, authorize HTTP requests, or interpret command
names; the application/domain layer remains responsible for authorization.

The pure history reducer accepts append-only versioned events in contiguous
workspace sequence/revision order. It updates applied and redo stacks, clears the
redo branch when a new command arrives, and verifies that a transition references
the current stack top and carries the target command's declared undo/redo recipe.
`rebuildHistoryState` replays the same reducer over an ordered event array, so
the projection can be reconstructed and compared deterministically.

## Persistence and API boundary (Phase 4)

The generic persistence models are separate from the existing note and action
models. A workspace stores only its owner, domain, revision/sequence metadata,
projection version, and linked undo/redo heads. Domain resources are stored by
workspace and typed resource identity. Immutable `HistoryEvent` documents are
the source of truth; linked `HistoryStackEntry` documents are a disposable
projection, and `HistoryIdempotencyReceipt` stores the original successful
response for request retries.

Every mutating command, undo, or redo runs in one MongoDB transaction. It first
authorizes the workspace by owner, checks the receipt before checking the
expected revision, reconstructs history state from ordered events, and plans or
applies the server-declared recipe. It then uses a conditional workspace
revision/sequence/projection-version update as a write fence before replacing
the stack projection and persisting changed resources, the next event, and its
receipt. A transaction conflict or any later persistence failure aborts all of
these writes. The linked projection is checked against replayed events; valid
transitions update it incrementally, while inconsistent metadata or links trigger
a full rebuild inside that same transaction. Simultaneous requests cannot commit
competing repairs: only a transaction that wins the workspace write fence can
commit.

The current implementation replays the complete retained event log and checks
the linked chains for each mutation. This prioritizes correctness and repair
determinism, but mutation cost grows with history length; retaining events
indefinitely makes checkpointed replay a future performance requirement.
Checkpoints must remain derived data and be verifiably reproducible from the
complete log. Registered planners also run inside a retryable transaction, so
they must be deterministic and free of external side effects.

The authenticated workspace API supports owner-scoped workspace listing,
creation and reads, resource reads, paginated event reads, individual event
details with resource snapshots before and after the event, the current
undo/redo state, registered command execution, undo, and redo. Event snapshots
are derived by replaying the complete log and applying each recorded recipe in
order; they are not trusted as separately mutable event data. Command routes
accept intent only; clients cannot submit patches, workspace ownership, event
sequence, or revision values other than the expected revision. `createApp`
accepts a matching command registry and history repository, constructs an
isolated runtime when neither is supplied, and exposes the injected instances
through app locals. Domain command registrations are intentionally separate
from the generic API. This phase does not register notes or Kanban commands,
migrate existing notes/history, or change the existing notes routes.
Replica-set integration tests must verify transaction rollback/atomicity,
concurrent write conflicts and projection repair, idempotency retries, ownership,
and deterministic rebuilding from the event log.
