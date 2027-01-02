/**
 * Shared Engine
 *
 * Implements the Platform interface using a Driver.
 * All business logic (SQL queries, snapshot encoding, identity management,
 * space CRDT, pairing) lives here — written ONCE, shared across
 * Electron, Capacitor, and Web.
 */

import type {
  Platform,
  PageListItem,
  ArchivedPageItem,
  ArchivedPageRef,
  PageFull,
  PageCreateInput,
  PageUpdateInput,
  PageMoveInput,
  PageSubtreeItem,
  RecreatePageInput,
  PageSearchResult,
  PageCalendarItem,
  OccurrenceUpdateInput,
  CalendarSourceEntry,
  CalendarSourceOccurrence,
  PageFrontier,
  PagePathSegment,
  PageVersion,
  Identity,
  DeviceInfo,
  Peer,
  PeerSyncStatus,
  PeerTarget,
  Asset,
  Space,
  ArchivedSpaceItem,
  SpaceHistoryEntry,
  SpaceMember,
  SpaceOperation,
  MemberSet,
  SpaceInvite,
  LinkProfile,
  PairCallbacks,
} from "./types";
import { DEVICE_LINK_SCOPE } from "./types";
import { settleLinkProfile } from "./linkProfile";
import { buildSpaceHistory, type StoredSpaceOp } from "./space-history";
import { deriveIdentitySharedSignalingKey } from "./peer-shared-key";
import {
  type DeviceCert,
  isDeviceKeyShaped,
  issueDeviceCert,
  verifyDeviceCert,
} from "./device-cert";
import { invariant } from "@shared/invariant";
import type { Driver, CryptoDriver, DbDriver, DbRow } from "./driver";
import type { Block, HLC } from "@tasfer/editor";
import type {
  DeviceLinkPayload,
  PeerProfile,
  OwnPref,
  OwnSpaceState,
  ReplicatorHost,
} from "./sync";
import { gapAuthors, TALLY_SQL, type OpTally, type PullTallies } from "./op-tally";
import { nanoid } from "nanoid";
// Deep import the DOM-free block-order module rather than the `/internal`
// barrel — the barrel re-exports rendering/font code that touches `document`,
// which crashes the engine when it runs inside the SharedWorker (Phase 2).
// Worker-safe itself (deep imports only) — derives the title columns from
// blocks; the doc's op log is the source of truth for titles.
import {
  deriveExcerpt,
  deriveTitles,
  extractBodyText,
} from "../lib/pageTitle";
import { appDataSchema } from "../appDataSchema";
import { collectAssetRefs } from "@tasfer/editor";
import { AssetPrefetcher, assetHashFromRef } from "./asset-prefetch";
import { computeStorageUsage, type StorageUsage } from "./storage-usage";
import {
  endRuleBefore,
  exceptionPageId,
  expandOccurrences,
  formatRecurrence,
  occurrenceKey,
  occurrencesBefore,
  parseRecurrence,
  shiftOccurrenceKey,
  type RecurrenceRule,
} from "./recurrence";

/** Minimal interface the engine uses to push ops — avoids circular imports */
interface EngineReplicator {
  pushSpaceOps(spaceId: string, ops: SpaceOperation[]): void;
  pushPageOps(
    spaceId: string,
    pageId: string,
    ops: import("@tasfer/editor/state-types").Operation[],
  ): void;
  pushOwnState(update: {
    spaces?: OwnSpaceState[];
    prefs?: OwnPref[];
  }): Promise<void>;
  requestAsset(hash: string): Promise<boolean>;
  onPeerReady(cb: (publicKey: string) => void): () => void;
  addPeer(publicKey: string): Promise<void>;
  removePeer(publicKey: string): Promise<void>;
  refreshSpaces(): Promise<void>;
  startPairing(opts: {
    invite: SpaceInvite;
    role: "initiator" | "acceptor";
    mode?: "space" | "device";
    spaceName?: string;
    localPublicKey: string;
    localName: string;
    privateKey: string;
    callbacks: PairCallbacks;
    localAvatar?: string | null;
    issueDeviceLink?: (
      peerPublicKey: string,
      profile?: LinkProfile,
    ) => Promise<DeviceLinkPayload | null>;
    settleProfile?: (peer: PeerProfile) => Promise<LinkProfile | null>;
    applyDeviceLink?: (payload: DeviceLinkPayload) => Promise<void>;
  }): Promise<void>;
  cancelPairing(secret?: string): Promise<void>;
  isPairingActive(secret: string): boolean;
  isAwaitingEnrolment(secret: string): boolean;
  closeToNewDevices(secret: string): boolean;
}

/**
 * `invites.space_id` of a device link this device accepted and is still waiting
 * on, next to {@link DEVICE_LINK_SCOPE} for one it offers.
 */
const ACCEPTED_LINK_SCOPE = "@device-accepted";

// =============================================================================
// Schema & Migrations
// =============================================================================

// v1 — give each page's initial heading block a page-scoped operation identity
// (see `initBlockOp`) and rebuild the ones an earlier collision swallowed.
// v2 — re-apply the winning value of every replicated page and space field
// from the op log (see `rematerializeSpaceFields`).
// v3 — the same again, for the calendar fields a build before it kept in its
// log without applying: done, the repeat rule and single-occurrence changes.
// v4 — add the space members the op log names but the table is missing (see
// `restoreLoggedMembers`).
const SCHEMA_VERSION = 4;

/** Whether clock `a` beats `b` under the space LWW rule (see `lwwCheck`). */
function clockWins(a: HLC, b: HLC): boolean {
  return (
    a.counter > b.counter || (a.counter === b.counter && a.peerId > b.peerId)
  );
}

/**
 * The LWW register a `space_set` / `page_set` writes, or null for ops that are
 * not field writes. `personal` is monotonic, not LWW (see applySpaceOp).
 */
function lwwSlot(op: SpaceOperation): string | null {
  if (op.op === "space_set") {
    return op.field === "personal" ? null : `space\0${op.field}`;
  }
  if (op.op === "page_set") return `page:${op.pageId}\0${op.field}`;
  return null;
}

/**
 * Whether an incoming person-private decision supersedes the one recorded.
 *
 * Later stamp wins; a tie falls to the higher device key, so two devices that
 * decided in the same millisecond still land on the same answer rather than on
 * whichever message arrived last. An identical (stamp, by) is the same decision
 * coming back to us and wins nothing.
 *
 * Shared by every person-private register — the per-space archive flag and the
 * preference store — because they all lack an op log to draw an order from.
 */
function decisionWins(
  incoming: { stamp: number; by: string | null },
  local: { stamp: number; by: string | null },
): boolean {
  if (incoming.stamp !== local.stamp) return incoming.stamp > local.stamp;
  return (incoming.by ?? "") > (local.by ?? "");
}

/**
 * Preference key holding one device's note. The key carries the device it
 * describes, so every device of this person's holds a register for every other
 * one and none of them has to be the machine being described.
 */
const DEVICE_NOTE_PREFIX = "device.note.";

function deviceNoteKey(publicKey: string): string {
  return `${DEVICE_NOTE_PREFIX}${publicKey}`;
}

/**
 * Preference keys holding a sync pause — one register per peer.
 *
 * Two prefixes because the person pauses two different things. One of their own
 * machines is a device key: that machine, not the person, since the person is
 * them. A co-member is a root key: the human, not whichever of their devices
 * happens to be listed, and a root register also covers a device they link
 * later — admission expands the root at connection time instead of freezing
 * today's device list into the preference.
 *
 * One key per peer, for the reason the personal dictionary keeps one key per
 * word: a register is last-writer-wins per key and cannot delete, so a single
 * list would let two devices overwrite each other's decisions and could never
 * shrink. Resuming writes `null` over the register, which reads back as "not
 * paused" without the key ever going away.
 */
const SYNC_PAUSE_DEVICE_PREFIX = "sync.paused.device.";
const SYNC_PAUSE_PERSON_PREFIX = "sync.paused.person.";

function syncPauseKey(target: PeerTarget): string {
  return "publicKey" in target
    ? `${SYNC_PAUSE_DEVICE_PREFIX}${target.publicKey}`
    : `${SYNC_PAUSE_PERSON_PREFIX}${target.rootKey}`;
}

function isSyncPauseKey(key: string): boolean {
  return (
    key.startsWith(SYNC_PAUSE_DEVICE_PREFIX) ||
    key.startsWith(SYNC_PAUSE_PERSON_PREFIX)
  );
}

/**
 * Fold several version vectors into one, the highest clock per replica winning.
 *
 * A person's devices hold overlapping logs, so counting each of their vectors
 * separately would count the same missing operation once per device. Merging
 * first asks the only question worth asking: across everything they have
 * between them, what has not reached us?
 */
export function mergeVersions(
  vectors: Iterable<Record<string, number>>,
): Record<string, number> {
  const merged: Record<string, number> = {};
  for (const vector of vectors) {
    for (const [replica, clock] of Object.entries(vector)) {
      if (clock > (merged[replica] ?? -1)) merged[replica] = clock;
    }
  }
  return merged;
}

/**
 * How many operations `theirs` claims that `ours` does not hold.
 *
 * Clocks count from 0 and an absent replica is -1 — the same reading
 * `buildSpaceSyncResponse` uses to decide what to send, so this counts exactly
 * the operations a sync with that peer would deliver.
 */
export function countUnsyncedOps(
  theirs: Record<string, number>,
  ours: Record<string, number>,
): number {
  let missing = 0;
  for (const [replica, clock] of Object.entries(theirs)) {
    const known = ours[replica] ?? -1;
    if (clock > known) missing += clock - known;
  }
  return missing;
}

/**
 * Decode a stored preference value, or `undefined` if it will not decode.
 * `undefined` is unambiguous as the failure signal: every value is written with
 * `JSON.stringify`, which never produces it.
 */
function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

// Dates persist as UTC instants regardless of the zone the UI edited in.
// scheduled_at range queries compare ISO strings lexicographically, which is
// only correct when every stored value shares the UTC "Z" shape.
function toUtcIso(iso: string | null | undefined): string | null {
  return iso ? new Date(iso).toISOString() : null;
}

// One occurrence of a repeating event or task replicates as page_set fields on
// the series named `occurrence.<field>|<start the rule gave it>`. One register per
// field and occurrence, so two devices changing different occurrences — or
// moving and cancelling the same one — never overwrite each other. Older builds
// keep these ops in the log without materializing them (unknown field).
const OCCURRENCE_FIELD_PREFIX = "occurrence.";
type OccurrenceField =
  | "scheduledAt"
  | "duration"
  | "allDay"
  | "cancelled"
  | "done";
const OCCURRENCE_COLUMNS: Record<OccurrenceField, string> = {
  scheduledAt: "scheduled_at",
  duration: "duration",
  allDay: "all_day",
  cancelled: "cancelled",
  done: "done",
};

type OccurrenceRow = {
  page_id: string;
  original_start: string;
  scheduled_at: string | null;
  duration: number | null;
  all_day: number | null;
  cancelled: number | null;
  done: number | null;
};

/** The set fields of a stored occurrence, in their replicated shape. */
function occurrenceRowFields(o: OccurrenceRow): [OccurrenceField, unknown][] {
  const out: [OccurrenceField, unknown][] = [];
  if (o.scheduled_at !== null) out.push(["scheduledAt", o.scheduled_at]);
  if (o.duration !== null) out.push(["duration", o.duration]);
  if (o.all_day !== null) out.push(["allDay", o.all_day === 1]);
  if (o.cancelled !== null) out.push(["cancelled", o.cancelled === 1]);
  if (o.done !== null) out.push(["done", o.done === 1]);
  return out;
}

type CalendarRow = {
  id: string;
  title: string;
  title_md: string;
  excerpt: string | null;
  parent_id: string | null;
  order: number;
  color: string | null;
  scheduled_at: string;
  duration: number | null;
  all_day: number | null;
  recurrence_id: string | null;
  recurrence: string | null;
  task: number;
  done: number;
  created_at: string;
};

/** Whether an event overlaps [start, end]; see the calendar query. */
function overlaps(
  scheduledAt: string,
  duration: number | null,
  start: string,
  end: string,
): boolean {
  const from = Date.parse(scheduledAt);
  return (
    from <= Date.parse(end) &&
    from + (duration || 60) * 60_000 > Date.parse(start)
  );
}

function calendarItemBase(
  r: CalendarRow,
): Omit<PageCalendarItem, "id" | "pageId" | "path"> {
  return {
    title: r.title,
    titleMd: r.title_md,
    excerpt: r.excerpt ?? "",
    parentId: r.parent_id,
    order: r.order,
    color: r.color,
    scheduledAt: r.scheduled_at,
    duration: r.duration,
    allDay: r.all_day === null ? null : r.all_day === 1,
    recurrenceId: r.recurrence_id,
    recurrence: r.recurrence,
    seriesId: null,
    occurrenceStart: null,
    seriesStart: null,
    ownSchedule: false,
    task: r.task === 1,
    done: r.done === 1,
    createdAt: r.created_at,
  };
}
/**
 * A page opens with one heading block, and every peer mints its `block_insert`
 * independently rather than replicating one — so the operation has to be
 * identical everywhere it is derived. Both the block id and the operation's
 * identity therefore come from the page id.
 *
 * The synthetic peer must stay page-scoped. `ops` is keyed
 * UNIQUE(scope_id, peer_id, clock) and the doc's version vector keys on the op
 * id, so a peer shared across pages makes one page's heading block the *same
 * operation* as another's: whichever arrives second is dropped by INSERT OR
 * IGNORE and again by `isOpKnown`, and the title text on the losing block is
 * left pointing at a block that no longer exists — the reducer discards it and
 * the title silently disappears. A page id is a nanoid, so it can never contain
 * the ":" that compound ids split on.
 */
const INIT_PEER_PREFIX = "__init__";
const INIT_BLOCK_PREFIX = "__init_block__:";

export function initBlockId(pageId: string): string {
  return `${INIT_BLOCK_PREFIX}${pageId}`;
}

/** The page an initial heading block belongs to, or null if not one. */
export function pageIdOfInitBlock(blockId: unknown): string | null {
  return typeof blockId === "string" && blockId.startsWith(INIT_BLOCK_PREFIX)
    ? blockId.slice(INIT_BLOCK_PREFIX.length) || null
    : null;
}

/** The deterministic `block_insert` for a page's initial heading block. */
export function initBlockOp(pageId: string) {
  const peerId = `${INIT_PEER_PREFIX}${pageId}`;
  return {
    op: "block_insert" as const,
    id: `${peerId}:0`,
    clock: { counter: 0, peerId },
    pageId,
    // Canonical first fractional-index key (generateKeyBetween(null, null)).
    orderKey: "a0",
    blockId: initBlockId(pageId),
    blockType: "heading1" as const,
  };
}

/**
 * Re-identify an initial heading `block_insert` still carrying the legacy
 * page-agnostic identity (`__init__:0`). Applied on every write, not only in
 * the migration, because an un-upgraded peer keeps sending the old shape and
 * one such row is enough to re-block the page whose heading it collides with.
 * Returns the op unchanged when it is not one.
 */
export function normalizeInitOp<T>(op: T): T {
  const o = op as { op?: string; clock?: { peerId?: string }; blockId?: unknown };
  if (o.op !== "block_insert" || o.clock?.peerId !== INIT_PEER_PREFIX) return op;
  const pageId = pageIdOfInitBlock(o.blockId);
  return pageId ? (initBlockOp(pageId) as T) : op;
}

// Bump whenever the materialized Block projection gains persisted semantics
// that an older snapshot writer could have omitted while still sharing the same
// op-log frontier (v2 adds generic structured-content attachments). Also bump
// to force a one-time rebuild when snapshots were written from a wrong live
// state: v3 discards snapshots saved while a pasted equation's attachment was
// missing from the live doc though present in the log. v4 adds `idCounter`,
// the op log's highest op-id counter, which a page open hands to the doc.
const PAGE_SNAPSHOT_FORMAT = 4;

// Android reaches SQLite through a bridge that splits multi-statement blocks
// itself, and builds already installed split naively — keep `;` out of the SQL
// comments below until those are gone.
const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS identity (
    id               INTEGER PRIMARY KEY CHECK (id = 1),
    public_key       TEXT NOT NULL,
    private_key      TEXT NOT NULL,
    name             TEXT NOT NULL DEFAULT '',
    avatar           TEXT,
    -- The root ("person") keypair. public_key/private_key above name this
    -- DEVICE. The root names the human who owns it and signs a certificate for
    -- every device they link (see ./device-cert). Copied to each linked device
    -- so any of them can enroll the next one — losing the only copy would
    -- otherwise strand the account with no way to add a device, and a linked
    -- device already holds the plaintext this key would protect.
    root_public_key  TEXT,
    root_private_key TEXT,
    -- Legacy home of this machine's note, back when it never left the machine.
    -- Device notes are now one own_prefs register per device key, so that the
    -- person's other devices can say which device is which. Read once, by
    -- adoptLegacyDeviceNote, and never written again. Left in place because the
    -- adoption is a seed, and a seed has to be able to find nothing.
    device_description TEXT NOT NULL DEFAULT ''
  );

  -- Device certificates known to this replica, projected from device_add ops in
  -- the space logs. Rebuildable cache, never a source of truth: the ops are.
  CREATE TABLE IF NOT EXISTS devices (
    public_key TEXT PRIMARY KEY,
    root_key   TEXT NOT NULL,
    cert       TEXT NOT NULL,
    issued_at  INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_devices_root ON devices(root_key);

  CREATE TABLE IF NOT EXISTS peers (
    public_key TEXT PRIMARY KEY,
    name       TEXT,
    trusted    INTEGER NOT NULL DEFAULT 0,
    last_seen  INTEGER,
    shared_key TEXT,
    -- The version vector this peer last advertised, and when. Vectors only
    -- cross the wire during a handshake, so without this there is no way to
    -- say whether a peer that is now away still holds changes we never got.
    last_vv    TEXT,
    last_vv_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS spaces (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL DEFAULT '',
    archived_at TEXT,
    -- Stamp of the last archive/unarchive decision (unix ms) and the device key
    -- that made it. Archiving is the person's decision, not the space's, so it
    -- travels between their devices as an own-state message rather than as an op
    -- (see sync.ts) — and with no op log behind it, the register has to carry
    -- its own ordering. 0/NULL means "never decided", which anything outranks.
    archive_stamp INTEGER NOT NULL DEFAULT 0,
    archive_by  TEXT,
    created_at  TEXT NOT NULL,
    -- A personal space admits only devices certified by this replica's root
    -- identity, and mints no invites. Deliberately one-way: a flag you can turn
    -- off is a setting, not a guarantee, and the whole point is that writing
    -- here cannot later become someone else's to read. Sharing a personal page
    -- means moving it to a shared space, not reclassifying the space.
    personal    INTEGER NOT NULL DEFAULT 0,
    -- When the space was made by the clock of its author (unix ms): the "at"
    -- field of its earliest space_set op as kept by refreshSpaceOrigin. It is
    -- the default sidebar order because every device agrees on it; created_at
    -- is when the space reached THIS device and differs per device. NULL when
    -- that op predates the field or has not arrived yet.
    -- (No commas in this comment: SQLite DROP COLUMN misparses them here.)
    origin_at   INTEGER
  );

  -- Person-private preferences: one LWW register per key, replicated to this
  -- person's other devices as \`own-state\` (see sync.ts) and to nobody else.
  -- Sidebar arrangement and "walkthrough read" flags live here rather than in a
  -- space's op log, which every co-member reads, and rather than in the browser,
  -- which the person's other devices cannot see. Stores JSON so the app layer
  -- owns each key's shape. Like the archive register it carries its own ordering,
  -- since there is no op log behind it.
  --
  -- The engine reserves the \`device.note.<deviceKey>\` namespace for the label a
  -- person gives each of their machines (see the \`devices\` namespace). It rides
  -- this channel rather than one of its own because the properties it needs are
  -- exactly this channel's: own-devices-only delivery, a per-key LWW register,
  -- a place in the device-link bootstrap, and a build that does not recognise a
  -- key still relaying it instead of dropping it.
  CREATE TABLE IF NOT EXISTS own_prefs (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    stamp INTEGER NOT NULL DEFAULT 0,
    by    TEXT
  );

  CREATE TABLE IF NOT EXISTS invites (
    secret     TEXT PRIMARY KEY,
    space_id   TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    profile    TEXT
  );

  CREATE TABLE IF NOT EXISTS space_members (
    space_id    TEXT NOT NULL,
    public_key  TEXT NOT NULL,
    name        TEXT NOT NULL DEFAULT '',
    avatar      TEXT,
    added_at    TEXT NOT NULL,
    archived_at TEXT,
    PRIMARY KEY (space_id, public_key)
  );

  CREATE TABLE IF NOT EXISTS pages (
    id            TEXT PRIMARY KEY,
    title         TEXT NOT NULL DEFAULT '',
    title_md      TEXT NOT NULL DEFAULT '',
    body_text     TEXT,
    excerpt       TEXT,
    parent_id     TEXT,
    "order"       REAL NOT NULL DEFAULT 0,
    space_id      TEXT,
    task          INTEGER NOT NULL DEFAULT 0,
    done          INTEGER NOT NULL DEFAULT 0,
    color         TEXT,
    scheduled_at  TEXT,
    duration      INTEGER,
    all_day       INTEGER,
    recurrence_id TEXT,
    recurrence    TEXT,
    recurrence_start TEXT,
    archived_at   TEXT,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_pages_space ON pages(space_id);

  -- One occurrence of a repeating event that was moved, resized, cancelled, or
  -- (a task's) ticked off, keyed by the start its rule gave it. NULL columns
  -- follow the series, except done: an occurrence is open until ticked.
  -- Materialized from \`occurrence.<field>|<start>\` page_set ops on the series.
  CREATE TABLE IF NOT EXISTS page_occurrences (
    page_id        TEXT NOT NULL,
    original_start TEXT NOT NULL,
    scheduled_at   TEXT,
    duration       INTEGER,
    all_day        INTEGER,
    cancelled      INTEGER,
    done           INTEGER,
    PRIMARY KEY (page_id, original_start)
  );

  CREATE TABLE IF NOT EXISTS ops (
    id         INTEGER PRIMARY KEY,
    scope_id   TEXT NOT NULL,
    peer_id    TEXT NOT NULL,
    clock      INTEGER NOT NULL,
    type       TEXT NOT NULL,
    data       BLOB NOT NULL,
    timestamp  INTEGER NOT NULL,
    target_key TEXT,
    UNIQUE(scope_id, peer_id, clock)
  );

  CREATE INDEX IF NOT EXISTS idx_ops_scope ON ops(scope_id);
  CREATE INDEX IF NOT EXISTS idx_ops_target ON ops(scope_id, type, target_key);

`;

// =============================================================================
// Engine
// =============================================================================

export class Engine implements Platform {
  private driver: Driver;
  private replicator: EngineReplicator | null = null;
  private spaceHlcCounters = new Map<string, number>();
  /** LWW winners: key = "spaceId\0entity\0field", value = {counter, peerId} */
  private spaceLwwWinners = new Map<
    string,
    { counter: number; peerId: string }
  >();
  private spaceChangeListeners = new Set<(spaceId: string) => void>();
  private prefsChangeListeners = new Set<
    (changed: Record<string, unknown>) => void
  >();
  /**
   * The tail of the own-prefs write queue (see `withOwnPrefsLock`). Every write
   * reads the stored register before deciding what to write, so two writes may
   * never overlap.
   */
  private ownPrefsQueue: Promise<unknown> = Promise.resolve();
  private pageDeleteListeners = new Set<(pageId: string) => void>();
  private identityChangeListeners = new Set<() => void>();
  private deviceChangeListeners = new Set<() => void>();
  /**
   * Shared bootstrap for the singleton `identity(id=1)` row. The RPC server
   * dispatches calls without awaiting each other, so `identity.get` and
   * `spaces.list` (which calls `identity.get`) run concurrently on first load;
   * a naive check-then-insert lets both pass the empty SELECT and both INSERT
   * `id=1`, and the second violates the primary key. Memoizing the bootstrap
   * promise collapses all concurrent callers in this engine into one insert.
   */
  private identityReady?: Promise<void>;

  constructor(driver: Driver) {
    this.driver = driver;
  }

  /**
   * Raw database access for developer tooling (DevToolbar). Part of the
   * `Platform` surface so it tunnels over RPC when the engine lives in the
   * SharedWorker. Not for app logic — application data uses the typed
   * namespaces below.
   */
  db = {
    query: <T extends DbRow = DbRow>(sql: string, params?: unknown[]) =>
      this.driver.db.query<T>(sql, params),
    mutate: (sql: string, params?: unknown[]) =>
      this.driver.db.mutate(sql, params),
    exec: (sql: string) => this.driver.db.exec(sql),
    getPendingMigrations: () => this.getPendingMigrations(),
    applyMigrations: () => this.applyMigrations(),
  };

  /** Initialize the database schema. Call once at startup. */
  async init(): Promise<void> {
    await this.driver.db.exec(SCHEMA_SQL);
    // Additive column adds are self-healing: SCHEMA_SQL's CREATE TABLE IF NOT
    // EXISTS is a no-op on an existing database, so probe-and-ALTER here —
    // ALWAYS, even in staging (where versioned migrations wait for the
    // DevToolbar), because every query in this file assumes these columns.
    await this.ensureAdditiveColumns();
    // In staging, migrations are applied explicitly via DevToolbar.
    // Optional chaining, not a bare read: `import.meta.env` is a Vite thing,
    // and this engine also runs under plain Node in the headless host.
    if (import.meta.env?.VITE_STAGING !== "true") {
      await this.applyMigrations();
    }
    // Create the identity now, before any RPC is served, so concurrent
    // first-load callers all observe an existing row instead of racing to
    // insert it.
    await this.ensureIdentity();
    // Before anything replicates: a note kept from when notes were device-local
    // becomes this device's entry in the person-private register.
    await this.adoptLegacyDeviceNote();
    await this.loadSpaceHlcCounters();
    // Publish this device's certificate into spaces that predate device
    // identity. Idempotent and cheap after the first run (one indexed lookup
    // per space), so it stays in the boot path rather than a one-shot
    // migration — a space can also arrive later, from a peer.
    await this.backfillDeviceEnrollment();
    // Populate the body-text search index for pages that predate the column.
    // Fire-and-forget: it replays each page's op log, so it runs in the
    // background rather than delaying the first paint; search picks up body
    // matches page-by-page as it completes, and titles work immediately.
    // The asset sweep runs after it (not concurrently) so at most one
    // background pass is replaying op logs at a time.
    void this.backfillBodyText()
      .catch((err) => console.warn("[Engine] body_text backfill failed:", err))
      .then(() => this.sweepAssetRefs())
      .catch((err) => console.warn("[Engine] asset sweep failed:", err));
  }

  // ---------------------------------------------------------------------------
  // Migrations — sequential, forward-only, idempotent
  // Bump SCHEMA_VERSION when adding a new migration.
  // ---------------------------------------------------------------------------

  /** Returns how many migrations are pending (0 means schema is up to date). */
  async getPendingMigrations(): Promise<number> {
    const [{ user_version }] = await this.driver.db.query<{
      user_version: number;
    }>("PRAGMA user_version");
    return Math.max(0, SCHEMA_VERSION - (user_version as number));
  }

  /**
   * Bring an existing database up to date with columns SCHEMA_SQL added after
   * its tables were first created (CREATE TABLE IF NOT EXISTS won't). Safe and
   * idempotent, so init() runs it unconditionally — unlike versioned
   * migrations, which staging defers to the DevToolbar.
   */
  private async ensureAdditiveColumns(): Promise<void> {
    // pages.title_md — the title's rich (markdown) projection, a local cache
    // derived from doc content (see refreshDerivedTitles).
    const cols = await this.driver.db.query<{ name: string }>(
      "PRAGMA table_info(pages)",
    );
    if (!cols.some((c) => c.name === "title_md")) {
      await this.driver.db.exec(
        "ALTER TABLE pages ADD COLUMN title_md TEXT NOT NULL DEFAULT ''",
      );
    }
    // pages.body_text — the page's full-text body projection, a local cache
    // derived from doc content (see refreshDerivedTitlesFromBlocks) backing
    // command-center content search. Nullable so backfillBodyText can tell an
    // un-derived row (NULL) from a genuinely empty page ('').
    if (!cols.some((c) => c.name === "body_text")) {
      await this.driver.db.exec("ALTER TABLE pages ADD COLUMN body_text TEXT");
    }
    // pages.excerpt — the start of the page's text beyond its title, a local
    // cache like body_text (see deriveExcerpt) that lists show under a title.
    // NULL until derived, so the backfill can find the rows that predate it.
    if (!cols.some((c) => c.name === "excerpt")) {
      await this.driver.db.exec("ALTER TABLE pages ADD COLUMN excerpt TEXT");
    }
    // pages.recurrence / recurrence_start — repeating events (see
    // platform/recurrence.ts). Replicated as page_set fields.
    if (!cols.some((c) => c.name === "recurrence")) {
      await this.driver.db.exec("ALTER TABLE pages ADD COLUMN recurrence TEXT");
    }
    if (!cols.some((c) => c.name === "recurrence_start")) {
      await this.driver.db.exec(
        "ALTER TABLE pages ADD COLUMN recurrence_start TEXT",
      );
    }
    // pages.done — a task ticked off on the calendar. Replicated as a page_set
    // field.
    if (!cols.some((c) => c.name === "done")) {
      await this.driver.db.exec(
        "ALTER TABLE pages ADD COLUMN done INTEGER NOT NULL DEFAULT 0",
      );
    }
    // page_occurrences.done — one occurrence of a repeating task ticked off.
    const occurrenceCols = await this.driver.db.query<{ name: string }>(
      "PRAGMA table_info(page_occurrences)",
    );
    if (!occurrenceCols.some((c) => c.name === "done")) {
      await this.driver.db.exec(
        "ALTER TABLE page_occurrences ADD COLUMN done INTEGER",
      );
    }

    // invites.profile — the name and photo kept while a link this device
    // accepted is unfinished (see resumeAcceptedLink).
    const inviteCols = await this.driver.db.query<{ name: string }>(
      "PRAGMA table_info(invites)",
    );
    if (!inviteCols.some((c) => c.name === "profile")) {
      await this.driver.db.exec("ALTER TABLE invites ADD COLUMN profile TEXT");
    }

    // identity.root_public_key / root_private_key — the person-level keypair
    // that certifies device keys (see ./device-cert). Nullable so an install
    // predating device identity can tell "not yet generated" from "generated";
    // ensureIdentity backfills it and self-certifies the existing device.
    const identityCols = await this.driver.db.query<{ name: string }>(
      "PRAGMA table_info(identity)",
    );
    if (!identityCols.some((c) => c.name === "root_public_key")) {
      await this.driver.db.exec(
        "ALTER TABLE identity ADD COLUMN root_public_key TEXT",
      );
    }
    if (!identityCols.some((c) => c.name === "root_private_key")) {
      await this.driver.db.exec(
        "ALTER TABLE identity ADD COLUMN root_private_key TEXT",
      );
    }

    // identity.device_description — the legacy device-local note, kept only so
    // adoptLegacyDeviceNote can find one; an install that predates the column
    // simply has none, which is the same as never having written one.
    if (!identityCols.some((c) => c.name === "device_description")) {
      await this.driver.db.exec(
        "ALTER TABLE identity ADD COLUMN device_description TEXT NOT NULL DEFAULT ''",
      );
    }

    // spaces.personal — existing spaces default to shared, which is what they
    // already are. Making one personal afterwards is a deliberate act with its
    // own guard (see spaces.makePersonal), never something a migration infers.
    const spaceCols = await this.driver.db.query<{ name: string }>(
      "PRAGMA table_info(spaces)",
    );
    if (!spaceCols.some((c) => c.name === "personal")) {
      await this.driver.db.exec(
        "ALTER TABLE spaces ADD COLUMN personal INTEGER NOT NULL DEFAULT 0",
      );
    }

    // spaces.archive_stamp / archive_by — ordering for the archive register now
    // that it travels between the person's devices. An archive made before this
    // existed is backdated to when it happened, so it still reaches the other
    // devices rather than being outranked by their silence; a space nobody ever
    // filed keeps stamp 0, which is "no decision" and loses to every decision.
    if (!spaceCols.some((c) => c.name === "archive_stamp")) {
      await this.driver.db.exec(
        "ALTER TABLE spaces ADD COLUMN archive_stamp INTEGER NOT NULL DEFAULT 0",
      );
      await this.driver.db.exec(
        `UPDATE spaces
            SET archive_stamp = CAST(strftime('%s', archived_at) AS INTEGER) * 1000
          WHERE archived_at IS NOT NULL
            AND strftime('%s', archived_at) IS NOT NULL`,
      );
    }
    if (!spaceCols.some((c) => c.name === "archive_by")) {
      await this.driver.db.exec(
        "ALTER TABLE spaces ADD COLUMN archive_by TEXT",
      );
    }

    // spaces.origin_at — backfilled from the op log every existing space
    // already holds, so the sidebar order agrees across devices from the first
    // boot rather than only for spaces made afterwards.
    if (!spaceCols.some((c) => c.name === "origin_at")) {
      await this.driver.db.exec(
        "ALTER TABLE spaces ADD COLUMN origin_at INTEGER",
      );
      const rows = await this.driver.db.query<{ id: string }>(
        "SELECT id FROM spaces",
      );
      for (const { id } of rows) await this.refreshSpaceOrigin(id);
    }

    // peers.last_vv / last_vv_at — the last version vector a peer advertised.
    // Null on every existing row and backfilled by nothing: it is the record of
    // a handshake, and the handshakes that already happened left no trace to
    // reconstruct it from. `syncStatus` reads null as "never exchanged", which
    // is the honest answer for a peer we only ever met before this column.
    const peerCols = await this.driver.db.query<{ name: string }>(
      "PRAGMA table_info(peers)",
    );
    if (!peerCols.some((c) => c.name === "last_vv")) {
      await this.driver.db.exec("ALTER TABLE peers ADD COLUMN last_vv TEXT");
    }
    if (!peerCols.some((c) => c.name === "last_vv_at")) {
      await this.driver.db.exec(
        "ALTER TABLE peers ADD COLUMN last_vv_at INTEGER",
      );
    }
  }

  /**
   * Every step brings the database from `version - 1` to `version`. A step must
   * be safe to re-run: `user_version` is only stamped once the step returns, so
   * a crash part-way through replays the whole step on the next boot.
   */
  private migrationSteps(): { version: number; run: () => Promise<void> }[] {
    return [
      { version: 1, run: () => this.migrateInitBlockIdentity() },
      // Until v2 a device's own field changes did not count as the latest
      // value it held, so an older change arriving later from a peer replaced
      // them here while the peers kept the newer one. The log always had the
      // right answer; this writes it back.
      { version: 2, run: () => this.rematerializeSpaceFields() },
      // v3 learns the calendar's fields: a task's done tick, an event's repeat
      // rule and the changes to single occurrences. A build before it kept
      // those in its log without applying them.
      { version: 3, run: () => this.rematerializeSpaceFields() },
      // Until v4 a reload in the middle of a sync could save a member without
      // applying it, and nothing applied it later.
      { version: 4, run: () => this.restoreLoggedMembers() },
    ];
  }

  /**
   * Add every member the op log names that the table does not have, with the
   * latest name and picture the log holds. Rows that exist are left alone, so
   * it is safe to re-run.
   */
  private async restoreLoggedMembers(): Promise<void> {
    const scopes = await this.driver.db.query<{ scope_id: string }>(
      "SELECT DISTINCT scope_id FROM ops WHERE scope_id LIKE 'space:%'",
    );
    for (const s of scopes) {
      const spaceId = s.scope_id.slice(6);
      const added = new Map<string, string>();
      const names = new Map<string, string>();
      const avatars = new Map<string, string | null>();
      // The log comes back in clock order, so the last value seen is the
      // winning one.
      for (const op of await this.getSpaceOps(spaceId)) {
        if (op.op === "member_add") {
          added.set(op.publicKey, op.name);
        } else if (op.op === "member_set") {
          if (op.field === "name" && typeof op.value === "string") {
            names.set(op.publicKey, op.value);
          } else if (op.field === "avatar") {
            avatars.set(
              op.publicKey,
              typeof op.value === "string" ? op.value : null,
            );
          }
        }
      }
      if (added.size === 0) continue;
      const now = new Date().toISOString();
      // Every statement on the handle the transaction hands us — see
      // migrateInitBlockIdentity.
      await this.driver.db.transaction(async (db) => {
        for (const [publicKey, addedName] of added) {
          const name = names.get(publicKey) ?? addedName;
          await db.mutate(
            `INSERT INTO space_members (space_id, public_key, name, avatar, added_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(space_id, public_key) DO NOTHING`,
            [spaceId, publicKey, name, avatars.get(publicKey) ?? null, now],
          );
          // Trusted only when this device has no record of the peer: one the
          // person revoked stays revoked.
          await db.mutate(
            `INSERT INTO peers (public_key, name, trusted) VALUES (?, ?, 1)
             ON CONFLICT(public_key) DO NOTHING`,
            [publicKey, name],
          );
        }
      });
    }
  }

  /**
   * Write back the winning value of every replicated page and space field as
   * the op log decides it. Safe to re-run: it only ever lands on what the log
   * says.
   *
   * Re-run this as a new migration step whenever a build learns a page field
   * an older build kept in its log without applying it.
   */
  private async rematerializeSpaceFields(): Promise<void> {
    const scopes = await this.driver.db.query<{ scope_id: string }>(
      "SELECT DISTINCT scope_id FROM ops WHERE scope_id LIKE 'space:%'",
    );
    for (const s of scopes) {
      const ops = await this.getSpaceOps(s.scope_id.slice(6));
      const winners = new Map<string, SpaceOperation>();
      for (const op of ops) {
        const key = lwwSlot(op);
        if (!key) continue;
        const current = winners.get(key);
        if (!current || clockWins(op.clock, current.clock)) {
          winners.set(key, op);
        }
      }
      // Every statement on the handle the transaction hands us — see
      // migrateInitBlockIdentity.
      await this.driver.db.transaction(async (db) => {
        for (const op of winners.values()) {
          await this.writeSetOp(db, op, new Date().toISOString());
        }
      });
    }
  }

  /** Apply all pending migrations. Safe to call multiple times. */
  async applyMigrations(): Promise<void> {
    const [{ user_version }] = await this.driver.db.query<{
      user_version: number;
    }>("PRAGMA user_version");
    const from = user_version as number;

    for (const step of this.migrationSteps()) {
      if (step.version <= from) continue;
      await step.run();
      await this.driver.db.exec(`PRAGMA user_version = ${step.version}`);
    }

    // Covers a version number reserved without a step of its own, and leaves a
    // database written by a newer build alone rather than stamping it back.
    if (from < SCHEMA_VERSION) {
      await this.driver.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    }
  }

  /**
   * v1 — page-scoped identity for the initial heading block.
   *
   * Until now every page's heading `block_insert` was the operation
   * `__init__:0` (see {@link initBlockOp}). Two pages whose ops ended up in one
   * scope therefore claimed the same operation, and UNIQUE(scope_id, peer_id,
   * clock) kept only whichever landed first — the other page's heading block
   * vanished from the log, leaving its title text addressed to a block the
   * reducer no longer knows, which renders as a page with no title.
   *
   * Re-key what survived, then re-create what was dropped.
   */
  private async migrateInitBlockIdentity(): Promise<void> {
    const decodeOp = (data: unknown): Record<string, unknown> | null => {
      try {
        return JSON.parse(
          new TextDecoder().decode(data as Uint8Array),
        ) as Record<string, unknown>;
      } catch {
        return null;
      }
    };

    // Every statement below runs on the handle the transaction hands us: the
    // wa-sqlite driver holds its queue for the whole transaction and passes an
    // unlocked view, so going back through `this.driver.db` would deadlock.
    const writeInitOp = (
      db: DbDriver,
      scopeId: string,
      pageId: string,
      // `timestamp` is when this row was written locally, so a re-keyed op
      // keeps the original and only a genuinely new row stamps now.
      timestamp: number,
    ) => {
      const op = initBlockOp(pageId);
      return db.mutate(
        "INSERT OR IGNORE INTO ops (scope_id, peer_id, clock, type, data, timestamp) VALUES (?, ?, ?, ?, ?, ?)",
        [
          scopeId,
          op.clock.peerId,
          op.clock.counter,
          op.op,
          new TextEncoder().encode(JSON.stringify(op)),
          timestamp,
        ],
      );
    };

    await this.driver.db.transaction(async (db) => {
      // 1. Re-key the rows that survived. The page comes from the block id, not
      //    from scope_id: ops written under another page's scope are exactly
      //    what this repairs, and the block id is the only field that still
      //    names the block's real owner. Insert-then-delete rather than UPDATE
      //    so a scope that somehow holds both identities collapses to the new
      //    one instead of tripping the unique index.
      const legacy = await db.query<{
        id: number;
        scope_id: string;
        data: Uint8Array;
        timestamp: number;
      }>("SELECT id, scope_id, data, timestamp FROM ops WHERE peer_id = ?", [
        INIT_PEER_PREFIX,
      ]);

      for (const row of legacy) {
        const pageId = pageIdOfInitBlock(decodeOp(row.data)?.blockId);
        // A row we cannot attribute to a page has nothing to re-key onto;
        // leaving it is strictly safer than guessing at its owner.
        if (!pageId) continue;
        await writeInitOp(db, row.scope_id, pageId, row.timestamp);
        await db.mutate("DELETE FROM ops WHERE id = ?", [row.id]);
      }

      // 2. Re-create the inserts the collision dropped. Any scope holding ops
      //    that address an initial heading block must also hold that block's
      //    insert; INSERT OR IGNORE makes this a no-op wherever it survived, so
      //    only real holes are filled. A restored insert carries counter 0 and
      //    so replays before everything else, including a block_delete — a
      //    heading the user actually deleted stays deleted.
      const referencing = await db.query<{
        scope_id: string;
        data: Uint8Array;
      }>(
        `SELECT scope_id, data FROM ops
          WHERE scope_id NOT LIKE 'space:%'
            AND instr(CAST(data AS TEXT), ?) > 0`,
        [INIT_BLOCK_PREFIX],
      );

      const done = new Set<string>();
      for (const row of referencing) {
        const pageId = pageIdOfInitBlock(decodeOp(row.data)?.blockId);
        if (!pageId) continue;
        const key = `${row.scope_id}\u0000${pageId}`;
        if (done.has(key)) continue;
        done.add(key);
        await writeInitOp(db, row.scope_id, pageId, Date.now());
      }
    });
  }

  /** Load max HLC counters and LWW winners from persisted ops so we never regress after restart */
  private async loadSpaceHlcCounters(): Promise<void> {
    const rows = await this.driver.db.query<{
      scope_id: string;
      max_clock: number;
    }>(
      "SELECT scope_id, MAX(clock) as max_clock FROM ops WHERE scope_id LIKE 'space:%' GROUP BY scope_id",
    );
    for (const r of rows) {
      const spaceId = r.scope_id.slice(6); // strip 'space:' prefix
      this.spaceHlcCounters.set(spaceId, r.max_clock);
    }

    // Replay all space ops in HLC order to build the LWW winners map
    const scopes = await this.driver.db.query<{ scope_id: string }>(
      "SELECT DISTINCT scope_id FROM ops WHERE scope_id LIKE 'space:%'",
    );
    for (const s of scopes) {
      const spaceId = s.scope_id.slice(6);
      const ops = await this.getSpaceOps(spaceId);
      for (const op of ops) {
        this.lwwCheckFromOp(op);
      }
    }
  }

  /** Populate LWW map entry from an op (used during startup replay, no return value needed) */
  private lwwCheckFromOp(op: SpaceOperation): void {
    switch (op.op) {
      case "space_set":
        this.lwwCheck(op.spaceId, "space", op.field, op.clock);
        break;
      case "member_add":
        // member_add is idempotent — no competing remove op
        break;
      case "device_add":
        // Additive and permanent: a certificate either verifies or it does
        // not, and nothing competes to overwrite it.
        break;
      case "member_set":
        this.lwwCheck(op.spaceId, `member:${op.publicKey}`, op.field, op.clock);
        break;
      case "page_add":
      case "page_remove":
        this.lwwCheck(op.spaceId, `page:${op.pageId}`, "_alive", op.clock);
        break;
      case "page_set":
        this.lwwCheck(op.spaceId, `page:${op.pageId}`, op.field, op.clock);
        break;
    }
  }

  /** Set the replicator instance for space sync + pairing */
  setReplicator(repl: EngineReplicator): void {
    this.replicator = repl;
    // A peer completing its handshake is the earliest moment queued asset
    // pulls can succeed — retry everything still missing.
    repl.onPeerReady(() => {
      this.peerMissingAssets.clear();
      this.assetPrefetcher.retry();
    });
  }

  /**
   * Eagerly pulls referenced-but-missing assets from peers, so images arrive
   * with the ops that reference them instead of on first render. Fed by
   * remote page/space ops and the startup sweep (see sweepAssetRefs).
   */
  private assetPrefetcher = new AssetPrefetcher({
    listLocalAssetHashes: async () => {
      const files = await this.driver.fs.list(`${this.driver.basePath}/assets`);
      return new Set(files.map((f) => f.slice(0, 64)));
    },
    requestAsset: (hash) =>
      this.replicator?.requestAsset(hash) ?? Promise.resolve(false),
  });

  // ---------------------------------------------------------------------------
  // ReplicatorHost implementation
  // ---------------------------------------------------------------------------

  /** Build a ReplicatorHost adapter for this engine */
  asReplicatorHost(): ReplicatorHost {
    return {
      getIdentity: () => this.identity.get(),
      getPrivateKey: () => this.getPrivateKey(),
      getCrypto: (): CryptoDriver => this.driver.crypto,
      getPeerRecords: () => this.peerRecordsForTransport(),
      getSpaceIds: async () => {
        const spaces = await this.spaces.list();
        return spaces.map((s) => s.id);
      },
      getSpaceState: async (spaceId: string) => {
        const rows = await this.driver.db.query<{ archived_at: string | null }>(
          "SELECT archived_at FROM spaces WHERE id = ?",
          [spaceId],
        );
        if (rows.length === 0) return "unknown" as const;
        return rows[0].archived_at === null
          ? ("active" as const)
          : ("archived" as const);
      },
      getOwnSpaceStates: () => this.getOwnSpaceStates(),
      applyOwnSpaceStates: (states) => this.applyOwnSpaceStates(states),
      getOwnPrefs: () => this.getOwnPrefs(),
      applyOwnPrefs: (prefs) => this.applyOwnPrefs(prefs),
      getPageSpaceState: async (pageId: string) => {
        const rows = await this.driver.db.query<{
          space_id: string;
          archived_at: string | null;
        }>(
          `SELECT p.space_id, s.archived_at FROM pages p
           JOIN spaces s ON s.id = p.space_id
           WHERE p.id = ?`,
          [pageId],
        );
        if (rows.length === 0) return null;
        return {
          spaceId: rows[0].space_id,
          state:
            rows[0].archived_at === null
              ? ("active" as const)
              : ("archived" as const),
        };
      },
      getOwnDeviceKeys: async () => {
        const identity = await this.identity.get();
        if (!identity.rootPublicKey) return [];
        const rows = await this.driver.db.query<{ public_key: string }>(
          "SELECT public_key FROM devices WHERE root_key = ? AND public_key != ?",
          [identity.rootPublicKey, identity.publicKey],
        );
        return rows.map((r) => r.public_key);
      },
      getSpaceMembers: async (spaceId: string) => {
        // Reads the table rather than `spaces.get`: this list decides who we
        // connect to, so a member soft-removed from the space must drop out of
        // it. `spaces.get` deliberately keeps them for display.
        const rows = await this.queryVisibleMembers(spaceId, {
          includeArchived: false,
        });
        return rows.map((r) => ({ publicKey: r.public_key }));
      },
      getSpaceVV: (spaceId: string) => this.getSpaceVV(spaceId),
      getPageVVs: (spaceId: string) => this.getPageVVs(spaceId),
      getOpTallies: (spaceId: string) => this.getOpTallies(spaceId),
      buildSyncResponse: (spaceId, spaceVV, pageVVs, tallies) =>
        this.buildSpaceSyncResponse(spaceId, spaceVV, pageVVs, tallies),
      applyRemoteSpaceOps: (spaceId, ops) =>
        this.handleRemoteSpaceOps(spaceId, ops),
      applyRemotePageOps: (pageId, ops) =>
        this.handleRemotePageOps(pageId, ops),
      getAssetData: async (hash: string) => {
        const assetsDir = `${this.driver.basePath}/assets`;
        const files = await this.driver.fs.list(assetsDir);
        const match = files.find((f) => f.startsWith(hash));
        if (!match) return null;
        const data = await this.driver.fs.read(`${assetsDir}/${match}`);
        if (!data) return null;
        const ext = match.includes(".") ? match.split(".").pop()! : "bin";
        return { ext, data };
      },
      storeAssetData: async (hash: string, ext: string, data: Uint8Array) => {
        const path = `${this.driver.basePath}/assets/${assetFileName(hash, ext)}`;
        if (!(await this.driver.fs.exists(path))) {
          await this.driver.fs.write(path, data);
        }
      },
      buildPageSyncResponse: (
        pageId: string,
        remoteVV: Record<string, number>,
      ) => this.buildPageSyncResponse(pageId, remoteVV),
      getPeerSharedKey: async (publicKey: string): Promise<string | null> => {
        const rows = await this.driver.db.query<{
          shared_key: string | null;
        }>("SELECT shared_key FROM peers WHERE public_key = ?", [publicKey]);
        const storedKey = rows[0]?.shared_key;
        if (storedKey) return storedKey;

        // A member learned through the replicated space log was not directly
        // paired with us, so it has no invite-derived key. Both replicas can
        // still derive the same pairwise key from their identity keypairs and
        // form the missing edge of the replica-set mesh.
        if (rows.length === 0) return null;
        if (!/^[a-f0-9]{64}$/i.test(publicKey)) return null;
        const identity = await this.identity.get();
        const privateKey = await this.getPrivateKey();
        return deriveIdentitySharedSignalingKey(
          privateKey,
          identity.publicKey,
          publicKey,
        );
      },
      updatePeerLastSeen: async (
        publicKey: string,
        versions?: Record<string, number>,
      ): Promise<void> => {
        const now = Date.now();
        if (versions) {
          await this.driver.db.mutate(
            "UPDATE peers SET last_seen = ?, last_vv = ?, last_vv_at = ? WHERE public_key = ?",
            [now, JSON.stringify(versions), now, publicKey],
          );
          return;
        }
        await this.driver.db.mutate(
          "UPDATE peers SET last_seen = ? WHERE public_key = ?",
          [now, publicKey],
        );
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Identity
  // ---------------------------------------------------------------------------

  /**
   * Ensure the singleton identity row exists, generating a keypair on first
   * run. Idempotent and race-free: {@link identityReady} memoizes the work so
   * concurrent callers share one bootstrap, and `INSERT OR IGNORE` tolerates a
   * row a separate worker may have written first.
   */
  private ensureIdentity(): Promise<void> {
    return (this.identityReady ??= (async () => {
      const rows = await this.driver.db.query<{ id: number }>(
        "SELECT id FROM identity WHERE id = 1",
      );
      if (rows.length === 0) {
        const { publicKey, privateKey } =
          await this.driver.crypto.generateKeypair();
        await this.driver.db.mutate(
          "INSERT OR IGNORE INTO identity (id, public_key, private_key, name) VALUES (1, ?, ?, '')",
          [publicKey, privateKey],
        );
      }
      await this.ensureRootIdentity();
    })());
  }

  /**
   * Ensure the root ("person") keypair exists and this device holds a
   * certificate under it. Runs for fresh installs and, as a backfill, for
   * every install predating device identity: the existing device key becomes
   * device #1 of a newly minted root.
   *
   * Self-healing rather than a versioned migration, because it must also cover
   * a replica whose root arrived by device-link after its first boot.
   */
  private async ensureRootIdentity(): Promise<void> {
    type IdentityRow = {
      public_key: string;
      root_public_key: string | null;
      root_private_key: string | null;
    };
    const read = async (): Promise<IdentityRow> => {
      const [row] = await this.driver.db.query<IdentityRow>(
        "SELECT public_key, root_public_key, root_private_key FROM identity WHERE id = 1",
      );
      return row;
    };

    let row = await read();
    if (!row.root_public_key || !row.root_private_key) {
      const { publicKey, privateKey } =
        await this.driver.crypto.generateKeypair();
      // Guarded UPDATE, then re-read: a concurrent worker may have generated a
      // root first, and two roots for one person would split the identity.
      await this.driver.db.mutate(
        "UPDATE identity SET root_public_key = ?, root_private_key = ? WHERE id = 1 AND root_public_key IS NULL",
        [publicKey, privateKey],
      );
      row = await read();
    }
    if (!row.root_public_key || !row.root_private_key) return;

    await this.ensureSelfDeviceCert(
      row.public_key,
      row.root_public_key,
      row.root_private_key,
    );
  }

  /**
   * Self-issue this device's certificate and cache it. Issued once and reused
   * verbatim thereafter, so every `device_add` this replica emits carries
   * byte-identical bytes instead of a new signature per space.
   */
  private async ensureSelfDeviceCert(
    deviceKey: string,
    rootKey: string,
    rootPrivateKey: string,
  ): Promise<DeviceCert> {
    const existing = await this.getDeviceCert(deviceKey);
    if (existing && existing.rootKey === rootKey) return existing;

    const cert = await issueDeviceCert(
      this.driver.crypto,
      rootPrivateKey,
      rootKey,
      deviceKey,
      Date.now(),
    );
    await this.storeDeviceCert(cert);
    return cert;
  }

  /** The root private key, for signing another device's certificate. */
  private async getRootPrivateKey(): Promise<string | null> {
    await this.ensureIdentity();
    const [row] = await this.driver.db.query<{
      root_private_key: string | null;
    }>("SELECT root_private_key FROM identity WHERE id = 1");
    return row?.root_private_key ?? null;
  }

  /**
   * Members of a space, with the personal-space gate applied.
   *
   * The gate is a join, not a filter on ingest: a personal space admits only
   * keys certified under THIS replica's root identity, and `devices` is itself
   * projected from `device_add` ops. So a certificate that arrives after the
   * `member_add` it vouches for silently promotes that member on the next read,
   * with no replay path and no op ever dropped from the log. A shared space
   * (`personal = 0`) is unaffected — every member is visible, as before.
   */
  private async queryVisibleMembers(
    spaceId: string,
    opts: { includeArchived: boolean },
  ): Promise<
    {
      space_id: string;
      public_key: string;
      name: string;
      avatar: string | null;
      added_at: string;
    }[]
  > {
    const [identityRow] = await this.driver.db.query<{
      root_public_key: string | null;
    }>("SELECT root_public_key FROM identity WHERE id = 1");
    const rootKey = identityRow?.root_public_key ?? null;

    return this.driver.db.query(
      `SELECT m.space_id, m.public_key, m.name, m.avatar, m.added_at
         FROM space_members m
         JOIN spaces s ON s.id = m.space_id
         LEFT JOIN devices d ON d.public_key = m.public_key
        WHERE m.space_id = ?
          ${opts.includeArchived ? "" : "AND m.archived_at IS NULL"}
          AND (s.personal = 0 OR (? IS NOT NULL AND d.root_key = ?))
        ORDER BY m.added_at`,
      [spaceId, rootKey, rootKey],
    );
  }

  /**
   * Publish this person's device certificates into a space and make every one
   * of their devices a member of it.
   *
   * Called on space creation, on accepting an invite, and once per space when
   * a new device is linked — the three moments at which "my devices" and "the
   * spaces I'm in" can drift apart. Idempotent: it emits only the `device_add`
   * and `member_add` ops the space's log is missing, so repeated calls after a
   * partial failure converge instead of stacking duplicates.
   */
  private async enrollOwnDevices(spaceId: string): Promise<void> {
    const certs = await this.getOwnDeviceCerts();
    if (certs.length === 0) return;

    const identity = await this.identity.get();
    const published = await this.getPublishedDeviceKeys(spaceId);
    const memberRows = await this.driver.db.query<{ public_key: string }>(
      "SELECT public_key FROM space_members WHERE space_id = ?",
      [spaceId],
    );
    const members = new Set(memberRows.map((r) => r.public_key));

    for (const cert of certs) {
      if (!published.has(cert.deviceKey)) {
        await this.emitSpaceOp(spaceId, {
          op: "device_add",
          rootKey: cert.rootKey,
          deviceKey: cert.deviceKey,
          cert: cert.cert,
          issuedAt: cert.issuedAt,
        });
      }
      if (members.has(cert.deviceKey)) continue;

      // A sibling device carries the same person's name; it is the same human,
      // and member_set propagates any later rename to every one of them.
      await this.driver.db.mutate(
        `INSERT INTO space_members (space_id, public_key, name, avatar, added_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(space_id, public_key) DO UPDATE SET archived_at = NULL`,
        [
          spaceId,
          cert.deviceKey,
          identity.name,
          identity.avatar,
          new Date().toISOString(),
        ],
      );
      await this.emitSpaceOp(spaceId, {
        op: "member_add",
        publicKey: cert.deviceKey,
        name: identity.name,
      });
      // member_add carries only a name, so the avatar needs its own op —
      // without it the same person would show a picture on one device and
      // initials on the next.
      if (identity.avatar) {
        await this.emitSpaceOp(spaceId, {
          op: "member_set",
          publicKey: cert.deviceKey,
          field: "avatar",
          value: identity.avatar,
        });
      }
    }
  }

  /**
   * Ensure every space this device belongs to carries its device certificate.
   * Covers the upgrade case (spaces created before device identity existed)
   * and any space adopted from a peer since the last boot.
   */
  private async backfillDeviceEnrollment(): Promise<void> {
    const identity = await this.identity.get();
    if (!identity.rootPublicKey) return;
    const rows = await this.driver.db.query<{ space_id: string }>(
      "SELECT space_id FROM space_members WHERE public_key = ?",
      [identity.publicKey],
    );
    for (const row of rows) {
      try {
        await this.enrollOwnDevices(row.space_id);
      } catch (e) {
        console.warn(
          `[Engine] device enrollment failed for space ${row.space_id}:`,
          e,
        );
      }
    }
  }

  /**
   * Build a fresh operation log for `targetPageId` from the CURRENT state of
   * `sourceId` — new block ids, new character ids, no tombstones, no drafting
   * history. Used by every copy of a page (move across spaces, fork), so a copy
   * says what it says today and cannot be replayed backwards into what it used
   * to say.
   */
  private async reoriginateContent(
    sourceId: string,
    targetPageId: string,
  ): Promise<import("@tasfer/editor/state-types").Operation[]> {
    const rebuilt = await this.rebuildBlocksFromOps(sourceId);
    if (!rebuilt) return [];

    const { blocksToOps } = await import("@tasfer/editor/sync/snapshot-diff");
    const { createIdGenerator, generatePeerId } =
      await import("@tasfer/editor/sync/id");
    const { createHLC, tickHLC } = await import("@tasfer/editor/sync/hlc");

    const peerId = generatePeerId();
    const nextId = createIdGenerator(peerId);
    let hlc = createHLC(peerId);
    const getClock = () => {
      hlc = tickHLC(hlc);
      return hlc;
    };

    return blocksToOps(rebuilt.blocks, {
      pageId: targetPageId,
      peerId,
      nextId,
      getClock,
      schema: appDataSchema,
    });
  }

  /** Whether a space admits only this person's own devices. */
  private async isPersonalSpace(spaceId: string): Promise<boolean> {
    const [row] = await this.driver.db.query<{ personal: number }>(
      "SELECT personal FROM spaces WHERE id = ?",
      [spaceId],
    );
    return row?.personal === 1;
  }

  /**
   * Members of a space this replica cannot resolve to one of its own devices —
   * a co-member, or a device whose certificate never arrived.
   *
   * The mirror of the gate in {@link queryVisibleMembers}, so "none foreign"
   * means exactly "the gate would admit everyone already there". Soft-removed
   * rows count too: a member who was removed still replicated the space while
   * they were in it, and for deciding whether it was ever anyone else's that
   * is the same thing as being in it now.
   *
   * A replica with no root key counts every member foreign, itself included.
   * That is the honest answer rather than an edge case — the gate keyed on a
   * null root admits nobody, so there is no sense in which such a space would
   * be this person's alone.
   */
  private async foreignMemberCount(spaceId: string): Promise<number> {
    const [identityRow] = await this.driver.db.query<{
      root_public_key: string | null;
    }>("SELECT root_public_key FROM identity WHERE id = 1");
    const rootKey = identityRow?.root_public_key ?? null;

    // Spelled out rather than negating the gate's condition: `d.root_key = ?`
    // is NULL for an uncertified member, and NOT NULL is still NULL, so a
    // negation would quietly drop exactly the rows this has to catch.
    const [row] = await this.driver.db.query<{ n: number }>(
      `SELECT COUNT(*) AS n
         FROM space_members m
         LEFT JOIN devices d ON d.public_key = m.public_key
        WHERE m.space_id = ?
          AND (? IS NULL OR d.root_key IS NULL OR d.root_key <> ?)`,
      [spaceId, rootKey, rootKey],
    );
    return row?.n ?? 0;
  }

  /** Every certificate issued under this replica's root, oldest device first. */
  private async getOwnDeviceCerts(): Promise<DeviceCert[]> {
    const [identityRow] = await this.driver.db.query<{
      root_public_key: string | null;
    }>("SELECT root_public_key FROM identity WHERE id = 1");
    const rootKey = identityRow?.root_public_key;
    if (!rootKey) return [];
    const rows = await this.driver.db.query<{
      public_key: string;
      root_key: string;
      cert: string;
      issued_at: number;
    }>("SELECT * FROM devices WHERE root_key = ? ORDER BY issued_at", [
      rootKey,
    ]);
    return rows.map((r) => ({
      deviceKey: r.public_key,
      rootKey: r.root_key,
      cert: r.cert,
      issuedAt: r.issued_at,
    }));
  }

  /** Device keys already vouched for in a space's log (any root). */
  private async getPublishedDeviceKeys(spaceId: string): Promise<Set<string>> {
    const rows = await this.driver.db.query<{ target_key: string | null }>(
      "SELECT target_key FROM ops WHERE scope_id = ? AND type = 'device_add'",
      [`space:${spaceId}`],
    );
    return new Set(
      rows
        .map((r) => r.target_key)
        .filter((key): key is string => key !== null),
    );
  }

  /**
   * Resolve device keys to the person who certified them, for callers that
   * group a member list. Keys with no known certificate map to nothing — an
   * uncertified device is displayed as its own member, which is exactly what
   * every member was before device identity existed.
   */
  private async getMemberRootKeys(
    publicKeys: string[],
  ): Promise<Map<string, string>> {
    if (publicKeys.length === 0) return new Map();
    const placeholders = publicKeys.map(() => "?").join(", ");
    const rows = await this.driver.db.query<{
      public_key: string;
      root_key: string;
    }>(
      `SELECT public_key, root_key FROM devices WHERE public_key IN (${placeholders})`,
      publicKeys,
    );
    return new Map(rows.map((r) => [r.public_key, r.root_key]));
  }

  private async getDeviceCert(publicKey: string): Promise<DeviceCert | null> {
    const [row] = await this.driver.db.query<{
      public_key: string;
      root_key: string;
      cert: string;
      issued_at: number;
    }>("SELECT * FROM devices WHERE public_key = ?", [publicKey]);
    if (!row) return null;
    return {
      deviceKey: row.public_key,
      rootKey: row.root_key,
      cert: row.cert,
      issuedAt: row.issued_at,
    };
  }

  /**
   * Cache a verified certificate. First one wins: a device key is bound to one
   * person, and re-binding it later would let a second root claim a device that
   * peers already resolved to the first.
   */
  private async storeDeviceCert(cert: DeviceCert): Promise<void> {
    await this.driver.db.mutate(
      "INSERT OR IGNORE INTO devices (public_key, root_key, cert, issued_at) VALUES (?, ?, ?, ?)",
      [cert.deviceKey, cert.rootKey, cert.cert, cert.issuedAt],
    );
    // Only our own roster is worth announcing: `device_add` ops from a shared
    // space also land here, and a co-member's device is not a device of ours.
    const [row] = await this.driver.db.query<{
      root_public_key: string | null;
    }>("SELECT root_public_key FROM identity WHERE id = 1");
    if (row?.root_public_key === cert.rootKey) this.notifyDevicesChange();
  }

  /**
   * Store a certificate over whatever this device key was bound to before.
   *
   * {@link storeDeviceCert} is first-wins so that no root can quietly claim a
   * device peers already resolved to another. Device linking is the one moment
   * that rule has to yield: it is local, user-initiated, and gated on proving
   * possession of the code. A device we already met as somebody else's — a
   * co-member of a shared space, whose `device_add` we cached under THEIR root
   * — would otherwise keep that binding, so the certificate we just issued for
   * it is dropped and it never becomes one of our own devices: no enrolment
   * into our spaces, and `isOwnDevice` false for everything it pushes back.
   */
  private async rebindDeviceCert(cert: DeviceCert): Promise<void> {
    await this.driver.db.mutate("DELETE FROM devices WHERE public_key = ?", [
      cert.deviceKey,
    ]);
    await this.storeDeviceCert(cert);
  }

  identity = {
    get: async (): Promise<Identity> => {
      await this.ensureIdentity();
      const rows = await this.driver.db.query<{
        public_key: string;
        name: string;
        avatar: string | null;
        root_public_key: string | null;
      }>(
        "SELECT public_key, name, avatar, root_public_key FROM identity WHERE id = 1",
      );

      const row = rows[0];
      return {
        publicKey: row.public_key,
        name: row.name,
        avatar: row.avatar,
        rootPublicKey: row.root_public_key,
      };
    },

    update: async (data: {
      name?: string;
      avatar?: string | null;
    }): Promise<Identity> => {
      const sets: string[] = [];
      const params: unknown[] = [];

      if (data.name !== undefined) {
        sets.push("name = ?");
        params.push(data.name);
      }
      if (data.avatar !== undefined) {
        sets.push("avatar = ?");
        params.push(data.avatar);
      }

      if (sets.length > 0) {
        await this.driver.db.mutate(
          `UPDATE identity SET ${sets.join(", ")} WHERE id = 1`,
          params,
        );
      }

      // Propagate changes to all spaces the user belongs to — for every device
      // of ours that is a member there, not just this one. Each device is its
      // own member row, and the display folds them into one person by picking
      // the most recently seen (see `groupMembersByPerson`), so leaving the
      // siblings behind would make the name others see depend on which of our
      // devices was online last. A device's note is excluded on purpose: it
      // describes one machine to its owner alone, so it has no member row to
      // travel to (see the `devices` namespace).
      const identity = await this.identity.get();
      if (data.name === undefined && data.avatar === undefined) {
        this.notifyIdentityChange();
        return identity;
      }
      const ownKeys = new Set(
        (await this.getOwnDeviceCerts()).map((c) => c.deviceKey),
      );
      ownKeys.add(identity.publicKey);
      const memberships = await this.driver.db.query<{ space_id: string }>(
        "SELECT space_id FROM space_members WHERE public_key = ? AND archived_at IS NULL",
        [identity.publicKey],
      );
      for (const { space_id } of memberships) {
        const rows = await this.driver.db.query<{ public_key: string }>(
          "SELECT public_key FROM space_members WHERE space_id = ? AND archived_at IS NULL",
          [space_id],
        );
        for (const { public_key } of rows) {
          if (!ownKeys.has(public_key)) continue;
          if (data.name !== undefined) {
            await this.spaces.updateMember(
              space_id,
              public_key,
              "name",
              data.name,
            );
          }
          if (data.avatar !== undefined) {
            await this.spaces.updateMember(
              space_id,
              public_key,
              "avatar",
              data.avatar,
            );
          }
        }
      }

      this.notifyIdentityChange();
      return identity;
    },

    onChange: (cb: () => void): (() => void) => {
      this.identityChangeListeners.add(cb);
      return () => {
        this.identityChangeListeners.delete(cb);
      };
    },
  };

  /**
   * Mirror a profile edit made on another of this person's devices into the
   * local `identity` row.
   *
   * `identity.update` publishes a rename as `member_set` against every device
   * of ours, but the row it was typed into is device-local — a sibling that
   * only updated its `space_members` projection would keep the old name and
   * push it back out the next time it enrolled into a space.
   *
   * Both the author and the subject must be devices certified under our root.
   * A co-member renaming our member row is an existing (display-only) liberty;
   * it must not become a way to rename the person on their own machine.
   */
  private async adoptOwnProfile(op: MemberSet): Promise<void> {
    const ownKeys = new Set(
      (await this.getOwnDeviceCerts()).map((c) => c.deviceKey),
    );
    if (!ownKeys.has(op.publicKey) || !ownKeys.has(op.clock.peerId)) return;

    if (op.field === "name" && typeof op.value === "string") {
      await this.driver.db.mutate("UPDATE identity SET name = ? WHERE id = 1", [
        op.value,
      ]);
    } else if (
      op.field === "avatar" &&
      (typeof op.value === "string" || op.value === null)
    ) {
      await this.driver.db.mutate(
        "UPDATE identity SET avatar = ? WHERE id = 1",
        [op.value],
      );
    } else {
      return;
    }
    this.notifyIdentityChange();
  }

  // ---------------------------------------------------------------------------
  // Devices
  // ---------------------------------------------------------------------------
  //
  // The person's own machines, and the labels that tell them apart. A label
  // belongs to the person rather than to the machine it names — the point of
  // writing one is that the OTHER devices can then say which device this is —
  // so it lives in the person-private register (see `own_prefs`) and reaches
  // every device of theirs and no co-member.

  devices = {
    list: async (): Promise<DeviceInfo[]> => {
      const identity = await this.identity.get();
      const certs = await this.getOwnDeviceCerts();
      const notes = await this.getDeviceNotes();
      const paused = await this.getPausedPeerKeys();
      const contact = await this.getPeerContact(
        certs.map((cert) => cert.deviceKey),
      );
      return certs.map((cert) => {
        const seen = contact.get(cert.deviceKey);
        return {
          publicKey: cert.deviceKey,
          note: notes.get(cert.deviceKey) ?? "",
          linkedAt: new Date(cert.issuedAt).toISOString(),
          current: cert.deviceKey === identity.publicKey,
          // Reported for the device answering too: a register naming it was
          // written by another of this person's machines, and that machine is
          // refusing it right now — which is worth saying plainly rather than
          // leaving this device to look broken.
          syncPaused: paused.has(cert.deviceKey),
          lastSeen: seen?.lastSeen ?? null,
          lastSyncedAt: seen?.lastSyncedAt ?? null,
        };
      });
    },

    setNote: async (publicKey: string, note: string): Promise<void> => {
      const certs = await this.getOwnDeviceCerts();
      if (!certs.some((cert) => cert.deviceKey === publicKey)) {
        throw new Error(`${publicKey.slice(0, 8)} is not one of your devices`);
      }
      // Through `prefs.set`, which is what pushes the register to the siblings
      // and stamps it so a note written on two devices at once resolves the
      // same way everywhere.
      await this.prefs.set(deviceNoteKey(publicKey), note);
      this.notifyDevicesChange();
    },

    onChange: (cb: () => void): (() => void) => {
      this.deviceChangeListeners.add(cb);
      return () => {
        this.deviceChangeListeners.delete(cb);
      };
    },
  };

  /** Every device note this replica holds, by the device key it describes. */
  private async getDeviceNotes(): Promise<Map<string, string>> {
    const rows = await this.driver.db.query<{ key: string; value: string }>(
      "SELECT key, value FROM own_prefs WHERE key LIKE ?",
      [`${DEVICE_NOTE_PREFIX}%`],
    );
    const notes = new Map<string, string>();
    for (const row of rows) {
      const note = parseJson(row.value);
      if (typeof note === "string") {
        notes.set(row.key.slice(DEVICE_NOTE_PREFIX.length), note);
      }
    }
    return notes;
  }

  private notifyDevicesChange() {
    for (const cb of this.deviceChangeListeners) cb();
  }

  /**
   * Adopt the note this device kept back when a note never left the machine it
   * was typed on.
   *
   * Seeded, not set: the person wrote it at some moment this database never
   * recorded, so it must lose to every dated decision — including one already
   * made on another device and still in flight to us. Runs on every boot and
   * does nothing after the first, since a seed only writes into an empty
   * register.
   */
  private async adoptLegacyDeviceNote(): Promise<void> {
    const [row] = await this.driver.db.query<{
      public_key: string;
      device_description: string;
    }>("SELECT public_key, device_description FROM identity WHERE id = 1");
    const note = row?.device_description?.trim();
    if (!note) return;
    await this.prefs.seed(deviceNoteKey(row.public_key), note);
  }

  // ---------------------------------------------------------------------------
  // Peers
  // ---------------------------------------------------------------------------

  peers = {
    list: async (): Promise<Peer[]> => {
      const rows = await this.driver.db.query<{
        public_key: string;
        name: string | null;
        trusted: number;
        last_seen: number | null;
      }>(
        "SELECT public_key, name, trusted, last_seen FROM peers ORDER BY name",
      );

      return rows.map((r) => ({
        publicKey: r.public_key,
        name: r.name ?? "",
        trusted: r.trusted === 1,
        lastSeen: r.last_seen ? new Date(r.last_seen).toISOString() : null,
      }));
    },

    trust: async (
      publicKey: string,
      name?: string,
      sharedKey?: string,
    ): Promise<Peer> => {
      const now = Date.now();
      await this.driver.db.mutate(
        `INSERT INTO peers (public_key, name, trusted, shared_key, last_seen) VALUES (?, ?, 1, ?, ?)
         ON CONFLICT(public_key) DO UPDATE SET trusted = 1, name = COALESCE(?, name), shared_key = COALESCE(?, shared_key), last_seen = ?`,
        [
          publicKey,
          name ?? "",
          sharedKey ?? null,
          now,
          name ?? null,
          sharedKey ?? null,
          now,
        ],
      );
      const rows = await this.driver.db.query<{
        public_key: string;
        name: string | null;
        trusted: number;
        last_seen: number | null;
      }>("SELECT * FROM peers WHERE public_key = ?", [publicKey]);
      const r = rows[0];
      return {
        publicKey: r.public_key,
        name: r.name ?? "",
        trusted: true,
        lastSeen: r.last_seen ? new Date(r.last_seen).toISOString() : null,
      };
    },

    untrust: async (publicKey: string): Promise<void> => {
      await this.driver.db.mutate(
        "UPDATE peers SET trusted = 0 WHERE public_key = ?",
        [publicKey],
      );
    },

    remove: async (publicKey: string): Promise<void> => {
      await this.driver.db.mutate("DELETE FROM peers WHERE public_key = ?", [
        publicKey,
      ]);
    },

    setSyncPaused: async (
      target: PeerTarget,
      paused: boolean,
    ): Promise<void> => {
      await this.refuseSelfPause(target, paused);
      // Through `prefs.set`: that is what stamps the decision and pushes the
      // register to this person's other devices, so pausing a peer on the
      // laptop pauses it on the phone rather than only here.
      await this.prefs.set(
        syncPauseKey(target),
        paused ? { pausedAt: Date.now() } : null,
      );
      this.notifyDevicesChange();
      // Admission is read, not polled: without this the live connection
      // survives until the next reconcile.
      await this.replicator?.refreshSpaces();
    },

    syncStatus: async (target: PeerTarget): Promise<PeerSyncStatus> => {
      const keys = await this.resolveTargetKeys(target);
      if (keys.length === 0) return { lastSyncedAt: null, unsyncedOps: null };

      const placeholders = keys.map(() => "?").join(",");
      const rows = await this.driver.db.query<{
        last_vv: string | null;
        last_vv_at: number | null;
      }>(
        `SELECT last_vv, last_vv_at FROM peers WHERE public_key IN (${placeholders})`,
        keys,
      );

      const vectors: Record<string, number>[] = [];
      let lastSyncedAt = 0;
      for (const row of rows) {
        if (!row.last_vv || !row.last_vv_at) continue;
        const parsed = parseJson(row.last_vv);
        if (!parsed || typeof parsed !== "object") continue;
        vectors.push(parsed as Record<string, number>);
        lastSyncedAt = Math.max(lastSyncedAt, row.last_vv_at);
      }
      if (vectors.length === 0) return { lastSyncedAt: null, unsyncedOps: null };

      return {
        lastSyncedAt: new Date(lastSyncedAt).toISOString(),
        unsyncedOps: countUnsyncedOps(
          mergeVersions(vectors),
          await this.localVersions(),
        ),
      };
    },
  };

  /**
   * Trust the peer a pairing just verified, and lift any sync pause on it.
   * Inviting or linking someone again asks to sync with them, so a pause kept
   * from before would leave a pairing that says it worked and syncs nothing.
   * A pause the other person set is theirs, and their side lifts it this way.
   */
  private async trustPairedPeer(peer: Peer, sharedKey: string): Promise<void> {
    await this.peers.trust(peer.publicKey, peer.name, sharedKey);

    // The device itself, and the person it belongs to when that is known.
    const cert = await this.getDeviceCert(peer.publicKey);
    const targets: PeerTarget[] = [{ publicKey: peer.publicKey }];
    if (cert) targets.push({ rootKey: cert.rootKey });

    let resumed = false;
    for (const target of targets) {
      const key = syncPauseKey(target);
      const [held] = await this.driver.db.query<{ value: string }>(
        "SELECT value FROM own_prefs WHERE key = ?",
        [key],
      );
      if (!held || (parseJson(held.value) ?? null) === null) continue;
      await this.prefs.set(key, null);
      resumed = true;
    }
    if (!resumed) return;

    this.notifyDevicesChange();
    // Pairing connects this one device by itself. The person's other devices
    // come back here, and the handshake does not wait for them.
    void this.replicator?.refreshSpaces().catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[Engine] refreshSpaces after a resume failed: ${msg}`);
    });
  }

  /**
   * The peer records the replicator admits from, with this person's sync pauses
   * folded in as `trusted: false`.
   *
   * Folded here rather than in `admittedPeers` so the transport keeps one
   * admission rule — membership grants the connection, a peer record only ever
   * takes it away — and so a pause reaches every path that rule already covers,
   * including the incoming one. A paused key with no record of its own gets a
   * synthetic record: a peer this device never had reason to name locally is
   * still a peer it can be told to stop dialing.
   */
  private async peerRecordsForTransport(): Promise<Peer[]> {
    const records = await this.peers.list();
    const paused = await this.getPausedPeerKeys();
    if (paused.size === 0) return records;

    const named = new Set<string>();
    const out = records.map((peer) => {
      named.add(peer.publicKey);
      return paused.has(peer.publicKey) ? { ...peer, trusted: false } : peer;
    });
    for (const publicKey of paused) {
      if (named.has(publicKey)) continue;
      out.push({ publicKey, name: "", trusted: false, lastSeen: null });
    }
    return out;
  }

  /**
   * Every device key this person has paused, with each paused root expanded to
   * the devices certified under it — including ones certified since the pause,
   * which is the point of holding a person by their root.
   */
  private async getPausedPeerKeys(): Promise<Set<string>> {
    const rows = await this.driver.db.query<{ key: string; value: string }>(
      "SELECT key, value FROM own_prefs WHERE key LIKE ? OR key LIKE ?",
      [`${SYNC_PAUSE_DEVICE_PREFIX}%`, `${SYNC_PAUSE_PERSON_PREFIX}%`],
    );

    const keys = new Set<string>();
    const roots: string[] = [];
    for (const row of rows) {
      // Resuming writes null over the register rather than deleting it.
      const value = parseJson(row.value);
      if (value === null || value === undefined) continue;
      if (row.key.startsWith(SYNC_PAUSE_DEVICE_PREFIX)) {
        keys.add(row.key.slice(SYNC_PAUSE_DEVICE_PREFIX.length));
      } else {
        roots.push(row.key.slice(SYNC_PAUSE_PERSON_PREFIX.length));
      }
    }

    if (roots.length > 0) {
      const placeholders = roots.map(() => "?").join(",");
      const deviceRows = await this.driver.db.query<{ public_key: string }>(
        `SELECT public_key FROM devices WHERE root_key IN (${placeholders})`,
        roots,
      );
      for (const row of deviceRows) keys.add(row.public_key);
    }
    return keys;
  }

  /** The device keys a {@link PeerTarget} names, as far as this replica knows. */
  private async resolveTargetKeys(target: PeerTarget): Promise<string[]> {
    if ("publicKey" in target) return [target.publicKey];
    const rows = await this.driver.db.query<{ public_key: string }>(
      "SELECT public_key FROM devices WHERE root_key = ?",
      [target.rootKey],
    );
    return rows.map((r) => r.public_key);
  }

  /** Last contact and last version exchange, for the given device keys. */
  private async getPeerContact(
    publicKeys: string[],
  ): Promise<Map<string, { lastSeen: string | null; lastSyncedAt: string | null }>> {
    const out = new Map<
      string,
      { lastSeen: string | null; lastSyncedAt: string | null }
    >();
    if (publicKeys.length === 0) return out;
    const placeholders = publicKeys.map(() => "?").join(",");
    const rows = await this.driver.db.query<{
      public_key: string;
      last_seen: number | null;
      last_vv_at: number | null;
    }>(
      `SELECT public_key, last_seen, last_vv_at FROM peers WHERE public_key IN (${placeholders})`,
      publicKeys,
    );
    for (const row of rows) {
      out.set(row.public_key, {
        lastSeen: row.last_seen ? new Date(row.last_seen).toISOString() : null,
        lastSyncedAt: row.last_vv_at
          ? new Date(row.last_vv_at).toISOString()
          : null,
      });
    }
    return out;
  }

  /**
   * This replica's version vector across every scope it holds — the counterpart
   * to the vectors a peer advertises, flattened the same way (see
   * {@link mergeVersions}).
   */
  private async localVersions(): Promise<Record<string, number>> {
    const rows = await this.driver.db.query<{
      peer_id: string;
      max_clock: number;
    }>("SELECT peer_id, MAX(clock) as max_clock FROM ops GROUP BY peer_id");
    const vv: Record<string, number> = {};
    for (const row of rows) vv[row.peer_id] = row.max_clock;
    return vv;
  }

  /**
   * Refuse a pause that would name this device or this person's own root.
   *
   * Pausing yourself is not a smaller version of pausing a peer: it would cut
   * this device off from every sibling for no one's benefit. Resuming this
   * device is allowed — it is how a device paused from elsewhere gets back
   * without the one that paused it to hand.
   */
  private async refuseSelfPause(
    target: PeerTarget,
    paused: boolean,
  ): Promise<void> {
    const identity = await this.identity.get();
    if ("publicKey" in target) {
      if (paused && target.publicKey === identity.publicKey) {
        throw new Error("A device cannot pause syncing with itself");
      }
      return;
    }
    const [row] = await this.driver.db.query<{
      root_public_key: string | null;
    }>("SELECT root_public_key FROM identity WHERE id = 1");
    if (row?.root_public_key && row.root_public_key === target.rootKey) {
      throw new Error(
        "That root key is your own: pausing it would silence every device you have",
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Spaces
  // ---------------------------------------------------------------------------

  spaces = {
    list: async (): Promise<Space[]> => {
      const identity = await this.identity.get();
      const rows = await this.driver.db.query<{
        id: string;
        name: string;
        created_at: string;
        personal: number;
      }>(
        `SELECT s.* FROM spaces s
         JOIN space_members m ON m.space_id = s.id
         WHERE m.public_key = ? AND s.archived_at IS NULL
         -- Creation order, not name: a rename must not move a space. Not
         -- created_at either — that is when the space reached this device, so
         -- two devices would list the same spaces in different orders.
         -- origin_at is the same everywhere; NULL (spaces older than the
         -- op's \`at\` field) sorts first, and the id settles the rest.
         ORDER BY s.origin_at, s.id`,
        [identity.publicKey],
      );
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        createdAt: r.created_at,
        personal: r.personal === 1,
      }));
    },

    listArchived: async (): Promise<ArchivedSpaceItem[]> => {
      const identity = await this.identity.get();
      const rows = await this.driver.db.query<{
        id: string;
        name: string;
        archived_at: string;
      }>(
        `SELECT s.id, s.name, s.archived_at FROM spaces s
         JOIN space_members m ON m.space_id = s.id
         WHERE m.public_key = ? AND s.archived_at IS NOT NULL
         ORDER BY s.archived_at DESC, s.name`,
        [identity.publicKey],
      );
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        archivedAt: r.archived_at,
      }));
    },

    listHistory: async (): Promise<SpaceHistoryEntry[]> => {
      const identity = await this.identity.get();
      const spaces = await this.driver.db.query<{
        id: string;
        personal: number;
      }>(
        `SELECT s.id, s.personal FROM spaces s
         JOIN space_members m ON m.space_id = s.id
         WHERE m.public_key = ?`,
        [identity.publicKey],
      );
      if (spaces.length === 0) return [];

      const [identityRow] = await this.driver.db.query<{
        root_public_key: string | null;
      }>("SELECT root_public_key FROM identity WHERE id = 1");
      const ownKeys = new Set(
        (await this.getOwnDeviceCerts()).map((c) => c.deviceKey),
      );
      ownKeys.add(identity.publicKey);
      const deviceRoots = new Map(
        (
          await this.driver.db.query<{ public_key: string; root_key: string }>(
            "SELECT public_key, root_key FROM devices",
          )
        ).map((d) => [d.public_key, d.root_key]),
      );

      const deviceNotes = await this.getDeviceNotes();

      const out: SpaceHistoryEntry[] = [];
      for (const space of spaces) {
        // Only the settings op types: a space log is mostly page ops.
        const rows = await this.driver.db.query<{
          data: Uint8Array;
          timestamp: number;
        }>(
          `SELECT data, timestamp FROM ops
           WHERE scope_id = ? AND type IN ('space_set', 'member_add')
           ORDER BY clock, peer_id`,
          [`space:${space.id}`],
        );
        const ops: StoredSpaceOp[] = [];
        for (const r of rows) {
          try {
            ops.push({
              op: JSON.parse(new TextDecoder().decode(r.data)),
              storedAt: r.timestamp,
            });
          } catch {
            /* skip corrupted */
          }
        }
        // Former members too: a change keeps its author after they leave.
        const members = await this.driver.db.query<{
          public_key: string;
          name: string;
        }>(
          "SELECT public_key, name FROM space_members WHERE space_id = ?",
          [space.id],
        );
        out.push(
          ...buildSpaceHistory({
            spaceId: space.id,
            personal: space.personal === 1,
            ops,
            memberNames: new Map(
              members
                .filter((m) => m.name !== "")
                .map((m) => [m.public_key, m.name]),
            ),
            deviceRoots,
            deviceNotes,
            ownKeys,
            ownRoot: identityRow?.root_public_key ?? null,
          }),
        );
      }
      return out;
    },

    get: async (id: string): Promise<Space & { members: SpaceMember[] }> => {
      const spaceRows = await this.driver.db.query<{
        id: string;
        name: string;
        created_at: string;
        personal: number;
      }>("SELECT * FROM spaces WHERE id = ?", [id]);

      if (spaceRows.length === 0) throw new Error(`Space not found: ${id}`);
      const s = spaceRows[0];

      // Soft-removed members stay in this list for display (unlike the
      // transport's view), but the personal-space gate still applies: a key
      // this replica's root never certified is not a member of a personal
      // space, so it must not be rendered as one either.
      const memberRows = await this.queryVisibleMembers(id, {
        includeArchived: true,
      });
      const rootKeys = await this.getMemberRootKeys(
        memberRows.map((m) => m.public_key),
      );
      const paused = await this.getPausedPeerKeys();

      return {
        id: s.id,
        name: s.name,
        createdAt: s.created_at,
        personal: s.personal === 1,
        members: memberRows.map((m) => ({
          spaceId: m.space_id,
          publicKey: m.public_key,
          name: m.name,
          avatar: m.avatar,
          addedAt: m.added_at,
          rootKey: rootKeys.get(m.public_key) ?? null,
          syncPaused: paused.has(m.public_key),
        })),
      };
    },

    create: async (
      name: string,
      options?: { personal?: boolean },
    ): Promise<Space> => {
      const id = nanoid(10);
      const now = new Date().toISOString();
      const identity = await this.identity.get();
      const personal = options?.personal === true;

      await this.driver.db.mutate(
        "INSERT INTO spaces (id, name, created_at, personal) VALUES (?, ?, ?, ?)",
        [id, name, now, personal ? 1 : 0],
      );

      await this.driver.db.mutate(
        "INSERT INTO space_members (space_id, public_key, name, added_at) VALUES (?, ?, ?, ?)",
        [id, identity.publicKey, identity.name, now],
      );

      // Generate CRDT ops
      await this.emitSpaceOp(id, {
        op: "space_set",
        field: "name",
        value: name,
      });

      // `personal` has to travel with the space, not stay local: your other
      // devices learn about this space from its ops alone, and a sibling that
      // materialized it without the flag would treat it as an ordinary shared
      // space — gate off, invites allowed. Emitted only when true, since the
      // flag is one-way and nothing ever clears it.
      if (personal) {
        await this.emitSpaceOp(id, {
          op: "space_set",
          field: "personal",
          value: true,
        });
      }
      await this.refreshSpaceOrigin(id);

      await this.emitSpaceOp(id, {
        op: "member_add",
        publicKey: identity.publicKey,
        name: identity.name,
      });

      // A space created after other devices were linked must reach them too,
      // or "all your spaces" would silently mean "the ones that existed when
      // you linked". enrollOwnDevices covers this device and every sibling.
      await this.enrollOwnDevices(id);

      return { id, name, createdAt: now, personal };
    },

    canMakePersonal: async (id: string): Promise<boolean> => {
      if (await this.isPersonalSpace(id)) return false;
      return (await this.foreignMemberCount(id)) === 0;
    },

    makePersonal: async (id: string): Promise<void> => {
      if (await this.isPersonalSpace(id)) return;

      // Revoked before the check rather than after it. An outstanding code is
      // a join that has not happened yet, and one completing between a check
      // and the flip would land a co-member in a space already promising it
      // has none. Killing the code first is what leaves no such window.
      await this.pairing.revokeInvite(id);

      if ((await this.foreignMemberCount(id)) > 0) {
        throw new Error(
          `Space ${id} has members that are not your devices: it cannot be made personal`,
        );
      }

      await this.driver.db.mutate("UPDATE spaces SET personal = 1 WHERE id = ?", [
        id,
      ]);
      await this.emitSpaceOp(id, {
        op: "space_set",
        field: "personal",
        value: true,
      });
      this.notifySpaceChange(id);
    },

    rename: async (id: string, name: string): Promise<void> => {
      await this.driver.db.mutate("UPDATE spaces SET name = ? WHERE id = ?", [
        name,
        id,
      ]);
      await this.emitSpaceOp(id, {
        op: "space_set",
        field: "name",
        value: name,
      });
      this.notifySpaceChange(id);
    },

    archive: async (id: string): Promise<void> => {
      await this.setArchiveState(id, new Date().toISOString());
    },

    unarchive: async (id: string): Promise<void> => {
      await this.setArchiveState(id, null);
    },

    updateMember: async (
      spaceId: string,
      publicKey: string,
      field: string,
      value: unknown,
    ): Promise<void> => {
      await this.emitSpaceOp(spaceId, {
        op: "member_set",
        publicKey,
        field,
        value,
      });
      const memberFieldMap: Record<string, string> = {
        name: "name",
        avatar: "avatar",
      };
      const col = memberFieldMap[field];
      if (col) {
        await this.driver.db.mutate(
          `UPDATE space_members SET ${col} = ? WHERE space_id = ? AND public_key = ?`,
          [value, spaceId, publicKey],
        );
      }
      if (field === "name") {
        await this.driver.db.mutate(
          "UPDATE peers SET name = ? WHERE public_key = ?",
          [value, publicKey],
        );
      }
      this.notifySpaceChange(spaceId);
    },

    onChange: (cb: (spaceId: string) => void): (() => void) => {
      this.spaceChangeListeners.add(cb);
      return () => {
        this.spaceChangeListeners.delete(cb);
      };
    },
  };

  // ---------------------------------------------------------------------------
  // Person-private space state (archive)
  // ---------------------------------------------------------------------------
  //
  // Archiving a space files it away in one person's sidebar; the other members
  // keep theirs. That makes it the one piece of space state that must NOT go
  // into the space's op log, where every member would read it — and equally
  // must not stay on the machine it was typed into, since the person's devices
  // are replicas of each other. It travels between them as `own-state` (see
  // sync.ts), an LWW register per space stamped with the deciding device.

  /**
   * Record an archive decision made here and tell this person's other devices.
   *
   * The stamp comes off the wall clock, so a decision always outranks whatever
   * the register held — including the 0 that an install predating this carries.
   */
  private async setArchiveState(
    spaceId: string,
    archivedAt: string | null,
  ): Promise<void> {
    const identity = await this.identity.get();
    const stamp = Date.now();
    await this.driver.db.mutate(
      "UPDATE spaces SET archived_at = ?, archive_stamp = ?, archive_by = ? WHERE id = ?",
      [archivedAt, stamp, identity.publicKey, spaceId],
    );
    // Announce before reacting: archiving tears connections down, and the one
    // device that must hear about it first is the one this is a decision for.
    await this.replicator?.pushOwnState({
      spaces: [{ spaceId, archivedAt, stamp, by: identity.publicKey }],
    });
    await this.afterArchiveChange(spaceId, archivedAt);

    // A restored space may be one no sibling has ever been a member of — an
    // archived space is skipped when a device is linked (see
    // {@link enrollPriorSpaces}), and replication only ever reaches members.
    // Restoring it is therefore also the moment to enrol them, exactly as
    // `spaces.create` does. Idempotent, so a space they are already in costs
    // two lookups and emits nothing.
    if (archivedAt === null) await this.enrollOwnDevices(spaceId);
  }

  /**
   * Merge the archive registers a sibling device sent, the newest decision per
   * space winning.
   *
   * Spaces this device has never seen are skipped: there is no row to hold the
   * flag, and materializing one from a bare id would put a nameless, empty
   * space in the sidebar. Nothing is lost — a sibling re-sends its whole set on
   * every handshake, so the state lands as soon as the space itself does.
   */
  private async applyOwnSpaceStates(states: OwnSpaceState[]): Promise<void> {
    for (const state of states) {
      const rows = await this.driver.db.query<{
        archived_at: string | null;
        archive_stamp: number;
        archive_by: string | null;
      }>(
        "SELECT archived_at, archive_stamp, archive_by FROM spaces WHERE id = ?",
        [state.spaceId],
      );
      if (rows.length === 0) continue;
      const local = rows[0];
      if (
        !decisionWins(state, {
          stamp: local.archive_stamp,
          by: local.archive_by,
        })
      ) {
        continue;
      }

      const flips =
        (local.archived_at === null) !== (state.archivedAt === null);
      await this.driver.db.mutate(
        "UPDATE spaces SET archived_at = ?, archive_stamp = ?, archive_by = ? WHERE id = ?",
        [state.archivedAt, state.stamp, state.by, state.spaceId],
      );
      // A newer stamp for the state we are already in is worth recording but
      // not worth reacting to — otherwise every handshake would tear the
      // transport down and rebuild it.
      if (flips) await this.afterArchiveChange(state.spaceId, state.archivedAt);
    }
  }

  /**
   * React to the archive flag flipping, whichever device decided it: an
   * archived space stops replicating and mints no invites, a restored one
   * reconnects and catches up through the normal handshake.
   */
  private async afterArchiveChange(
    spaceId: string,
    archivedAt: string | null,
  ): Promise<void> {
    if (archivedAt !== null) await this.pairing.revokeInvite(spaceId);
    await this.replicator?.refreshSpaces();
    this.notifySpaceChange(spaceId);
  }

  /**
   * The archive decisions this device holds, for every space it is a member of.
   *
   * Undecided spaces (stamp 0) are left out: they lose to everything, including
   * each other, so sending them would be a message that says nothing about most
   * of the sidebar.
   */
  private async getOwnSpaceStates(): Promise<OwnSpaceState[]> {
    const identity = await this.identity.get();
    const rows = await this.driver.db.query<{
      id: string;
      archived_at: string | null;
      archive_stamp: number;
      archive_by: string | null;
    }>(
      `SELECT s.id, s.archived_at, s.archive_stamp, s.archive_by FROM spaces s
         JOIN space_members m ON m.space_id = s.id
        WHERE m.public_key = ? AND s.archive_stamp > 0`,
      [identity.publicKey],
    );
    return rows.map((r) => ({
      spaceId: r.id,
      archivedAt: r.archived_at,
      stamp: r.archive_stamp,
      by: r.archive_by,
    }));
  }

  // ---------------------------------------------------------------------------
  // Person-private preferences
  // ---------------------------------------------------------------------------
  //
  // The same channel as the archive register, generalized: a keyed store of
  // decisions that belong to the person rather than to any space. Sidebar
  // arrangement and "already read this walkthrough" flags are the cases —
  // co-members must not see them, and the person's other devices must.
  //
  // Values are opaque JSON here. Interpreting them is the app layer's business
  // (see app/contexts/OwnPrefsContext), which keeps a new preference from being
  // a change to the engine, the RPC schema and the wire all at once.

  prefs = {
    getAll: async (): Promise<Record<string, unknown>> => {
      const rows = await this.driver.db.query<{ key: string; value: string }>(
        "SELECT key, value FROM own_prefs",
      );
      const out: Record<string, unknown> = {};
      for (const row of rows) {
        const parsed = parseJson(row.value);
        // A value this build cannot parse is a value a NEWER build wrote. Skip
        // it rather than dropping the row: the register keeps its stamp, so the
        // newer device stays the authority instead of losing to our silence.
        if (parsed !== undefined) out[row.key] = parsed;
      }
      return out;
    },

    set: async (key: string, value: unknown): Promise<void> => {
      const identity = await this.identity.get();
      const encoded = JSON.stringify(value ?? null);
      const stamp = await this.withOwnPrefsLock(async () => {
        // Never behind the decision it replaces: a device whose clock runs
        // slow would otherwise make a choice that loses to the one it was
        // looking at — a paused device resuming itself is exactly that case.
        // Read and write inside the lock: two saves that both read the same
        // stamp would write the same one, and a sibling would then keep the
        // first value while this device keeps the second.
        const [held] = await this.driver.db.query<{ stamp: number }>(
          "SELECT stamp FROM own_prefs WHERE key = ?",
          [key],
        );
        const next = Math.max(Date.now(), (held?.stamp ?? 0) + 1);
        await this.driver.db.mutate(
          `INSERT INTO own_prefs (key, value, stamp, by) VALUES (?, ?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = ?, stamp = ?, by = ?`,
          [
            key,
            encoded,
            next,
            identity.publicKey,
            encoded,
            next,
            identity.publicKey,
          ],
        );
        return next;
      });
      await this.replicator?.pushOwnState({
        prefs: [{ key, value: encoded, stamp, by: identity.publicKey }],
      });
      // Every tab shares one engine, so the tab that did not make the change
      // still has to hear about it.
      this.notifyPrefsChange({ [key]: value ?? null });
    },

    seed: async (key: string, value: unknown): Promise<boolean> => {
      const identity = await this.identity.get();
      const encoded = JSON.stringify(value ?? null);
      const seeded = await this.withOwnPrefsLock(async () => {
        const rows = await this.driver.db.query<{ key: string }>(
          "SELECT key FROM own_prefs WHERE key = ?",
          [key],
        );
        if (rows.length > 0) return false;
        // Stamp 1, not now: this value was decided at some unrecorded past
        // moment, so every real decision — including one already made on
        // another device and still in flight to us — has to outrank it. Above
        // 0 so it is still announced rather than treated as "never decided".
        await this.driver.db.mutate(
          "INSERT INTO own_prefs (key, value, stamp, by) VALUES (?, ?, 1, ?)",
          [key, encoded, identity.publicKey],
        );
        return true;
      });
      if (!seeded) return false;
      await this.replicator?.pushOwnState({
        prefs: [{ key, value: encoded, stamp: 1, by: identity.publicKey }],
      });
      this.notifyPrefsChange({ [key]: value ?? null });
      return true;
    },

    onChange: (
      cb: (changed: Record<string, unknown>) => void,
    ): (() => void) => {
      this.prefsChangeListeners.add(cb);
      return () => {
        this.prefsChangeListeners.delete(cb);
      };
    },
  };

  /** The preference registers this device holds, for a sibling to merge. */
  private async getOwnPrefs(): Promise<OwnPref[]> {
    const rows = await this.driver.db.query<{
      key: string;
      value: string;
      stamp: number;
      by: string | null;
    }>("SELECT key, value, stamp, by FROM own_prefs WHERE stamp > 0");
    return rows.map((r) => ({
      key: r.key,
      value: r.value,
      stamp: r.stamp,
      by: r.by,
    }));
  }

  /**
   * Merge the preference registers a sibling sent, the newest decision per key
   * winning.
   *
   * Unknown keys are stored, not dropped: they belong to a build one of this
   * person's devices is already running, and discarding them would make this
   * device silently undo that device's choices on every handshake.
   */
  private async applyOwnPrefs(prefs: OwnPref[]): Promise<void> {
    const changed = await this.withOwnPrefsLock(() =>
      this.mergeOwnPrefs(prefs),
    );
    if (Object.keys(changed).length > 0) this.notifyPrefsChange(changed);
    const keys = Object.keys(changed);
    if (
      keys.some((key) => key.startsWith(DEVICE_NOTE_PREFIX)) ||
      keys.some(isSyncPauseKey)
    ) {
      this.notifyDevicesChange();
    }
    // A pause decided on another of this person's devices is a decision about
    // who this one connects to, so it has to reach the transport on arrival —
    // the same follow-up a locally made pause does (see peers.setSyncPaused).
    if (keys.some(isSyncPauseKey)) {
      await this.replicator?.refreshSpaces().catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        console.error(`[Engine] refreshSpaces after sync pause failed: ${msg}`);
      });
    }
  }

  /**
   * Merge a sibling's registers into the table, returning the keys whose value
   * changed. Runs inside the own-prefs lock (see `applyOwnPrefs`).
   */
  private async mergeOwnPrefs(
    prefs: OwnPref[],
  ): Promise<Record<string, unknown>> {
    const changed: Record<string, unknown> = {};
    for (const pref of prefs) {
      const rows = await this.driver.db.query<{
        value: string;
        stamp: number;
        by: string | null;
      }>("SELECT value, stamp, by FROM own_prefs WHERE key = ?", [pref.key]);
      const local = rows[0];
      if (local && !decisionWins(pref, local)) continue;
      await this.driver.db.mutate(
        `INSERT INTO own_prefs (key, value, stamp, by) VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = ?, stamp = ?, by = ?`,
        [
          pref.key,
          pref.value,
          pref.stamp,
          pref.by,
          pref.value,
          pref.stamp,
          pref.by,
        ],
      );
      // Announce only what a tab can act on. A value we cannot parse is still
      // worth holding (a sibling on a newer build wrote it) but there is
      // nothing here that could render it.
      const parsed = parseJson(pref.value);
      if (parsed !== undefined && pref.value !== local?.value) {
        changed[pref.key] = parsed;
      }
    }
    return changed;
  }

  /**
   * Run one own-prefs read-then-write after every earlier one has finished.
   * Per engine instance, and only around the database steps: the push to
   * siblings and the change notices run after it, so a slow network or a
   * listener that saves a pref of its own never holds the queue.
   */
  private withOwnPrefsLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.ownPrefsQueue.then(fn, fn);
    this.ownPrefsQueue = run.catch(() => {});
    return run;
  }

  private notifyPrefsChange(changed: Record<string, unknown>) {
    for (const cb of this.prefsChangeListeners) cb(changed);
  }

  // ---------------------------------------------------------------------------
  // Pairing
  // ---------------------------------------------------------------------------

  pairing = {
    createInvite: async (
      spaceId: string,
      ttlMs: number,
    ): Promise<SpaceInvite> => {
      // Enforced here, not in the UI. An invite code is a self-describing blob
      // anyone can construct (see app/inviteCode.ts), so hiding the button
      // would hide the affordance without removing the capability — and the
      // guarantee a personal space makes is that this capability does not
      // exist for it at all.
      if (await this.isPersonalSpace(spaceId)) {
        throw new Error(
          `Space ${spaceId} is personal: it admits only your own devices and cannot be invited into`,
        );
      }

      // One pending invite per space — replacing revokes the previous one
      await this.pairing.revokeInvite(spaceId);

      const secretBytes = new Uint8Array(32);
      crypto.getRandomValues(secretBytes);
      const secret = bytesToHex(secretBytes);
      const expiresAt = Date.now() + ttlMs;

      await this.driver.db.mutate(
        "INSERT INTO invites (secret, space_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
        [secret, spaceId, new Date().toISOString(), expiresAt],
      );
      const invite = { secret, spaceId, expiresAt };
      try {
        await this.listenForInvite(invite);
      } catch (e) {
        // Offline is fine — the invite stays valid; waitForPeer and startup
        // resume re-arm listening.
        console.warn("[Engine] invite created but listening failed:", e);
      }
      return invite;
    },

    getInvite: async (spaceId: string): Promise<SpaceInvite | null> => {
      const [row] = await this.driver.db.query<{
        secret: string;
        expires_at: number;
      }>("SELECT secret, expires_at FROM invites WHERE space_id = ?", [
        spaceId,
      ]);
      if (!row) return null;
      if (row.expires_at <= Date.now()) {
        await this.pairing.revokeInvite(spaceId);
        return null;
      }
      return { secret: row.secret, spaceId, expiresAt: row.expires_at };
    },

    revokeInvite: async (spaceId: string): Promise<void> => {
      const rows = await this.driver.db.query<{ secret: string }>(
        "SELECT secret FROM invites WHERE space_id = ?",
        [spaceId],
      );
      await this.driver.db.mutate("DELETE FROM invites WHERE space_id = ?", [
        spaceId,
      ]);
      for (const row of rows) {
        this.inviteObservers.delete(row.secret);
        await this.replicator?.cancelPairing(row.secret);
      }
    },

    waitForPeer: async (
      invite: SpaceInvite,
      callbacks?: PairCallbacks,
    ): Promise<void> => {
      if (callbacks) this.inviteObservers.set(invite.secret, callbacks);
      await this.listenForInvite(invite);
    },

    acceptInvite: async (
      invite: SpaceInvite,
      callbacks?: PairCallbacks,
    ): Promise<void> => this._acceptInvite(invite, callbacks),

    cancel: async (invite: SpaceInvite): Promise<void> => {
      // Past this point linking finishes in the background, whatever became of
      // the screen that started it. The code's expiry still ends it.
      if (this.replicator?.isAwaitingEnrolment(invite.secret)) return;
      this.inviteObservers.delete(invite.secret);
      // The device that used this code may have dropped before the account
      // reached it, and comes back here for it. Nobody else can use the code.
      if (this.replicator?.closeToNewDevices(invite.secret)) return;
      if (this.replicator) await this.replicator.cancelPairing(invite.secret);
    },

    createDeviceLink: async (ttlMs: number): Promise<SpaceInvite> => {
      // Reuses the invites table with a sentinel space id: `space_id` is UNIQUE,
      // so this also enforces one pending device link at a time, which is what
      // we want for a code that grants the whole account.
      await this.pairing.revokeDeviceLink();

      const secretBytes = new Uint8Array(32);
      crypto.getRandomValues(secretBytes);
      const secret = bytesToHex(secretBytes);
      const expiresAt = Date.now() + ttlMs;

      await this.driver.db.mutate(
        "INSERT INTO invites (secret, space_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
        [secret, DEVICE_LINK_SCOPE, new Date().toISOString(), expiresAt],
      );
      const invite = { secret, spaceId: DEVICE_LINK_SCOPE, expiresAt };
      try {
        await this.listenForDeviceLink(invite);
      } catch (e) {
        console.warn("[Engine] device link created but listening failed:", e);
      }
      return invite;
    },

    getDeviceLink: async (): Promise<SpaceInvite | null> => {
      const [row] = await this.driver.db.query<{
        secret: string;
        expires_at: number;
      }>("SELECT secret, expires_at FROM invites WHERE space_id = ?", [
        DEVICE_LINK_SCOPE,
      ]);
      if (!row) return null;
      if (row.expires_at <= Date.now()) {
        await this.pairing.revokeDeviceLink();
        return null;
      }
      return {
        secret: row.secret,
        spaceId: DEVICE_LINK_SCOPE,
        expiresAt: row.expires_at,
      };
    },

    revokeDeviceLink: async (): Promise<void> => {
      const rows = await this.driver.db.query<{ secret: string }>(
        "SELECT secret FROM invites WHERE space_id = ?",
        [DEVICE_LINK_SCOPE],
      );
      await this.driver.db.mutate("DELETE FROM invites WHERE space_id = ?", [
        DEVICE_LINK_SCOPE,
      ]);
      for (const row of rows) {
        this.inviteObservers.delete(row.secret);
        await this.replicator?.cancelPairing(row.secret);
      }
    },

    waitForDevice: async (
      invite: SpaceInvite,
      callbacks?: PairCallbacks,
    ): Promise<void> => {
      if (callbacks) this.inviteObservers.set(invite.secret, callbacks);
      await this.listenForDeviceLink(invite);
    },

    acceptDeviceLink: async (
      invite: SpaceInvite,
      callbacks?: PairCallbacks,
    ): Promise<void> => {
      const identity = await this.identity.get();
      await this.startAcceptingLink(invite, callbacks, (theirs) =>
        settleLinkProfile(
          theirs,
          { name: identity.name, avatar: identity.avatar },
          callbacks?.onChooseName,
        ),
      );
    },
  };

  /**
   * Accept a device link, on the device entering the code.
   *
   * Once the code is accepted the link is written down until the account
   * arrives, so closing the app in between does not strand the device: it picks
   * the link up on the next start (see {@link resumeAcceptedLink}).
   */
  private async startAcceptingLink(
    invite: SpaceInvite,
    callbacks: PairCallbacks | undefined,
    settleProfile: (theirs: PeerProfile) => Promise<LinkProfile | null>,
  ): Promise<void> {
    invariant(this.replicator, "Replicator not initialized");
    const identity = await this.identity.get();
    const privateKey = await this.getPrivateKey();
    let kept: LinkProfile | null = null;

    await this.replicator.startPairing({
      invite,
      role: "acceptor",
      mode: "device",
      localAvatar: identity.avatar,
      settleProfile: async (theirs) => (kept = await settleProfile(theirs)),
      localPublicKey: identity.publicKey,
      localName: identity.name,
      privateKey,
      callbacks: {
        onConnected: callbacks?.onConnected,
        onReconnecting: callbacks?.onReconnecting,
        onPeerIdentity: callbacks?.onPeerIdentity,
        onComplete: async (peer) => {
          // Trust only; the enrolment payload that follows carries the root
          // identity and space rows this device needs.
          const sharedKey = await deriveSharedSignalingKey(
            invite.secret,
            identity.publicKey,
            peer.publicKey,
          );
          await this.trustPairedPeer(peer, sharedKey);
          await this.driver.db.mutate(
            `INSERT OR REPLACE INTO invites (secret, space_id, created_at, expires_at, profile)
             VALUES (?, ?, ?, ?, ?)`,
            [
              invite.secret,
              ACCEPTED_LINK_SCOPE,
              new Date().toISOString(),
              invite.expiresAt,
              kept ? JSON.stringify(kept) : null,
            ],
          );
          callbacks?.onComplete?.(peer);
        },
        onError: callbacks?.onError,
      },
      applyDeviceLink: async (payload) => {
        await this.applyDeviceLink(payload);
        if (kept) await this.keepLinkProfile(kept, payload.profile);
        await this.driver.db.mutate("DELETE FROM invites WHERE secret = ?", [
          invite.secret,
        ]);
        callbacks?.onEnrolled?.();
      },
    });
  }

  /**
   * Go on with a link this device had accepted when the app closed. The name
   * was settled back then, so nothing is asked again.
   */
  private async resumeAcceptedLink(
    invite: SpaceInvite,
    profile: string | null,
  ): Promise<void> {
    const kept = profile ? (parseJson(profile) as LinkProfile) : null;
    await this.startAcceptingLink(invite, undefined, async () => kept ?? null);
  }

  /**
   * UI callbacks attached to a listening invite (latest attach wins).
   * Sessions are engine-owned and outlive any dialog; observers only add
   * feedback, looked up at fire time so a dead tab's callbacks are skipped.
   */
  private inviteObservers = new Map<string, PairCallbacks>();

  /** In-flight session starts, so concurrent callers share one attempt. */
  private inviteListens = new Map<string, Promise<void>>();

  /**
   * Ensure a pairing session is listening for acceptors of this invite
   * (inviter side). Idempotent; runs multi-peer until the invite expires or
   * is revoked.
   */
  private listenForInvite = async (invite: SpaceInvite): Promise<void> => {
    if (this.replicator?.isPairingActive(invite.secret)) return;
    const pending = this.inviteListens.get(invite.secret);
    if (pending) return pending;
    const listen = this.startInviteSession(invite).finally(() => {
      this.inviteListens.delete(invite.secret);
    });
    this.inviteListens.set(invite.secret, listen);
    return listen;
  };

  private startInviteSession = async (invite: SpaceInvite): Promise<void> => {
    invariant(this.replicator, "Replicator not initialized");
    const identity = await this.identity.get();
    const privateKey = await this.getPrivateKey();
    const space = await this.spaces.get(invite.spaceId);
    const observer = () => this.inviteObservers.get(invite.secret);

    await this.replicator.startPairing({
      invite,
      role: "initiator",
      spaceName: space.name,
      localPublicKey: identity.publicKey,
      localName: identity.name,
      privateKey,
      callbacks: {
        onConnected: () => observer()?.onConnected?.(),
        onReconnecting: () => observer()?.onReconnecting?.(),
        onPeerIdentity: (peer) => observer()?.onPeerIdentity?.(peer),
        onComplete: async (peer) => {
          // Derive shared signaling key from pairing secret + both public keys
          const sharedKey = await deriveSharedSignalingKey(
            invite.secret,
            identity.publicKey,
            peer.publicKey,
          );
          await this.trustPairedPeer(peer, sharedKey);
          // Insert member into DB first so recomputeSharedSpaces (triggered
          // by emitSpaceOp -> addPeer) can find this peer in the space.
          await this.driver.db.mutate(
            `INSERT INTO space_members (space_id, public_key, name, added_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(space_id, public_key) DO UPDATE SET name = ?, archived_at = NULL`,
            [
              invite.spaceId,
              peer.publicKey,
              peer.name,
              new Date().toISOString(),
              peer.name,
            ],
          );
          await this.emitSpaceOp(invite.spaceId, {
            op: "member_add",
            publicKey: peer.publicKey,
            name: peer.name,
          });
          this.notifySpaceChange(invite.spaceId);
          observer()?.onComplete?.(peer);
        },
        onError: (error) => observer()?.onError?.(error),
      },
    });
  };

  /**
   * Ensure a device-link session is listening (existing-device side).
   * Same idempotence contract as {@link listenForInvite}, on its own topic.
   */
  private listenForDeviceLink = async (invite: SpaceInvite): Promise<void> => {
    if (this.replicator?.isPairingActive(invite.secret)) return;
    const pending = this.inviteListens.get(invite.secret);
    if (pending) return pending;
    const listen = this.startDeviceLinkSession(invite).finally(() => {
      this.inviteListens.delete(invite.secret);
    });
    this.inviteListens.set(invite.secret, listen);
    return listen;
  };

  private startDeviceLinkSession = async (
    invite: SpaceInvite,
  ): Promise<void> => {
    invariant(this.replicator, "Replicator not initialized");
    const identity = await this.identity.get();
    const privateKey = await this.getPrivateKey();
    const observer = () => this.inviteObservers.get(invite.secret);

    await this.replicator.startPairing({
      invite,
      role: "initiator",
      mode: "device",
      localPublicKey: identity.publicKey,
      localName: identity.name,
      privateKey,
      callbacks: {
        onConnected: () => observer()?.onConnected?.(),
        onReconnecting: () => observer()?.onReconnecting?.(),
        onPeerIdentity: (peer) => observer()?.onPeerIdentity?.(peer),
        onComplete: async (peer) => {
          const sharedKey = await deriveSharedSignalingKey(
            invite.secret,
            identity.publicKey,
            peer.publicKey,
          );
          await this.trustPairedPeer(peer, sharedKey);
          observer()?.onComplete?.(peer);
        },
        onHandover: () => observer()?.onHandover?.(),
        onError: (error) => observer()?.onError?.(error),
      },
      // Enrolment runs from here rather than onComplete: the certificate must
      // exist and be published to every space before the payload goes out, so
      // the newcomer's first sync already finds itself a member.
      issueDeviceLink: (peerPublicKey, profile) =>
        this.issueDeviceLink(peerPublicKey, observer(), profile),
    });
  };

  /**
   * Certify a new device under this person's root, enrol it into every space,
   * and assemble the payload it needs to become a peer.
   */
  private async issueDeviceLink(
    peerPublicKey: string,
    observer?: PairCallbacks,
    profile?: LinkProfile,
  ): Promise<DeviceLinkPayload | null> {
    let identity = await this.identity.get();
    const { rootPublicKey } = identity;
    const rootPrivateKey = await this.getRootPrivateKey();
    if (!rootPublicKey || !rootPrivateKey) {
      observer?.onError?.("no-root-identity");
      return null;
    }
    if (!isDeviceKeyShaped(peerPublicKey)) {
      observer?.onError?.("bad-device-key");
      return null;
    }
    // The person kept the newcomer's name. Saved here, as any rename on this
    // device is, so the devices already linked hear of it too and everything
    // below hands out the settled profile.
    if (
      profile &&
      (profile.name !== identity.name || profile.avatar !== identity.avatar)
    ) {
      identity = await this.identity.update(profile);
      if (profile.avatar) this.assetPrefetcher.noteRefs([profile.avatar]);
    }

    const cert = await issueDeviceCert(
      this.driver.crypto,
      rootPrivateKey,
      rootPublicKey,
      peerPublicKey,
      Date.now(),
    );
    await this.rebindDeviceCert(cert);

    // Publish into every space, personal ones included — a linked device that
    // only received some of them would not be this person's device, just a
    // well-connected stranger.
    const spaceRows = await this.driver.db.query<{
      id: string;
      name: string;
      personal: number;
      archived_at: string | null;
      archive_stamp: number;
      archive_by: string | null;
    }>(
      `SELECT s.id, s.name, s.personal, s.archived_at, s.archive_stamp, s.archive_by
         FROM spaces s
         JOIN space_members m ON m.space_id = s.id
        WHERE m.public_key = ?`,
      [identity.publicKey],
    );
    for (const space of spaceRows) {
      await this.enrollOwnDevices(space.id);
      this.notifySpaceChange(space.id);
    }

    return {
      rootPublicKey,
      rootPrivateKey,
      cert: cert.cert,
      issuedAt: cert.issuedAt,
      deviceCerts: (await this.getOwnDeviceCerts()).map((c) => ({
        deviceKey: c.deviceKey,
        cert: c.cert,
        issuedAt: c.issuedAt,
      })),
      spaces: spaceRows.map((s) => ({
        id: s.id,
        name: s.name,
        personal: s.personal === 1,
        archivedAt: s.archived_at,
        archiveStamp: s.archive_stamp,
        archiveBy: s.archive_by,
      })),
      profile: { name: identity.name, avatar: identity.avatar },
      prefs: await this.getOwnPrefs(),
    };
  }

  /**
   * Adopt an enrolment payload as the newly linked device.
   *
   * Writes rows only — no ops. Membership and certificates already exist as a
   * `device_add` or `member_add` in the sender's log and arrive again through
   * normal replication; this is the local bootstrap that lets replication start
   * at all, mirroring what `_acceptInvite` does for a single space.
   *
   * The profile, the archive registers and the person's preferences are the
   * exception: all live in rows no op describes, so nothing else in this
   * bootstrap can carry them. They stay in step afterwards on their own
   * channels — a rename as `member_set` (see `identity.update`), an archive or a
   * preference as `own-state` (see {@link setArchiveState}, {@link prefs}).
   *
   * The payload only travels one way, so the spaces this device already had are
   * enrolled here in the other — see {@link enrollPriorSpaces}.
   */
  private async applyDeviceLink(payload: DeviceLinkPayload): Promise<void> {
    const identity = await this.identity.get();

    const selfCert: DeviceCert = {
      rootKey: payload.rootPublicKey,
      deviceKey: identity.publicKey,
      cert: payload.cert,
      issuedAt: payload.issuedAt,
    };
    if (!(await verifyDeviceCert(this.driver.crypto, selfCert))) {
      throw new Error("Device certificate from the linking device is invalid");
    }

    await this.driver.db.mutate(
      "UPDATE identity SET root_public_key = ?, root_private_key = ? WHERE id = 1",
      [payload.rootPublicKey, payload.rootPrivateKey],
    );
    // This device already self-certified under the throwaway root it generated
    // on first boot, so the new binding has to displace that one or the device
    // stays uncertified under the identity it just adopted, locked out of its
    // own personal spaces. See {@link rebindDeviceCert}.
    await this.rebindDeviceCert(selfCert);

    // The profile belongs to the person, not the device: adopting the root key
    // without it would leave this device answering to the same identity under a
    // different name. The avatar is a content hash, so queue the bytes too —
    // nothing else will ask for them, the ops that mention it are the sender's.
    const profile = payload.profile;
    if (profile) {
      await this.driver.db.mutate(
        "UPDATE identity SET name = ?, avatar = ? WHERE id = 1",
        [profile.name, profile.avatar],
      );
      if (profile.avatar) this.assetPrefetcher.noteRefs([profile.avatar]);
      this.notifyIdentityChange();
    }
    const memberName = profile?.name ?? identity.name;
    const memberAvatar = profile?.avatar ?? identity.avatar;

    // The person's other devices come first, each with the record it takes to
    // dial it. If the device that showed the code goes away now, this one goes
    // on with any of them.

    for (const entry of payload.deviceCerts) {
      const cert: DeviceCert = {
        rootKey: payload.rootPublicKey,
        deviceKey: entry.deviceKey,
        cert: entry.cert,
        issuedAt: entry.issuedAt,
      };
      // Re-bound rather than merely cached: a sibling we already knew as
      // another person — met through a space we both belong to — carries their
      // old root here, and the payload is the authority on who it answers to
      // now. Every entry is verified under the root we just adopted.
      if (await verifyDeviceCert(this.driver.crypto, cert)) {
        await this.rebindDeviceCert(cert);
        // Never raises `trusted` on a record already here, as in `member_add`.
        if (cert.deviceKey !== identity.publicKey) {
          await this.driver.db.mutate(
            `INSERT INTO peers (public_key, name, trusted) VALUES (?, ?, 1)
             ON CONFLICT(public_key) DO NOTHING`,
            [cert.deviceKey, memberName],
          );
        }
      } else {
        console.warn(
          `[Engine] discarded unverifiable sibling cert for ${entry.deviceKey.slice(0, 8)}`,
        );
      }
    }

    const now = new Date().toISOString();
    for (const space of payload.spaces) {
      // Archive state comes from the sender rather than defaulting to active:
      // the person filed this space away, and linking a device is not a reason
      // to unfile it. A payload without the field is an older build's, where
      // every space is reported active — the previous behaviour.
      const archivedAt = space.archivedAt ?? null;
      const stamp = space.archiveStamp ?? 0;
      const by = space.archiveBy ?? null;
      // Merged by stamp like every other own-state exchange, never overwritten:
      // this device has been running and may hold the newer decision. Taking the
      // payload's outright would also reset the stamp to 0, dropping the local
      // decision from `getOwnSpaceStates` so it could never be re-propagated —
      // a space filed away here would silently unfile itself for good.
      const [local] = await this.driver.db.query<{
        archive_stamp: number;
        archive_by: string | null;
      }>("SELECT archive_stamp, archive_by FROM spaces WHERE id = ?", [
        space.id,
      ]);
      if (!local) {
        await this.driver.db.mutate(
          `INSERT INTO spaces (id, name, created_at, personal, archived_at, archive_stamp, archive_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO NOTHING`,
          [
            space.id,
            space.name,
            now,
            space.personal ? 1 : 0,
            archivedAt,
            stamp,
            by,
          ],
        );
      } else if (
        decisionWins(
          { stamp, by },
          { stamp: local.archive_stamp, by: local.archive_by },
        )
      ) {
        await this.driver.db.mutate(
          "UPDATE spaces SET archived_at = ?, archive_stamp = ?, archive_by = ? WHERE id = ?",
          [archivedAt, stamp, by, space.id],
        );
      }
      // Both this device and every sibling, so the personal-space gate has
      // something to admit before the first sync arrives.
      for (const deviceKey of [
        identity.publicKey,
        ...payload.deviceCerts.map((c) => c.deviceKey),
      ]) {
        await this.driver.db.mutate(
          `INSERT INTO space_members (space_id, public_key, name, avatar, added_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(space_id, public_key) DO UPDATE SET name = ?, avatar = ?, archived_at = NULL`,
          [
            space.id,
            deviceKey,
            memberName,
            memberAvatar,
            now,
            memberName,
            memberAvatar,
          ],
        );
      }
      this.notifySpaceChange(space.id);
    }

    // Merged rather than overwritten, and by the same rule as any other
    // own-state exchange: this device has been running, so it may hold a newer
    // decision than the one enrolling it — linking is a merge, not a handover
    // (see {@link enrollPriorSpaces} for the same point about spaces).
    if (payload.prefs?.length) await this.applyOwnPrefs(payload.prefs);

    await this.enrollPriorSpaces(
      new Set(payload.spaces.map((s) => s.id)),
      identity.publicKey,
      profile ? { name: memberName, avatar: memberAvatar } : null,
    );
  }

  /**
   * Put the chosen profile back when the other device did not take it over: an
   * older build ignores the choice and hands out its own name. Never fatal, the
   * devices are linked by now and the name can still be changed in Settings.
   */
  private async keepLinkProfile(
    kept: LinkProfile,
    received: DeviceLinkPayload["profile"],
  ): Promise<void> {
    if (received?.name === kept.name && received.avatar === kept.avatar) return;
    try {
      await this.identity.update(kept);
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      console.error(`[Engine] could not keep the chosen name: ${detail}`);
    }
  }

  /**
   * Enrol this person's devices into the spaces this device already had before
   * it was linked.
   *
   * Linking is not a handover, it is a merge: the enrolment payload only travels
   * from the existing device to the new one, so without this the new device's
   * own spaces would stay stranded on it forever. Nothing later rescues them —
   * every push and pull is filtered by shared membership
   * (`broadcastToSpacePeers`, `recomputeSharedSpaces`), so a space a sibling is
   * not a member of is one it can never be told about, however long both
   * devices stay online. This is the same move `spaces.create` makes for a
   * space created after linking, applied to the ones created before it.
   *
   * Archived spaces stay behind. Enrolling one would replicate it to every
   * sibling as an active space — ops carry no archive flag, which is why
   * `own-state` exists — unfiling what the person filed. They are picked up if
   * and when the person restores one; see {@link setArchiveState}.
   */
  private async enrollPriorSpaces(
    adopted: Set<string>,
    localPublicKey: string,
    profile: { name: string; avatar: string | null } | null,
  ): Promise<void> {
    const rows = await this.driver.db.query<{ id: string }>(
      `SELECT s.id FROM spaces s
         JOIN space_members m ON m.space_id = s.id
        WHERE m.public_key = ? AND s.archived_at IS NULL AND m.archived_at IS NULL`,
      [localPublicKey],
    );
    // A space that reaches neither list is one this device will keep to itself
    // forever, and nothing downstream reports that — the sibling simply never
    // hears the id. Both sides are logged so a missing space can be traced to
    // the filters above rather than guessed at from the sync log.
    const candidates = rows.map((r) => r.id).filter((id) => !adopted.has(id));
    console.log(
      `[Engine] prior spaces to enrol: ${candidates.length} of ${rows.length} ` +
        `(${candidates.join(", ") || "none"}); adopted ${adopted.size} from the payload`,
    );

    for (const { id } of rows) {
      if (adopted.has(id)) continue;
      // Per space, and never fatal: enrolment dials the siblings it publishes,
      // so a signaling failure here must not undo an identity this device has
      // already adopted — that would leave it linked to nothing.
      try {
        await this.enrollOwnDevices(id);
        // Enrolment wrote the sibling rows under the adopted profile, but our
        // own member row still carries the name this device answered to before
        // it was this person's — publish the profile over it.
        if (profile) {
          await this.spaces.updateMember(
            id,
            localPublicKey,
            "name",
            profile.name,
          );
          await this.spaces.updateMember(
            id,
            localPublicKey,
            "avatar",
            profile.avatar,
          );
        }
        this.notifySpaceChange(id);
        console.log(`[Engine] enrolled siblings into ${id}`);
      } catch (e) {
        const detail = e instanceof Error ? e.message : String(e);
        console.error(
          `[Engine] failed to enrol siblings into ${id.slice(0, 8)}: ${detail}`,
        );
      }
    }
  }

  private _acceptInvite = async (
    invite: SpaceInvite,
    callbacks?: PairCallbacks,
  ): Promise<void> => {
    invariant(this.replicator, "Replicator not initialized");
    const identity = await this.identity.get();
    const privateKey = await this.getPrivateKey();

    await this.replicator.startPairing({
      invite,
      role: "acceptor",
      localPublicKey: identity.publicKey,
      localName: identity.name,
      privateKey,
      callbacks: {
        onConnected: callbacks?.onConnected,
        onReconnecting: callbacks?.onReconnecting,
        onPeerIdentity: callbacks?.onPeerIdentity,
        onComplete: async (peer, spaceName) => {
          // Derive shared signaling key from pairing secret + both public keys
          const sharedKey = await deriveSharedSignalingKey(
            invite.secret,
            identity.publicKey,
            peer.publicKey,
          );
          await this.trustPairedPeer(peer, sharedKey);

          // Create the space locally from invite metadata
          const now = new Date().toISOString();
          await this.driver.db.mutate(
            `INSERT INTO spaces (id, name, created_at) VALUES (?, ?, ?)
             ON CONFLICT(id) DO NOTHING`,
            [invite.spaceId, spaceName ?? "", now],
          );
          // Add self as member
          await this.driver.db.mutate(
            `INSERT INTO space_members (space_id, public_key, name, added_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(space_id, public_key) DO UPDATE SET name = ?, archived_at = NULL`,
            [
              invite.spaceId,
              identity.publicKey,
              identity.name,
              now,
              identity.name,
            ],
          );
          // Add the initiator as member (so hello exchange can identify shared spaces)
          await this.driver.db.mutate(
            `INSERT INTO space_members (space_id, public_key, name, added_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(space_id, public_key) DO UPDATE SET name = ?, archived_at = NULL`,
            [invite.spaceId, peer.publicKey, peer.name, now, peer.name],
          );

          // Publish this person's certificates into the space we just joined,
          // and bring their other devices in with them. Without this the
          // inviter would see one member per device of ours, unable to tell
          // they are the same person.
          await this.enrollOwnDevices(invite.spaceId);

          // Accepting an invite to a space we had archived restores it — as a
          // stamped decision, not a silent column write, so the sibling that
          // still has it filed away follows us instead of archiving us back.
          // After enrolment, so the reconnect it triggers sees the full roster.
          await this.setArchiveState(invite.spaceId, null);

          // The pairing handshake carries a name but no avatar, and the member
          // row for this device is already in place by the time enrolment runs
          // — so publish the picture ourselves, or the space shows our initials
          // to everyone until the next profile edit.
          if (identity.avatar) {
            await this.spaces.updateMember(
              invite.spaceId,
              identity.publicKey,
              "avatar",
              identity.avatar,
            );
          }

          // Replicator.addPeer is called automatically after pairing completes
          this.notifySpaceChange(invite.spaceId);
          callbacks?.onComplete?.(peer, spaceName);
        },
        onError: callbacks?.onError,
      },
    });
  };

  /** Re-listen for persisted invites after startup; drops expired ones. */
  async resumePendingInvites(): Promise<void> {
    const rows = await this.driver.db.query<{
      secret: string;
      space_id: string;
      expires_at: number;
      profile: string | null;
    }>("SELECT secret, space_id, expires_at, profile FROM invites");

    for (const row of rows) {
      if (row.expires_at <= Date.now()) {
        await this.driver.db.mutate("DELETE FROM invites WHERE secret = ?", [
          row.secret,
        ]);
        continue;
      }
      const invite = {
        secret: row.secret,
        spaceId: row.space_id,
        expiresAt: row.expires_at,
      };
      try {
        // A device link listens on its own topic and has no space to read a
        // name from, so it cannot go through the space-invite path.
        if (row.space_id === ACCEPTED_LINK_SCOPE) {
          await this.resumeAcceptedLink(
            { ...invite, spaceId: DEVICE_LINK_SCOPE },
            row.profile,
          );
        } else if (row.space_id === DEVICE_LINK_SCOPE) {
          await this.listenForDeviceLink(invite);
        } else {
          await this.listenForInvite(invite);
        }
      } catch (e) {
        console.warn(
          `[Engine] failed to resume invite for space ${row.space_id}:`,
          e,
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Pages
  // ---------------------------------------------------------------------------

  pages = {
    list: async (
      spaceId: string,
      parentId?: string | null,
      options?: { includeTasks?: boolean },
    ): Promise<PageListItem[]> => {
      let sql: string;
      const params: unknown[] = [];

      if (parentId === null || parentId === undefined) {
        sql = `SELECT p.*, EXISTS(SELECT 1 FROM pages c WHERE c.parent_id = p.id AND c.archived_at IS NULL) as has_children
               FROM pages p WHERE p.space_id = ? AND p.parent_id IS NULL AND p.archived_at IS NULL`;
        params.push(spaceId);
      } else {
        sql = `SELECT p.*, EXISTS(SELECT 1 FROM pages c WHERE c.parent_id = p.id AND c.archived_at IS NULL) as has_children
               FROM pages p WHERE p.space_id = ? AND p.parent_id = ? AND p.archived_at IS NULL`;
        params.push(spaceId, parentId);
      }

      if (!options?.includeTasks) {
        sql += " AND p.task = 0";
      }

      // Tiebreak on id so duplicate/equal order values sort deterministically
      // across peers (ordering must be a pure function of stored state).
      sql += ' ORDER BY p."order" ASC, p.id ASC';

      const rows = await this.driver.db.query<{
        id: string;
        title: string;
        title_md: string;
        parent_id: string | null;
        order: number;
        has_children: number;
        space_id: string | null;
        task: number;
        done: number;
        color: string | null;
        scheduled_at: string | null;
        duration: number | null;
        all_day: number | null;
        recurrence_id: string | null;
        recurrence: string | null;
        recurrence_start: string | null;
      }>(sql, params);

      return rows.map((r) => ({
        id: r.id,
        title: r.title,
        titleMd: r.title_md,
        parentId: r.parent_id,
        order: r.order,
        hasChildren: r.has_children === 1,
        spaceId: r.space_id,
        task: r.task === 1,
        done: r.done === 1,
        color: r.color,
        scheduledAt: r.scheduled_at,
        duration: r.duration,
        allDay: r.all_day === null ? null : r.all_day === 1,
        recurrenceId: r.recurrence_id,
        recurrence: r.recurrence,
        recurrenceStart: r.recurrence_start,
      }));
    },

    get: async (id: string): Promise<PageFull> => {
      const rows = await this.driver.db.query<{
        id: string;
        title: string;
        title_md: string;
        parent_id: string | null;
        order: number;
        has_children: number;
        space_id: string | null;
        task: number;
        done: number;
        color: string | null;
        scheduled_at: string | null;
        duration: number | null;
        all_day: number | null;
        recurrence_id: string | null;
        recurrence: string | null;
        recurrence_start: string | null;
        created_at: string;
        updated_at: string;
        space_archived_at: string | null;
      }>(
        // A live page in an archived space still loads — the space is hidden as
        // a whole, not deleted page by page — so the caller is told about it and
        // opens the page read-only rather than editing into an invisible space.
        `SELECT p.*, EXISTS(SELECT 1 FROM pages c WHERE c.parent_id = p.id AND c.archived_at IS NULL) as has_children,
                sp.archived_at as space_archived_at
         FROM pages p
         LEFT JOIN spaces sp ON p.space_id = sp.id
         WHERE p.id = ? AND p.archived_at IS NULL`,
        [id],
      );

      if (rows.length === 0) {
        throw new Error(`Page not found: ${id}`);
      }

      const r = rows[0];

      // Fast path: use the filesystem snapshot only when its recorded version
      // vector exactly matches the op log's current frontier. Rebuilding from
      // all ops is expensive on mobile — the snapshot lets us skip it when
      // nothing has changed since the last save. A version vector (not a raw op
      // count) is required: the snapshot's blocks and its validity token must
      // describe the same op set, and a count read independently of the blocks
      // can match while the blocks are stale (see snapshots.save).
      const currentVV = await this.pageClockVV(id);
      const cached = await this.loadSnapshot(id);
      let blocks: import("@tasfer/editor/serlization/loadPage").Block[] | null =
        null;
      // The doc built from these blocks takes its first local ids and clock
      // from here, before its op log loads. The clock comes from the same
      // frontier the snapshot is validated against; the id counter from
      // whichever source supplied the blocks, which covers the same op set.
      const frontier: PageFrontier = {
        clock: Math.max(0, ...Object.values(currentVV)),
        idCounter: 0,
      };
      if (cached && vvEqual(cached.vv, currentVV) && cached.blocks.length > 0) {
        blocks = cached.blocks;
        frontier.idCounter = cached.idCounter;
        // Free (blocks in hand, no op-log replay): reconcile the derived title
        // columns against the doc on every open, not only the slow rebuild path
        // below. A page whose title_md drifted from the doc — e.g. one saved
        // before a title-projection change, or edited only through a surface
        // that never wrote the columns — would otherwise stay stale forever,
        // since a warm snapshot cache skips the rebuild that used to heal it.
        this.refreshDerivedTitlesFromBlocks(id, blocks).catch(() => {});
      } else {
        // Slow path: replay full op log and persist a fresh snapshot. The saved
        // vv is derived from the exact ops the rebuild consumed, so it always
        // describes the blocks it ships with.
        const rebuilt = await this.rebuildBlocksFromOps(id);
        blocks = rebuilt?.blocks ?? null;
        if (rebuilt) frontier.idCounter = rebuilt.idCounter;
        if (rebuilt && blocks && blocks.length > 0) {
          // Fire-and-forget — don't block the page open on the write.
          this.snapshots
            .save(id, blocks, rebuilt.vv, rebuilt.idCounter)
            .catch(() => {});
          // Free (blocks in hand): catch the derived title columns up to the
          // doc if they went stale (e.g. ops applied while the app was closed).
          this.refreshDerivedTitlesFromBlocks(id, blocks).catch(() => {});
        }
      }

      if (!blocks || blocks.length === 0) {
        // Truly empty page — create default block and persist its
        // block_insert op so the block survives rebuild-from-ops.
        blocks = [
          {
            id: initBlockId(id),
            type: "heading1",
            charRuns: [],
            formats: [],
          },
        ];
        await this.persistInitBlockOp(id);
      }

      const parents = await this.buildParentChain(r.parent_id);

      return {
        id: r.id,
        title: r.title,
        titleMd: r.title_md,
        parentId: r.parent_id,
        order: r.order,
        hasChildren: r.has_children === 1,
        spaceId: r.space_id,
        task: r.task === 1,
        done: r.done === 1,
        color: r.color,
        scheduledAt: r.scheduled_at,
        duration: r.duration,
        allDay: r.all_day === null ? null : r.all_day === 1,
        recurrenceId: r.recurrence_id,
        recurrence: r.recurrence,
        recurrenceStart: r.recurrence_start,
        blocks,
        frontier,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        parents,
        spaceArchivedAt: r.space_archived_at,
      };
    },

    create: async (data: PageCreateInput): Promise<PageFull> => {
      const id = nanoid(10);
      const now = new Date().toISOString();
      const scheduledAt = toUtcIso(data.scheduledAt);

      const orderRows = await this.driver.db.query<{
        max_order: number | null;
      }>(
        data.parentId
          ? 'SELECT MAX("order") as max_order FROM pages WHERE parent_id = ? AND archived_at IS NULL'
          : 'SELECT MAX("order") as max_order FROM pages WHERE parent_id IS NULL AND archived_at IS NULL',
        data.parentId ? [data.parentId] : [],
      );
      const order = (orderRows[0]?.max_order ?? 0) + 1;

      await this.driver.db.mutate(
        `INSERT INTO pages (id, title, title_md, parent_id, "order", space_id, task, scheduled_at, duration, all_day, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          data.title,
          data.titleMd ?? "",
          data.parentId,
          order,
          data.spaceId ?? null,
          data.task ? 1 : 0,
          scheduledAt,
          data.duration ?? null,
          data.allDay !== undefined ? (data.allDay ? 1 : 0) : null,
          now,
          now,
        ],
      );

      // Persist a block_insert op for the initial block
      const blockInsertOp = await this.persistInitBlockOp(id);

      // Auto-generate space op if page belongs to a space
      if (data.spaceId) {
        await this.emitSpaceOp(data.spaceId, {
          op: "page_add",
          pageId: id,
          parentId: data.parentId,
          order,
          task: data.task,
          color: undefined,
          scheduledAt,
          duration: data.duration ?? null,
          allDay: data.allDay ?? null,
        });

        // Push the initial block op to already-connected peers so they don't
        // have to wait for a full re-sync to see the new page's structure.
        this.replicator?.pushPageOps(data.spaceId, id, [blockInsertOp]);

        // Wake local listeners (e.g. other browser tabs sharing this engine)
        // so their page list refreshes immediately. emitSpaceOp only stores
        // the op and pushes to remote peers; it does not notify locally.
        this.notifySpaceChange(data.spaceId);
      }

      if (data.recurrence) {
        return this.pages.update({ id, recurrence: data.recurrence });
      }
      return this.pages.get(id);
    },

    update: async (data: PageUpdateInput): Promise<PageFull> => {
      // A repeating event's start moving takes its per-occurrence changes and
      // notes along (see shiftSeriesOccurrences), which needs the old start.
      const before =
        data.scheduledAt !== undefined
          ? (
              await this.driver.db.query<{
                scheduled_at: string | null;
                recurrence: string | null;
              }>("SELECT scheduled_at, recurrence FROM pages WHERE id = ?", [
                data.id,
              ])
            )[0]
          : undefined;

      const sets: string[] = [];
      const params: unknown[] = [];

      // Track which fields changed for space ops. The title columns are NOT
      // tracked here: they are local caches derived from the doc, whose ops
      // are the source of truth — peers re-derive them from content ops
      // (refreshDerivedTitles) instead of receiving them as metadata.
      const changedFields: { field: string; value: unknown }[] = [];
      let titleChanged = false;

      if (data.title !== undefined) {
        sets.push("title = ?");
        params.push(data.title);
        titleChanged = true;
      }
      if (data.titleMd !== undefined) {
        sets.push("title_md = ?");
        params.push(data.titleMd);
        titleChanged = true;
      }
      if (data.color !== undefined) {
        sets.push("color = ?");
        params.push(data.color);
        changedFields.push({ field: "color", value: data.color });
      }
      if (data.scheduledAt !== undefined) {
        const scheduledAt = toUtcIso(data.scheduledAt);
        sets.push("scheduled_at = ?");
        params.push(scheduledAt);
        changedFields.push({ field: "scheduledAt", value: scheduledAt });
      }
      if (data.duration !== undefined) {
        sets.push("duration = ?");
        params.push(data.duration);
        changedFields.push({ field: "duration", value: data.duration });
      }
      if (data.allDay !== undefined) {
        sets.push("all_day = ?");
        params.push(data.allDay === null ? null : data.allDay ? 1 : 0);
        changedFields.push({ field: "allDay", value: data.allDay });
      }
      if (data.task !== undefined) {
        sets.push("task = ?");
        params.push(data.task ? 1 : 0);
        changedFields.push({ field: "task", value: data.task });
      }
      if (data.done !== undefined) {
        sets.push("done = ?");
        params.push(data.done ? 1 : 0);
        changedFields.push({ field: "done", value: data.done });
      }
      if (data.recurrence !== undefined) {
        sets.push("recurrence = ?");
        params.push(data.recurrence);
        changedFields.push({ field: "recurrence", value: data.recurrence });
      }

      if (sets.length > 0) {
        sets.push("updated_at = ?");
        params.push(new Date().toISOString());
        params.push(data.id);
        await this.driver.db.mutate(
          `UPDATE pages SET ${sets.join(", ")} WHERE id = ?`,
          params,
        );
      }

      // Auto-generate space ops for metadata changes
      if (changedFields.length > 0 || titleChanged) {
        const spaceId = await this.getPageSpaceId(data.id);
        if (spaceId) {
          for (const { field, value } of changedFields) {
            await this.emitSpaceOp(spaceId, {
              op: "page_set",
              pageId: data.id,
              field,
              value,
            });
          }
          // Title-only changes emit no ops, but still wake local listeners
          // (other tabs sharing this engine) so their page lists refresh.
          this.notifySpaceChange(spaceId);
        }
      }

      // An occurrence's own notes page is a task exactly when its series is,
      // so it stays out of the tree with it, or comes back with it.
      if (data.task !== undefined) {
        const forks = await this.driver.db.query<{ id: string }>(
          `SELECT id FROM pages WHERE recurrence_id = ? AND task != ?
           AND archived_at IS NULL`,
          [data.id, data.task ? 1 : 0],
        );
        for (const f of forks) {
          await this.pages.update({ id: f.id, task: data.task });
        }
      }

      const rule = parseRecurrence(
        data.recurrence !== undefined ? data.recurrence : before?.recurrence,
      );
      const newStart = toUtcIso(data.scheduledAt);
      if (
        rule &&
        before?.scheduled_at &&
        newStart &&
        newStart !== before.scheduled_at
      ) {
        await this.shiftSeriesOccurrences(
          data.id,
          before.scheduled_at,
          newStart,
          rule.tzid,
        );
      }

      return this.pages.get(data.id);
    },

    delete: async (id: string): Promise<void> => {
      // Check if page belongs to a space before deleting
      const spaceId = await this.getPageSpaceId(id);

      const tree = await this.driver.db.query<{ id: string }>(
        `WITH RECURSIVE subtree(id) AS (
           SELECT id FROM pages WHERE id = ? AND archived_at IS NULL
           UNION ALL
           SELECT p.id FROM pages p JOIN subtree s ON p.parent_id = s.id WHERE p.archived_at IS NULL
         )
         SELECT id FROM subtree`,
        [id],
      );
      const ids = tree.map((r) => r.id);

      const placeholders = ids.map(() => "?").join(", ");
      const now = new Date().toISOString();

      await this.driver.db.mutate(
        `UPDATE pages SET archived_at = ? WHERE id IN (${placeholders}) AND archived_at IS NULL`,
        [now, ...ids],
      );

      // Generate space op for each deleted page
      if (spaceId) {
        for (const pageId of ids) {
          await this.emitSpaceOp(spaceId, { op: "page_remove", pageId });
        }
        this.notifySpaceChange(spaceId);
      }

      // Notify page delete listeners (so the editor can react if the deleted page is open)
      for (const pageId of ids) {
        this.notifyPageDeleted(pageId);
      }
    },

    getArchived: async (id: string): Promise<ArchivedPageRef | null> => {
      // Resolve an id that `pages.get` refuses to return. A stale link, a
      // bookmark, or the back button can land on a page that has since been
      // archived; without this the id is indistinguishable from one that never
      // existed. Metadata only — the content comes from `pages.rebuild`,
      // which replays the op log with no archived filter.
      const rows = await this.driver.db.query<{
        title: string;
        title_md: string;
        space_id: string | null;
        color: string | null;
        archived_at: string | null;
        space_archived_at: string | null;
      }>(
        `SELECT p.title, p.title_md, p.space_id, p.color, p.archived_at,
                sp.archived_at as space_archived_at
           FROM pages p
           LEFT JOIN spaces sp ON p.space_id = sp.id
          WHERE p.id = ?`,
        [id],
      );

      if (rows.length === 0) return null;
      const r = rows[0];
      // Two ways a page stops being reachable: it was archived, or its space
      // was archived with it still live inside.
      if (r.archived_at === null && r.space_archived_at === null) return null;

      let restoreRootId: string | null = null;
      if (r.archived_at !== null) {
        // Walk up to the top of the archived run: that page is the one the user
        // deleted, and restoring it brings this page back with the rest of the
        // subtree instead of orphaning it at the top level.
        const roots = await this.driver.db.query<{ id: string }>(
          `WITH RECURSIVE chain(id, parent_id, depth) AS (
             SELECT id, parent_id, 0 FROM pages WHERE id = ? AND archived_at IS NOT NULL
             UNION ALL
             SELECT p.id, p.parent_id, c.depth + 1
               FROM pages p JOIN chain c ON p.id = c.parent_id
              WHERE p.archived_at IS NOT NULL
           )
           SELECT id FROM chain ORDER BY depth DESC LIMIT 1`,
          [id],
        );
        restoreRootId = roots[0]?.id ?? id;
      }

      return {
        id,
        title: r.title,
        titleMd: r.title_md,
        spaceId: r.space_id,
        color: r.color,
        archivedAt: r.archived_at ?? r.space_archived_at!,
        restoreRootId,
        // A page restored into an archived space would be invisible — the space
        // has to come back too (mirrors the exclusion in listArchived).
        archivedSpaceId: r.space_archived_at !== null ? r.space_id : null,
      };
    },

    listArchived: async (): Promise<ArchivedPageItem[]> => {
      // Roots of archived subtrees across every space: a page is a "root" if it
      // has no parent, or its parent is not itself archived. This shows each
      // deletion the user performed once, instead of every descendant of a
      // deleted subtree as a separate entry.
      //
      // Pages whose space is archived are excluded: an archived space is hidden
      // as a whole (see spaces.listArchived in the Timeline), and restoring the space
      // brings its still-live pages back. Listing those pages' individually
      // deleted members here would let them be restored into a hidden space.
      const rows = await this.driver.db.query<{
        id: string;
        title: string;
        title_md: string;
        space_id: string | null;
        color: string | null;
        archived_at: string;
      }>(
        `SELECT p.id, p.title, p.title_md, p.space_id, p.color, p.archived_at
           FROM pages p
           LEFT JOIN pages parent ON p.parent_id = parent.id
           LEFT JOIN spaces sp ON p.space_id = sp.id
          WHERE p.archived_at IS NOT NULL
            AND (p.parent_id IS NULL OR parent.archived_at IS NULL)
            AND (p.space_id IS NULL OR sp.archived_at IS NULL)
          ORDER BY p.archived_at DESC, p.id ASC`,
      );

      return rows.map((r) => ({
        id: r.id,
        title: r.title,
        titleMd: r.title_md,
        spaceId: r.space_id,
        color: r.color,
        archivedAt: r.archived_at,
      }));
    },

    restore: async (id: string): Promise<void> => {
      const spaceId = await this.getPageSpaceId(id);

      // Collect the archived subtree rooted at `id` (mirror of delete's CTE,
      // walking archived rows instead of live ones).
      const subtree = await this.driver.db.query<{
        id: string;
        parent_id: string | null;
        order: number;
        task: number;
        color: string | null;
        scheduled_at: string | null;
        duration: number | null;
        all_day: number | null;
      }>(
        `WITH RECURSIVE subtree(id) AS (
           SELECT id FROM pages WHERE id = ? AND archived_at IS NOT NULL
           UNION ALL
           SELECT p.id FROM pages p JOIN subtree s ON p.parent_id = s.id WHERE p.archived_at IS NOT NULL
         )
         SELECT p.id, p.parent_id, p."order" as "order", p.task,
                p.color, p.scheduled_at, p.duration, p.all_day
           FROM pages p JOIN subtree s ON p.id = s.id`,
        [id],
      );

      if (subtree.length === 0) return;

      const ids = subtree.map((r) => r.id);
      const placeholders = ids.map(() => "?").join(", ");
      const now = new Date().toISOString();

      // Un-archive the whole subtree locally.
      await this.driver.db.mutate(
        `UPDATE pages SET archived_at = NULL, updated_at = ? WHERE id IN (${placeholders})`,
        [now, ...ids],
      );

      // If the restored root's parent is gone (still archived or deleted), drop
      // the root to the top level so it isn't orphaned under an invisible page.
      const root = subtree.find((r) => r.id === id)!;
      let reparented = false;
      if (root.parent_id !== null) {
        const parentRows = await this.driver.db.query<{
          archived_at: string | null;
        }>("SELECT archived_at FROM pages WHERE id = ?", [root.parent_id]);
        const parentAlive =
          parentRows.length > 0 && parentRows[0].archived_at === null;
        if (!parentAlive) {
          await this.driver.db.mutate(
            `UPDATE pages SET parent_id = NULL, updated_at = ? WHERE id = ?`,
            [now, id],
          );
          root.parent_id = null;
          reparented = true;
        }
      }

      // Propagate to peers. A fresh page_add (higher HLC than the prior
      // page_remove) un-archives the row on every peer via the existing
      // un-archive branch in applySpaceOp. Emit these before the reparent
      // page_set so the row is alive when the reparent op applies.
      if (spaceId) {
        for (const r of subtree) {
          await this.emitSpaceOp(spaceId, {
            op: "page_add",
            pageId: r.id,
            parentId: r.parent_id,
            order: r.order,
            task: r.task === 1,
            color: r.color,
            scheduledAt: r.scheduled_at,
            duration: r.duration,
            allDay: r.all_day === null ? null : r.all_day === 1,
          });
        }
        if (reparented) {
          await this.emitSpaceOp(spaceId, {
            op: "page_set",
            pageId: id,
            field: "parentId",
            value: null,
          });
        }
        this.notifySpaceChange(spaceId);
      }
    },

    // In-space reparent/reorder only. A cross-space move is not a reparent: it
    // recreates the dragged subtree as fresh pages in the target space (new
    // ids, copied content) and removes the originals — see recreateInSpace /
    // purgeMovedSubtree, orchestrated by the app layer (src/lib/spaceMove.ts)
    // so it can drive a progress bar over large subtrees.
    move: async (data: PageMoveInput): Promise<void> => {
      const spaceId = await this.getPageSpaceId(data.id);

      // When no explicit order is supplied (e.g. nesting a page under a new
      // parent), append it to the end of the destination's children. Without
      // this the page would keep its old order value, which is meaningless in
      // the new sibling set and collides arbitrarily.
      let order = data.order;
      if (order === undefined) {
        const orderRows = await this.driver.db.query<{
          max_order: number | null;
        }>(
          data.parentId === null
            ? 'SELECT MAX("order") as max_order FROM pages WHERE parent_id IS NULL AND id != ? AND archived_at IS NULL'
            : 'SELECT MAX("order") as max_order FROM pages WHERE parent_id = ? AND id != ? AND archived_at IS NULL',
          data.parentId === null ? [data.id] : [data.parentId, data.id],
        );
        order = (orderRows[0]?.max_order ?? 0) + 1;
      }

      await this.driver.db.mutate(
        `UPDATE pages SET parent_id = ?, "order" = ?, updated_at = ? WHERE id = ?`,
        [data.parentId, order, new Date().toISOString(), data.id],
      );

      if (spaceId) {
        await this.emitSpaceOp(spaceId, {
          op: "page_set",
          pageId: data.id,
          field: "parentId",
          value: data.parentId,
        });
        await this.emitSpaceOp(spaceId, {
          op: "page_set",
          pageId: data.id,
          field: "order",
          value: order,
        });
        this.notifySpaceChange(spaceId);
      }
    },

    // --- Cross-space move (recreate model) ------------------------------------
    // A page belongs to exactly one space, keyed by its id, and its content ops
    // are scoped by that id. Rather than smuggle a shared id between two space
    // logs (which forces an unresolvable page_add/page_remove race for peers in
    // both spaces), a cross-space move recreates the subtree as fresh pages in
    // the destination, then tombstones the originals via the normal delete()
    // path. Each space then cleanly owns its own ids. The app layer orchestrates
    // subtree() + recreateInSpace() so it can show progress over a large
    // subtree; source removal reuses delete() (ops are never hard-deleted — the
    // op log is the source of truth, and removal is a tombstone).

    subtree: async (pageId: string): Promise<PageSubtreeItem[]> => {
      // Depth orders the rows parent-before-child, so the orchestrator can
      // recreate a parent (and learn its new id) before any of its children.
      const rows = await this.driver.db.query<{
        id: string;
        parent_id: string | null;
        order: number;
      }>(
        `WITH RECURSIVE subtree(id, parent_id, "order", depth) AS (
           SELECT id, parent_id, "order", 0 FROM pages
             WHERE id = ? AND archived_at IS NULL
           UNION ALL
           SELECT p.id, p.parent_id, p."order", s.depth + 1
             FROM pages p JOIN subtree s ON p.parent_id = s.id
             WHERE p.archived_at IS NULL
         )
         SELECT id, parent_id, "order" FROM subtree ORDER BY depth, "order"`,
        [pageId],
      );
      return rows.map((r) => ({
        id: r.id,
        parentId: r.parent_id,
        order: r.order,
      }));
    },

    recreateInSpace: async (input: RecreatePageInput): Promise<string> => {
      const src = await this.driver.db.query<{
        title: string;
        title_md: string;
        body_text: string | null;
        excerpt: string | null;
        task: number;
        done: number;
        color: string | null;
        scheduled_at: string | null;
        duration: number | null;
        all_day: number | null;
        parent_id: string | null;
        recurrence_id: string | null;
        recurrence: string | null;
        recurrence_start: string | null;
      }>(
        `SELECT title, title_md, body_text, excerpt, task, done, color, scheduled_at,
                duration, all_day, parent_id, recurrence_id, recurrence,
                recurrence_start
           FROM pages WHERE id = ?`,
        [input.sourceId],
      );
      invariant(src.length > 0, "recreateInSpace: source page not found");
      const s = src[0];
      // An occurrence's notes page sits under its series, and the subtree is
      // recreated parent first, so the new parent IS the series' copy. Notes
      // that were moved elsewhere in the tree lose the link and stay a page.
      const recurrenceId =
        s.recurrence_id && s.recurrence_id === s.parent_id
          ? input.parentId
          : null;
      const recurrenceStart = recurrenceId ? s.recurrence_start : null;

      const newId = nanoid(10);
      const now = new Date().toISOString();

      // Append to the end of the destination's children when no order is given
      // (a "nest under this parent" drop), mirroring pages.move.
      let order = input.order;
      if (order === undefined) {
        const orderRows = await this.driver.db.query<{
          max_order: number | null;
        }>(
          input.parentId === null
            ? 'SELECT MAX("order") as max_order FROM pages WHERE parent_id IS NULL AND space_id IS ? AND archived_at IS NULL'
            : 'SELECT MAX("order") as max_order FROM pages WHERE parent_id = ? AND archived_at IS NULL',
          input.parentId === null ? [input.spaceId] : [input.parentId],
        );
        order = (orderRows[0]?.max_order ?? 0) + 1;
      }

      // Copy the row verbatim into the target space, overriding only identity,
      // placement, and timestamps. Title/body columns are carried over so the
      // page shows correctly in the list immediately, without waiting for the
      // async title re-derive.
      await this.driver.db.mutate(
        `INSERT INTO pages (id, title, title_md, body_text, excerpt, parent_id,
                            "order", space_id, task, done, color, scheduled_at,
                            duration, all_day, recurrence_id, recurrence,
                            recurrence_start, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          newId,
          s.title,
          s.title_md,
          s.body_text,
          s.excerpt,
          input.parentId,
          order,
          input.spaceId,
          s.task,
          s.done,
          s.color,
          s.scheduled_at,
          s.duration,
          s.all_day,
          recurrenceId,
          s.recurrence,
          recurrenceStart,
          now,
          now,
        ],
      );

      // Give the new page a fresh op log rather than copying the source's.
      //
      // The log holds every keystroke ever made on the page — tombstoned
      // characters included — so copying it verbatim would hand the destination
      // whatever the page used to say, and pay to replicate it. Re-originate
      // instead: rebuild the page's CURRENT blocks and emit fresh ops for them,
      // the same way import writes a new document. A copy says what it says
      // today and cannot be replayed backwards.
      const contentOps = await this.reoriginateContent(input.sourceId, newId);
      if (contentOps.length > 0) {
        await this.insertOpsBatch(newId, contentOps, Date.now());
      }

      // Announce the new page to the target space and hand peers its content so
      // it isn't blank until a full re-sync.
      await this.emitSpaceOp(input.spaceId, {
        op: "page_add",
        pageId: newId,
        parentId: input.parentId,
        order,
        task: s.task === 1,
        color: s.color ?? undefined,
        scheduledAt: s.scheduled_at ?? null,
        duration: s.duration ?? null,
        allDay: s.all_day === null ? null : s.all_day === 1,
      });
      // Done and the repeating-event fields are not part of page_add (it is
      // append-only and older builds would not read them), so they follow as
      // page_sets.
      if (s.done === 1) {
        await this.emitSpaceOp(input.spaceId, {
          op: "page_set",
          pageId: newId,
          field: "done",
          value: true,
        });
      }
      const recurring = {
        recurrence: s.recurrence,
        recurrenceId,
        recurrenceStart,
      };
      for (const [field, value] of Object.entries(recurring)) {
        if (value === null) continue;
        await this.emitSpaceOp(input.spaceId, {
          op: "page_set",
          pageId: newId,
          field,
          value,
        });
      }
      const overrides = await this.driver.db.query<OccurrenceRow>(
        "SELECT * FROM page_occurrences WHERE page_id = ?",
        [input.sourceId],
      );
      for (const o of overrides) {
        for (const [field, value] of occurrenceRowFields(o)) {
          await this.setOccurrenceField(
            input.spaceId,
            newId,
            o.original_start,
            field,
            value,
          );
        }
      }
      if (contentOps.length > 0) {
        this.replicator?.pushPageOps(input.spaceId, newId, contentOps);
      }
      this.notifySpaceChange(input.spaceId);

      return newId;
    },

    reorder: async (id: string, order: number): Promise<void> => {
      await this.driver.db.mutate(
        'UPDATE pages SET "order" = ?, updated_at = ? WHERE id = ?',
        [order, new Date().toISOString(), id],
      );

      const spaceId = await this.getPageSpaceId(id);
      if (spaceId) {
        await this.emitSpaceOp(spaceId, {
          op: "page_set",
          pageId: id,
          field: "order",
          value: order,
        });
        this.notifySpaceChange(spaceId);
      }
    },

    search: async (
      query: string,
      spaceId?: string | null,
      options?: { limit?: number | null },
    ): Promise<PageSearchResult[]> => {
      const limit = options?.limit === undefined ? 20 : options.limit;
      // Pages in an archived space stay live but are hidden as a whole (see
      // spaces.listArchived), so they must not surface here either.
      const rows = await this.driver.db.query<{
        id: string;
        title: string | null;
        title_md: string | null;
        body_text: string | null;
        parent_id: string | null;
        space_id: string | null;
        color: string | null;
      }>(
        `SELECT p.id, p.title, p.title_md, p.body_text, p.parent_id, p.space_id, p.color
           FROM pages p
           LEFT JOIN spaces s ON s.id = p.space_id
          WHERE (p.title LIKE ? OR p.body_text LIKE ?)
            AND p.archived_at IS NULL
            AND (p.space_id IS NULL OR s.archived_at IS NULL)
            ${spaceId ? "AND p.space_id = ?" : ""}
          ORDER BY p.updated_at DESC
          ${limit === null ? "" : "LIMIT ?"}`,
        [
          `%${query}%`,
          `%${query}%`,
          ...(spaceId ? [spaceId] : []),
          ...(limit === null ? [] : [limit]),
        ],
      );

      // An unlimited search can return a whole space; walking each result's
      // ancestors one query at a time would cost a query per ancestor per
      // page. Load the space's pages once and resolve paths from memory.
      const resolvePath = spaceId
        ? await this.spaceParentChainResolver(spaceId)
        : (parentId: string | null) => this.buildParentChain(parentId);

      const results: PageSearchResult[] = [];
      for (const r of rows) {
        const path = await resolvePath(r.parent_id);
        results.push({
          id: r.id,
          title: r.title,
          titleMd: r.title_md,
          parentId: r.parent_id,
          spaceId: r.space_id,
          path,
          color: r.color,
          snippet: bodySnippet(r.body_text, query),
        });
      }
      return results;
    },

    calendar: async (
      start: number,
      end: number,
    ): Promise<PageCalendarItem[]> => {
      const startIso = new Date(start).toISOString();
      const endIso = new Date(end).toISOString();
      const rows = await this.driver.db.query<CalendarRow>(
        // Pages in an archived space stay live but are hidden as a whole (see
        // spaces.listArchived), so their events must not surface here either.
        // An event belongs to the range when any part of it overlaps, so one
        // that started earlier and runs into the range is included. The grid
        // draws a missing or zero duration as an hour, so it counts as one here.
        //
        // A repeating event is fetched whenever it started before the range
        // ends — its occurrences are worked out below — and kept out of the
        // overlap test, which only speaks for its first one.
        `SELECT p.* FROM pages p
         LEFT JOIN spaces s ON s.id = p.space_id
         WHERE p.scheduled_at IS NOT NULL AND p.archived_at IS NULL
         AND (p.space_id IS NULL OR s.archived_at IS NULL)
         AND p.scheduled_at <= ?
         AND (p.recurrence IS NOT NULL OR julianday(p.scheduled_at)
           + COALESCE(NULLIF(p.duration, 0), 60) / 1440.0 > julianday(?))
         ORDER BY p.scheduled_at ASC`,
        [endIso, startIso],
      );

      const results: PageCalendarItem[] = [];
      const series: { row: CalendarRow; rule: RecurrenceRule }[] = [];
      for (const r of rows) {
        const rule = parseRecurrence(r.recurrence);
        if (rule) {
          series.push({ row: r, rule });
          continue;
        }
        // A rule this build cannot expand (written by a newer one) still
        // shows its first occurrence rather than nothing.
        if (!overlaps(r.scheduled_at, r.duration, startIso, endIso)) continue;
        results.push({
          ...calendarItemBase(r),
          id: r.id,
          pageId: r.id,
          path: await this.buildParentChain(r.parent_id),
        });
      }

      if (series.length > 0) {
        const ids = series.map((s) => s.row.id);
        const marks = ids.map(() => "?").join(", ");
        const overrides = await this.driver.db.query<OccurrenceRow>(
          `SELECT * FROM page_occurrences WHERE page_id IN (${marks})`,
          ids,
        );
        const notes = await this.driver.db.query<{
          id: string;
          title: string;
          title_md: string;
          excerpt: string | null;
          recurrence_id: string;
          recurrence_start: string;
        }>(
          `SELECT id, title, title_md, excerpt, recurrence_id, recurrence_start
           FROM pages
           WHERE recurrence_id IN (${marks}) AND recurrence_start IS NOT NULL
           AND archived_at IS NULL ORDER BY id`,
          ids,
        );

        for (const { row, rule } of series) {
          const own = new Map<string, OccurrenceRow>();
          for (const o of overrides) {
            if (o.page_id === row.id) own.set(o.original_start, o);
          }
          const ownNotes = new Map<string, (typeof notes)[number]>();
          for (const n of notes) {
            // Two notes pages for one occurrence only happen when the series
            // moved while another device was offline; the first by id wins
            // (ordered above) and the other stays a page in the tree.
            if (
              n.recurrence_id === row.id &&
              !ownNotes.has(n.recurrence_start)
            ) {
              ownNotes.set(n.recurrence_start, n);
            }
          }

          // Occurrences that run into the range from before it count too.
          const reach = Math.max(row.duration || 60, 60) * 60_000;
          const keys = new Set(
            expandOccurrences(
              row.scheduled_at,
              rule,
              new Date(start - reach).toISOString(),
              endIso,
            ),
          );
          // An occurrence moved into the range from a date outside it.
          for (const [key, o] of own) {
            if (keys.has(key) || !o.scheduled_at) continue;
            if (
              expandOccurrences(row.scheduled_at, rule, key, key).length > 0
            ) {
              keys.add(key);
            }
          }

          const path = await this.buildParentChain(row.parent_id);
          for (const key of keys) {
            const o = own.get(key);
            if (o?.cancelled === 1) continue;
            const scheduledAt = o?.scheduled_at ?? key;
            const duration = o?.duration ?? row.duration;
            if (!overlaps(scheduledAt, duration, startIso, endIso)) continue;
            const n = ownNotes.get(key);
            results.push({
              ...calendarItemBase(row),
              id: n?.id ?? exceptionPageId(row.id, key),
              pageId: n?.id ?? row.id,
              title: n?.title ?? row.title,
              titleMd: n?.title_md ?? row.title_md,
              excerpt: n ? (n.excerpt ?? "") : (row.excerpt ?? ""),
              scheduledAt,
              duration,
              allDay:
                o?.all_day != null
                  ? o.all_day === 1
                  : row.all_day === null
                    ? null
                    : row.all_day === 1,
              // Each occurrence of a repeating task is ticked off on its own;
              // the series' own flag says nothing about any of them.
              done: o?.done === 1,
              seriesId: row.id,
              occurrenceStart: key,
              seriesStart: row.scheduled_at,
              ownSchedule:
                !!o &&
                (o.scheduled_at !== null ||
                  o.duration !== null ||
                  o.all_day !== null),
              path,
            });
          }
        }
        results.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
      }
      return results;
    },

    calendarSource: async (): Promise<CalendarSourceEntry[]> => {
      // The same pages `calendar` picks, minus the range.
      const rows = await this.driver.db.query<
        CalendarRow & { updated_at: string }
      >(
        `SELECT p.* FROM pages p
         LEFT JOIN spaces s ON s.id = p.space_id
         WHERE p.scheduled_at IS NOT NULL AND p.archived_at IS NULL
         AND (p.space_id IS NULL OR s.archived_at IS NULL)
         ORDER BY p.scheduled_at ASC, p.id ASC`,
      );
      const overrides = await this.driver.db.query<OccurrenceRow>(
        "SELECT * FROM page_occurrences ORDER BY page_id, original_start",
      );
      // The first by id wins when one occurrence has two notes pages, as in
      // `calendar`.
      const notes = await this.driver.db.query<{
        title: string;
        recurrence_id: string;
        recurrence_start: string;
      }>(
        `SELECT title, recurrence_id, recurrence_start FROM pages
         WHERE recurrence_id IS NOT NULL AND recurrence_start IS NOT NULL
         AND archived_at IS NULL ORDER BY id`,
      );

      const changes = new Map<string, Map<string, CalendarSourceOccurrence>>();
      const change = (seriesId: string, originalStart: string) => {
        const own = changes.get(seriesId) ?? new Map();
        changes.set(seriesId, own);
        const occurrence: CalendarSourceOccurrence = own.get(originalStart) ?? {
          originalStart,
          scheduledAt: null,
          duration: null,
          allDay: null,
          title: null,
          cancelled: false,
          done: false,
        };
        own.set(originalStart, occurrence);
        return occurrence;
      };
      for (const o of overrides) {
        Object.assign(change(o.page_id, o.original_start), {
          scheduledAt: o.scheduled_at,
          duration: o.duration,
          allDay: o.all_day === null ? null : o.all_day === 1,
          cancelled: o.cancelled === 1,
          done: o.done === 1,
        });
      }
      for (const n of notes) {
        change(n.recurrence_id, n.recurrence_start).title ??= n.title;
      }

      return rows.map((r) => ({
        id: r.id,
        title: r.title,
        scheduledAt: r.scheduled_at,
        duration: r.duration,
        allDay: r.all_day === 1,
        recurrence: r.recurrence,
        task: r.task === 1,
        done: r.done === 1,
        updatedAt: r.updated_at,
        occurrences: [...(changes.get(r.id)?.values() ?? [])].sort((a, b) =>
          a.originalStart < b.originalStart ? -1 : 1,
        ),
      }));
    },

    updateOccurrence: async (input: OccurrenceUpdateInput): Promise<void> => {
      const key = occurrenceKey(input.occurrenceStart);
      const fields: [OccurrenceField, unknown][] = [];
      if (input.scheduledAt !== undefined) {
        fields.push(["scheduledAt", toUtcIso(input.scheduledAt)]);
      }
      if (input.duration !== undefined)
        fields.push(["duration", input.duration]);
      if (input.allDay !== undefined) fields.push(["allDay", input.allDay]);
      if (input.cancelled !== undefined) {
        fields.push(["cancelled", input.cancelled]);
      }
      if (input.done !== undefined) fields.push(["done", input.done]);
      const spaceId = await this.getPageSpaceId(input.seriesId);
      for (const [field, value] of fields) {
        await this.setOccurrenceField(
          spaceId,
          input.seriesId,
          key,
          field,
          value,
        );
      }
      if (spaceId) this.notifySpaceChange(spaceId);
    },

    forkOccurrence: async (
      seriesId: string,
      occurrenceStart: string,
    ): Promise<string> => {
      const key = occurrenceKey(occurrenceStart);
      const existing = await this.driver.db.query<{ id: string }>(
        `SELECT id FROM pages WHERE recurrence_id = ? AND recurrence_start = ?
         AND archived_at IS NULL ORDER BY id LIMIT 1`,
        [seriesId, key],
      );
      if (existing.length > 0) return existing[0].id;

      const [series] = await this.driver.db.query<{
        title: string;
        title_md: string;
        body_text: string | null;
        excerpt: string | null;
        space_id: string | null;
        task: number;
      }>(
        "SELECT title, title_md, body_text, excerpt, space_id, task FROM pages WHERE id = ?",
        [seriesId],
      );
      invariant(series, "forkOccurrence: series not found");

      // The derived id lets two devices that fork the same occurrence offline
      // meet on one page. A row already holding it is an earlier fork that was
      // archived; reviving it would bring its old notes back under the copy,
      // so this fork gets an id of its own instead.
      let id = exceptionPageId(seriesId, key);
      const taken = await this.driver.db.query(
        "SELECT 1 FROM pages WHERE id = ?",
        [id],
      );
      if (taken.length > 0) id = nanoid(10);

      const order = await this.nextChildOrder(seriesId);
      const now = new Date().toISOString();
      // Nested under the series, so the notes of every occurrence sit together
      // in the tree and go wherever the series goes. No schedule of its own:
      // the occurrence's time comes from the series and its overrides. A
      // task's notes are a task too, kept out of the tree like the series.
      await this.driver.db.mutate(
        `INSERT INTO pages (id, title, title_md, body_text, excerpt, parent_id,
                            "order", space_id, task, recurrence_id,
                            recurrence_start, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          series.title,
          series.title_md,
          series.body_text,
          series.excerpt,
          seriesId,
          order,
          series.space_id,
          series.task,
          seriesId,
          key,
          now,
          now,
        ],
      );
      const contentOps = await this.reoriginateContent(seriesId, id);
      if (contentOps.length > 0) {
        await this.insertOpsBatch(id, contentOps, Date.now());
      }

      if (series.space_id) {
        await this.emitSpaceOp(series.space_id, {
          op: "page_add",
          pageId: id,
          parentId: seriesId,
          order,
          task: series.task === 1,
        });
        await this.emitSpaceOp(series.space_id, {
          op: "page_set",
          pageId: id,
          field: "recurrenceId",
          value: seriesId,
        });
        await this.emitSpaceOp(series.space_id, {
          op: "page_set",
          pageId: id,
          field: "recurrenceStart",
          value: key,
        });
        if (contentOps.length > 0) {
          this.replicator?.pushPageOps(series.space_id, id, contentOps);
        }
        this.notifySpaceChange(series.space_id);
      }
      return id;
    },

    splitSeries: async (
      seriesId: string,
      occurrenceStart: string,
      reuseId?: string,
    ): Promise<string> => {
      const key = occurrenceKey(occurrenceStart);
      const [row] = await this.driver.db.query<{
        title: string;
        title_md: string;
        body_text: string | null;
        excerpt: string | null;
        parent_id: string | null;
        order: number;
        space_id: string | null;
        color: string | null;
        scheduled_at: string | null;
        duration: number | null;
        all_day: number | null;
        recurrence: string | null;
        task: number;
      }>(
        `SELECT title, title_md, body_text, excerpt, parent_id, "order", space_id, color,
                scheduled_at, duration, all_day, recurrence, task
           FROM pages WHERE id = ?`,
        [seriesId],
      );
      invariant(row?.scheduled_at, "splitSeries: series not found");
      const rule = parseRecurrence(row.recurrence);
      invariant(rule, "splitSeries: not a repeating event");
      // Splitting at the first occurrence leaves nothing before it: the
      // series itself is "this and following".
      if (key <= occurrenceKey(row.scheduled_at)) return seriesId;
      // Also the guard against splitting twice at one date, which would leave
      // two later series on top of each other.
      invariant(
        expandOccurrences(row.scheduled_at, rule, key, key).length > 0,
        "splitSeries: the series has no occurrence there",
      );

      const nextRule = { ...rule };
      if (rule.count !== null) {
        nextRule.count = Math.max(
          1,
          rule.count - occurrencesBefore(row.scheduled_at, rule, key),
        );
      }

      const newId = reuseId ?? nanoid(10);
      if (reuseId) {
        // Splitting again after `joinSeries` took the split back: the later
        // series comes back from the archive as it was, under the same id.
        await this.pages.restore(reuseId);
      } else {
        const now = new Date().toISOString();
        // Right after the old series among its siblings.
        const order = row.order + 0.5;
        await this.driver.db.mutate(
          `INSERT INTO pages (id, title, title_md, body_text, excerpt, parent_id,
                              "order", space_id, task, color, scheduled_at,
                              duration, all_day, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newId,
            row.title,
            row.title_md,
            row.body_text,
            row.excerpt,
            row.parent_id,
            order,
            row.space_id,
            row.task,
            row.color,
            key,
            row.duration,
            row.all_day,
            now,
            now,
          ],
        );
        const contentOps = await this.reoriginateContent(seriesId, newId);
        if (contentOps.length > 0) {
          await this.insertOpsBatch(newId, contentOps, Date.now());
        }
        if (row.space_id) {
          await this.emitSpaceOp(row.space_id, {
            op: "page_add",
            pageId: newId,
            parentId: row.parent_id,
            order,
            task: row.task === 1,
            color: row.color ?? undefined,
            scheduledAt: key,
            duration: row.duration,
            allDay: row.all_day === null ? null : row.all_day === 1,
          });
          if (contentOps.length > 0) {
            this.replicator?.pushPageOps(row.space_id, newId, contentOps);
          }
        }
      }
      await this.pages.update({
        id: newId,
        recurrence: formatRecurrence(nextRule),
      });

      // Both series share the rule and clock time, so occurrences from the
      // split on carry the same keys: their changes and notes move over as is.
      await this.moveOccurrences(row.space_id, seriesId, newId, key);

      await this.pages.update({
        id: seriesId,
        recurrence: formatRecurrence(endRuleBefore(rule, key)),
      });
      if (row.space_id) this.notifySpaceChange(row.space_id);
      return newId;
    },

    joinSeries: async (
      seriesId: string,
      laterId: string,
      recurrence: string | null,
    ): Promise<void> => {
      if (seriesId === laterId) return;
      const spaceId = await this.getPageSpaceId(seriesId);
      await this.moveOccurrences(spaceId, laterId, seriesId, "");
      // A page someone filed under the later series since the split must not
      // be archived along with it.
      const children = await this.driver.db.query<{ id: string }>(
        `SELECT id FROM pages WHERE parent_id = ? AND archived_at IS NULL
         ORDER BY "order"`,
        [laterId],
      );
      for (const c of children) {
        await this.pages.move({ id: c.id, parentId: seriesId });
      }
      await this.pages.update({ id: seriesId, recurrence });
      // Archived, not erased: what was written in it since the split stays in
      // the Timeline, and `splitSeries` can bring it back under the same id.
      await this.pages.delete(laterId);
      if (spaceId) this.notifySpaceChange(spaceId);
    },

    versions: async (pageId: string): Promise<PageVersion[]> => {
      const timed = await this.loadTimedPageOps(pageId);
      if (timed.length === 0) return [];

      const { buildVersionHistory } =
        await import("@tasfer/editor/sync/version-history");

      // Newest first — the list is read top-down and the recent past is what
      // anyone is actually looking for.
      return buildVersionHistory(timed, {
        blockSubjectPriority: versionSubjectPriority,
      })
        .reverse()
        .map((entry) => ({
          id: entry.id,
          pageId,
          clock: entry.clock,
          opCount: entry.opCount,
          opSpan: entry.opSpan,
          createdAt: entry.createdAt,
          startedAt: entry.startedAt,
          peerIds: [...entry.peerIds],
          blockCount: entry.blockCount,
          change: entry.change,
          kind: entry.kind,
          ...(entry.subject !== undefined ? { subject: entry.subject } : {}),
        }));
    },

    versionBlocks: async (
      pageId: string,
      versionId: string,
    ): Promise<Block[]> => {
      const timed = await this.loadTimedPageOps(pageId);
      if (timed.length === 0) return [];

      const { buildVersionHistory, materializeVersion } = await import(
        "@tasfer/editor/sync/version-history"
      );

      // Re-derive the entries rather than trusting a caller-supplied op index:
      // the log grows while the history sheet is open, and an index minted
      // against an older log would silently name a different point.
      const entry = buildVersionHistory(timed, {
        blockSubjectPriority: versionSubjectPriority,
      }).find((e) => e.id === versionId);
      if (!entry) return [];

      const ops = timed.map((t) => t.op);
      return materializeVersion(ops, entry.opIndex, appDataSchema).blocks;
    },

    rebuild: async (pageId: string): Promise<Block[]> => {
      const rebuilt = await this.rebuildBlocksFromOps(pageId);
      return rebuilt?.blocks ?? [];
    },

    onDeleted: (cb: (pageId: string) => void): (() => void) => {
      this.pageDeleteListeners.add(cb);
      return () => {
        this.pageDeleteListeners.delete(cb);
      };
    },
  };

  // ---------------------------------------------------------------------------
  // Assets
  // ---------------------------------------------------------------------------

  private blobUrlCache = new Map<string, string>();

  /**
   * Hashes no connected peer could supply. This suppresses the peer request
   * only — the local lookup still runs on every call, so an asset that reaches
   * disk by any route is still found. Cleared whenever a peer completes its
   * handshake, since an arriving peer may hold what the previous set did not.
   *
   * Without it a flow that resolves many assets at once, like an export, pays
   * a fresh round trip per missing hash every time it runs.
   */
  private peerMissingAssets = new Set<string>();

  private createBlobUrl(data: Uint8Array, mimeType?: string): string {
    const blob = new Blob([data as BlobPart], {
      type: mimeType || "application/octet-stream",
    });
    return URL.createObjectURL(blob);
  }

  private guessMimeType(fileName: string): string {
    const ext = fileName.split(".").pop()?.toLowerCase();
    const mimeTypes: Record<string, string> = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      svg: "image/svg+xml",
      bmp: "image/bmp",
      ico: "image/x-icon",
    };
    return mimeTypes[ext || ""] || "application/octet-stream";
  }

  assets = {
    store: async (file: File): Promise<Asset> => {
      const buffer = new Uint8Array(await file.arrayBuffer());
      const hash = await hashBytes(buffer);
      const ext = file.name.split(".").pop() || "bin";
      const path = `${this.driver.basePath}/assets/${assetFileName(hash, ext)}`;

      if (!(await this.driver.fs.exists(path))) {
        await this.driver.fs.write(path, buffer);
      }

      if (!this.blobUrlCache.has(hash)) {
        this.blobUrlCache.set(hash, this.createBlobUrl(buffer, file.type));
      }

      return {
        hash,
        fileName: file.name,
        mimeType: file.type,
        size: buffer.length,
      };
    },

    getUrl: async (hash: string): Promise<string> => {
      if (this.blobUrlCache.has(hash)) {
        return this.blobUrlCache.get(hash)!;
      }

      const assetsDir = `${this.driver.basePath}/assets`;
      let files = await this.driver.fs.list(assetsDir);
      let match = files.find((f) => f.startsWith(hash));

      // Not found locally — try requesting from connected peers
      if (!match && this.replicator && !this.peerMissingAssets.has(hash)) {
        const found = await this.replicator.requestAsset(hash);
        if (found) {
          files = await this.driver.fs.list(assetsDir);
          match = files.find((f) => f.startsWith(hash));
        } else {
          this.peerMissingAssets.add(hash);
        }
      }

      if (!match) {
        throw new Error(`Asset not found: ${hash}`);
      }

      const data = await this.driver.fs.read(`${assetsDir}/${match}`);
      if (!data) {
        throw new Error(`Asset file unreadable: ${match}`);
      }

      const blobUrl = this.createBlobUrl(data, this.guessMimeType(match));
      this.blobUrlCache.set(hash, blobUrl);
      return blobUrl;
    },

    /**
     * Fetch raw asset bytes + mime. Used over the RPC seam when the engine runs
     * in the worker: a `blob:` URL minted there is dead in the tab DOM, so the
     * client mints its own URL from these bytes. Same lookup as `getUrl`,
     * including the peer-request fallback, but context-free.
     */
    getBytes: async (
      hash: string,
    ): Promise<{ data: Uint8Array; mime: string } | null> => {
      const assetsDir = `${this.driver.basePath}/assets`;
      let files = await this.driver.fs.list(assetsDir);
      let match = files.find((f) => f.startsWith(hash));

      if (!match && this.replicator && !this.peerMissingAssets.has(hash)) {
        const found = await this.replicator.requestAsset(hash);
        if (found) {
          files = await this.driver.fs.list(assetsDir);
          match = files.find((f) => f.startsWith(hash));
        } else {
          this.peerMissingAssets.add(hash);
        }
      }

      if (!match) return null;
      const data = await this.driver.fs.read(`${assetsDir}/${match}`);
      if (!data) return null;
      return { data, mime: this.guessMimeType(match) };
    },

    /**
     * Local-only presence. Deliberately does NOT fall back to peers: callers
     * use this to say "on this device" versus "on your other devices", and a
     * question that fetches on the way to answering cannot tell them apart.
     */
    has: async (hash: string): Promise<boolean> => {
      const files = await this.driver.fs.list(`${this.driver.basePath}/assets`);
      return files.some((f) => f.startsWith(hash));
    },

    delete: async (hash: string): Promise<void> => {
      const cachedUrl = this.blobUrlCache.get(hash);
      if (cachedUrl) {
        URL.revokeObjectURL(cachedUrl);
        this.blobUrlCache.delete(hash);
      }

      const files = await this.driver.fs.list(`${this.driver.basePath}/assets`);
      for (const file of files) {
        if (file.startsWith(hash)) {
          await this.driver.fs.delete(`${this.driver.basePath}/assets/${file}`);
        }
      }
    },
  };

  // ---------------------------------------------------------------------------
  // Sync — platform-specific, must be provided
  // ---------------------------------------------------------------------------

  sync: Platform["sync"] = {
    async joinRoom() {
      invariant(false, "Sync not initialized");
    },
    async leaveRoom() {
      invariant(false, "Sync not initialized");
    },
    sendOperations() {
      invariant(false, "Sync not initialized");
    },
    sendSyncRequest() {
      invariant(false, "Sync not initialized");
    },
    sendSyncResponse() {
      invariant(false, "Sync not initialized");
    },
    sendAwareness() {
      invariant(false, "Sync not initialized");
    },
    onPageEvents() {
      return () => {};
    },
    getConnectionState() {
      return "disconnected" as const;
    },
    onConnectionChange() {
      return () => {};
    },
    getConnectedPeers() {
      return [];
    },
    onConnectedPeersChange() {
      return () => {};
    },
    onSyncingSpacesChange(cb: (spaceIds: string[]) => void) {
      cb([]);
      return () => {};
    },
    onPeerVersionMismatch() {
      return () => {};
    },
  };

  /** Replace the sync implementation (called by platform init) */
  setSync(sync: Platform["sync"]): void {
    this.sync = sync;
  }

  // ---------------------------------------------------------------------------
  // Ops (CRDT operation persistence)
  // ---------------------------------------------------------------------------

  /**
   * Write a page's initial heading `block_insert`, and return the op so the
   * caller can push the same one to peers. INSERT OR IGNORE because every peer
   * derives it independently — the second writer is a no-op, not a conflict.
   */
  private async persistInitBlockOp(
    pageId: string,
  ): Promise<ReturnType<typeof initBlockOp>> {
    const op = initBlockOp(pageId);
    await this.driver.db.mutate(
      "INSERT OR IGNORE INTO ops (scope_id, peer_id, clock, type, data, timestamp) VALUES (?, ?, ?, ?, ?, ?)",
      [
        pageId,
        op.clock.peerId,
        op.clock.counter,
        op.op,
        new TextEncoder().encode(JSON.stringify(op)),
        Date.now(),
      ],
    );
    return op;
  }

  /**
   * Batch-insert ops using multi-row INSERT to minimise IPC round-trips on iOS.
   * Returns how many were new; ops already stored are skipped.
   */
  private async insertOpsBatch(
    pageId: string,
    ops: import("@tasfer/editor/state-types").Operation[],
    now: number,
  ): Promise<number> {
    if (ops.length === 0) return 0;
    let inserted = 0;
    // An un-upgraded peer still sends the page-agnostic `__init__:0` identity;
    // re-key it before it reaches the UNIQUE(scope_id, peer_id, clock) index,
    // where it would collide with whichever page's heading block got there
    // first and be dropped.
    const operations = ops.map(normalizeInitOp);
    // SQLite's default SQLITE_MAX_VARIABLE_NUMBER is 999; each row uses 6 params.
    // Chunk at 100 rows (600 params) to stay well within every platform's limit.
    const CHUNK = 100;
    for (let i = 0; i < operations.length; i += CHUNK) {
      const chunk = operations.slice(i, i + CHUNK);
      const placeholders = chunk.map(() => "(?, ?, ?, ?, ?, ?)").join(", ");
      const params: unknown[] = [];
      for (const op of chunk) {
        params.push(
          pageId,
          op.clock.peerId,
          op.clock.counter,
          op.op,
          new TextEncoder().encode(JSON.stringify(op)),
          now,
        );
      }
      const result = await this.driver.db.mutate(
        `INSERT OR IGNORE INTO ops (scope_id, peer_id, clock, type, data, timestamp) VALUES ${placeholders}`,
        params,
      );
      inserted += result.changes;
    }
    return inserted;
  }

  ops = {
    persist: async (
      pageId: string,
      operations: import("@tasfer/editor/state-types").Operation[],
    ): Promise<void> => {
      await this.insertOpsBatch(pageId, operations, Date.now());
      // The doc ops just changed and they — not any denormalized metadata — are
      // the source of truth for the page's title columns. Re-derive them, the
      // same as the remote path (handleRemotePageOps). The body editor's
      // app-layer save only fires for edits it sees as local and only when the
      // VISIBLE title text changes, so it misses two cases this covers: edits
      // made through a secondary surface (a TitleEditor windows the shared doc,
      // so the body sees them as remote) and marks-only heading edits (wrapping
      // a run as inline math changes title_md's `$…$` projection but not the
      // plain title). Debounced + no-op-guarded in scheduleTitleRefresh.
      this.scheduleTitleRefresh(pageId);
    },

    /** Convert blocks to CRDT ops and persist them (used by import) */
    writeBlocks: async (
      pageId: string,
      blocks: import("@tasfer/editor/serlization/loadPage").Block[],
    ): Promise<void> => {
      const { blocksToOps } = await import("@tasfer/editor/sync/snapshot-diff");
      const { createIdGenerator, generatePeerId } =
        await import("@tasfer/editor/sync/id");
      const { createHLC, tickHLC } = await import("@tasfer/editor/sync/hlc");

      const peerId = generatePeerId();
      const nextId = createIdGenerator(peerId);
      let hlc = createHLC(peerId);
      const getClock = () => {
        hlc = tickHLC(hlc);
        return hlc;
      };

      const ops = blocksToOps(blocks, {
        pageId,
        peerId,
        nextId,
        getClock,
        schema: appDataSchema,
        existingFirstBlockId: initBlockId(pageId),
      });
      await this.ops.persist(pageId, ops);

      // Broadcast to connected peers so they get the content immediately
      if (this.replicator && ops.length > 0) {
        const spaceId = await this.getPageSpaceId(pageId);
        if (spaceId) {
          this.replicator.pushPageOps(spaceId, pageId, ops);
        }
      }
    },

    load: async (
      pageId: string,
    ): Promise<import("@tasfer/editor/state-types").Operation[]> => {
      const rows = await this.driver.db.query<{ data: Uint8Array }>(
        "SELECT data FROM ops WHERE scope_id = ? ORDER BY clock, peer_id",
        [pageId],
      );
      const ops: import("@tasfer/editor/state-types").Operation[] = [];
      for (const r of rows) {
        try {
          ops.push(JSON.parse(new TextDecoder().decode(r.data as Uint8Array)));
        } catch {
          /* skip corrupted ops */
        }
      }
      return ops;
    },
  };

  // ---------------------------------------------------------------------------
  // Storage usage — read-only, see storage-usage.ts
  // ---------------------------------------------------------------------------

  storage = {
    usage: (): Promise<StorageUsage> =>
      computeStorageUsage({
        store: {
          listSpaceIds: async () =>
            (
              await this.driver.db.query<{ id: string }>("SELECT id FROM spaces")
            ).map((row) => row.id),
          getSpace: async (id) =>
            (
              await this.driver.db.query<{
                name: string;
                personal: number;
                archived_at: string | null;
              }>("SELECT name, personal, archived_at FROM spaces WHERE id = ?", [
                id,
              ])
            )[0] ?? null,
          listPageIds: async () =>
            (
              await this.driver.db.query<{ id: string }>("SELECT id FROM pages")
            ).map((row) => row.id),
          getPage: async (id) =>
            (
              await this.driver.db.query<{
                title: string;
                color: string | null;
                space_id: string | null;
                archived_at: string | null;
              }>(
                "SELECT title, color, space_id, archived_at FROM pages WHERE id = ?",
                [id],
              )
            )[0] ?? null,
          listOpData: async (scopeId) =>
            (
              await this.driver.db.query<{ data: Uint8Array }>(
                "SELECT data FROM ops WHERE scope_id = ? ORDER BY clock, peer_id",
                [scopeId],
              )
            ).map((row) => row.data),
          listImagesOnPage: async (pageId) => {
            try {
              const cached = await this.loadSnapshot(pageId);
              const blocks =
                cached && vvEqual(cached.vv, await this.pageClockVV(pageId))
                  ? cached.blocks
                  : (await this.rebuildBlocksFromOps(pageId))?.blocks;
              return blocks
                ? hashesOf(collectAssetRefs(blocks, appDataSchema))
                : null;
            } catch {
              return null;
            }
          },
          listProfilePictures: async () =>
            hashesOf(
              (
                await this.driver.db.query<{ avatar: string }>(
                  `SELECT avatar FROM identity WHERE avatar IS NOT NULL
                   UNION SELECT avatar FROM space_members WHERE avatar IS NOT NULL`,
                )
              ).map((row) => row.avatar),
            ),
        },
        fs: this.driver.fs,
        basePath: this.driver.basePath,
      }),
  };

  // ---------------------------------------------------------------------------
  // Filesystem snapshots — fast page-open path for large op logs
  // ---------------------------------------------------------------------------

  private snapshotPath(pageId: string): string {
    return `${this.driver.basePath}/snapshots/${pageId}.json`;
  }

  snapshots = {
    save: async (
      pageId: string,
      blocks: import("@tasfer/editor/serlization/loadPage").Block[],
      vv: Record<string, number>,
      idCounter: number,
    ): Promise<void> => {
      try {
        // `vv` is supplied by the caller and describes the exact op set these
        // blocks reflect — it is NOT re-derived from the ops table here, because
        // a frontier read at this instant can include ops not yet folded into
        // `blocks` (e.g. a remote op persisted but not yet applied to the doc).
        // Strip ephemeral render cache before persisting — cachedLayout is a
        // large, per-canvas-width measured-layout object, invalid across sessions
        // and screen sizes.
        const cleanBlocks = blocks.map(({ cachedLayout: _l, ...b }) => b);
        const data = new TextEncoder().encode(
          JSON.stringify({
            format: PAGE_SNAPSHOT_FORMAT,
            vv,
            idCounter,
            blocks: cleanBlocks,
          }),
        );
        await this.driver.fs.write(this.snapshotPath(pageId), data);
      } catch (err) {
        console.warn("[Engine] Failed to save snapshot:", err);
      }
    },
  };

  private async loadSnapshot(pageId: string): Promise<{
    vv: Record<string, number>;
    idCounter: number;
    blocks: import("@tasfer/editor/serlization/loadPage").Block[];
  } | null> {
    try {
      const data = await this.driver.fs.read(this.snapshotPath(pageId));
      if (!data) return null;
      const parsed = JSON.parse(new TextDecoder().decode(data));
      // Snapshots written before the vv-token format (or otherwise malformed)
      // lack `vv`; treat them as untrusted so the caller replays the log and
      // rewrites a well-formed snapshot.
      if (
        !parsed ||
        parsed.format !== PAGE_SNAPSHOT_FORMAT ||
        typeof parsed.vv !== "object" ||
        parsed.vv === null ||
        typeof parsed.idCounter !== "number"
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  /**
   * The clock-based version vector (`{ [clockPeerId]: maxClockCounter }`) of a
   * page's op log, read straight from the indexed `ops` columns without
   * deserializing op bodies. This is the same frontier the sync layer compares
   * against, and the token a filesystem snapshot is validated by.
   */
  private async pageClockVV(pageId: string): Promise<Record<string, number>> {
    const rows = await this.driver.db.query<{
      peer_id: string;
      max_clock: number;
    }>(
      "SELECT peer_id, MAX(clock) as max_clock FROM ops WHERE scope_id = ? GROUP BY peer_id",
      [pageId],
    );
    const vv: Record<string, number> = {};
    for (const row of rows) vv[row.peer_id] = row.max_clock;
    return vv;
  }

  // ---------------------------------------------------------------------------
  // Space CRDT: Remote ops handling (called by sync layer)
  // ---------------------------------------------------------------------------

  /** Apply remote space operations received from a peer */
  async handleRemoteSpaceOps(
    spaceId: string,
    ops: SpaceOperation[],
  ): Promise<void> {
    const avatarRefs: string[] = [];
    let certsArrived = false;
    for (const op of ops) {
      // Apply first, save second. A saved op counts as received and no peer
      // sends it again, so a reload between the two must leave it unsaved: the
      // next sync then brings it back, and applying it twice is harmless. An op
      // that fails to apply is still saved, or it would block every op after it
      // from the same author.
      try {
        await this.applySpaceOp(op);
      } finally {
        await this.storeSpaceOp(op);
      }

      // A member_add in a space we belong to is how we learn about a co-member
      // nobody introduced us to. Connect to them directly rather than routing
      // through whoever added them; addPeer re-checks membership itself, so a
      // key named in a space we are not in gets nowhere.
      if (op.op === "member_add" && this.replicator) {
        const identity = await this.identity.get();
        if (op.publicKey !== identity.publicKey) {
          void this.replicator.addPeer(op.publicKey).catch((e: unknown) => {
            const msg = e instanceof Error ? e.message : String(e);
            console.error(
              `[Engine] failed to connect to new member ${op.publicKey.slice(0, 8)}: ${msg}`,
            );
          });
        }
      }

      // A certificate can arrive after the member_add it vouches for — the
      // addPeer above would have refused that key while the space was personal
      // and the device unknown. Admission is a read-time join, so re-running
      // the reconciler is all that is needed to pick the member up.
      if (op.op === "device_add" && this.replicator) {
        certsArrived = true;
      }

      if (
        op.op === "member_set" &&
        op.field === "avatar" &&
        typeof op.value === "string"
      ) {
        avatarRefs.push(op.value);
      }
    }
    if (certsArrived) {
      await this.replicator?.refreshSpaces().catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        console.error(`[Engine] refreshSpaces after device_add failed: ${msg}`);
      });
    }
    // Only a space_set can be the space's earliest one.
    if (ops.some((op) => op.op === "space_set")) {
      await this.refreshSpaceOrigin(spaceId);
    }
    this.assetPrefetcher.noteRefs(avatarRefs);
    this.notifySpaceChange(spaceId);
  }

  /** Apply remote page content operations received from a peer */
  async handleRemotePageOps(
    pageId: string,
    ops: import("@tasfer/editor/state-types").Operation[],
  ): Promise<void> {
    // An op at or below the newest clock we already hold from its author fills
    // a hole in the log: a live op that was lost and has now been fetched
    // again. The page snapshot is judged fresh by newest clock per author, and
    // a filled hole leaves that unchanged, so the snapshot would keep serving
    // the page without this op. Drop it; the next open rebuilds from the log.
    const normalized = ops.map(normalizeInitOp);
    const newest = new Map<string, number>();
    for (const author of new Set(normalized.map((op) => op.clock.peerId))) {
      const rows = await this.driver.db.query<{ max_clock: number | null }>(
        "SELECT MAX(clock) as max_clock FROM ops WHERE scope_id = ? AND peer_id = ?",
        [pageId, author],
      );
      newest.set(author, rows[0]?.max_clock ?? -1);
    }
    const isLate = (op: (typeof normalized)[number]) =>
      op.clock.counter <= (newest.get(op.clock.peerId) ?? -1);

    const now = Date.now();
    const lateInserted = await this.insertOpsBatch(
      pageId,
      normalized.filter(isLate),
      now,
    );
    await this.insertOpsBatch(
      pageId,
      normalized.filter((op) => !isLate(op)),
      now,
    );
    if (lateInserted > 0) {
      await this.driver.fs.delete(this.snapshotPath(pageId)).catch(() => {});
    }
    // The doc ops just changed and they — not any replicated metadata — are
    // the source of truth for the page's title columns. Re-derive them.
    this.scheduleTitleRefresh(pageId);
  }

  // ---------------------------------------------------------------------------
  // Derived titles — pages.title / pages.title_md are LOCAL caches of the doc
  // ---------------------------------------------------------------------------

  /** Per-page debounce timers for {@link scheduleTitleRefresh}. */
  private titleRefreshTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /**
   * Re-derive the title columns for a page whose content ops changed, after a
   * short per-page debounce. Remote edits stream in as many small batches
   * (one per broadcast), and each refresh replays the page's op log — the
   * debounce collapses a typing burst into one rebuild.
   */
  private scheduleTitleRefresh(pageId: string): void {
    const pending = this.titleRefreshTimers.get(pageId);
    if (pending) clearTimeout(pending);
    this.titleRefreshTimers.set(
      pageId,
      setTimeout(() => {
        this.titleRefreshTimers.delete(pageId);
        this.rebuildBlocksFromOps(pageId)
          .then((rebuilt) => {
            if (rebuilt) {
              // Blocks in hand — pull any assets the changed doc references
              // before anyone opens the page.
              this.assetPrefetcher.noteRefs(
                collectAssetRefs(rebuilt.blocks, appDataSchema),
              );
              return this.refreshDerivedTitlesFromBlocks(
                pageId,
                rebuilt.blocks,
              );
            }
          })
          .catch((err) =>
            console.warn("[Engine] Failed to refresh derived titles:", err),
          );
      }, 1000),
    );
  }

  /**
   * Update the derived title columns from blocks the caller already has (no
   * op-log replay), notifying space listeners only when something actually
   * changed. This is the single writer that keeps `pages.title`/`title_md`
   * mirroring the doc — the doc's operation log stays the source of truth,
   * and these columns are just a rebuildable index over it for list views.
   */
  private async refreshDerivedTitlesFromBlocks(
    pageId: string,
    blocks: import("@tasfer/editor/serlization/loadPage").Block[],
    /** Leave the space listeners alone; the caller tells them once at the end. */
    quiet = false,
  ): Promise<string | null> {
    const { title, titleMd } = deriveTitles(blocks);
    const bodyText = extractBodyText(blocks);
    const excerpt = deriveExcerpt(blocks);
    const rows = await this.driver.db.query<{
      title: string;
      title_md: string;
      body_text: string | null;
      excerpt: string | null;
      space_id: string | null;
    }>(
      "SELECT title, title_md, body_text, excerpt, space_id FROM pages WHERE id = ?",
      [pageId],
    );
    if (rows.length === 0) return null;
    const row = rows[0];
    const titleChanged = row.title !== title || row.title_md !== titleMd;
    const bodyChanged = row.body_text !== bodyText;
    const excerptChanged = row.excerpt !== excerpt;
    if (!titleChanged && !bodyChanged && !excerptChanged) return null;

    // A column still NULL is being filled in for the first time (a page from
    // before it existed), which is no edit: the page keeps its updated_at, so
    // the backfill does not make every old page look just edited.
    const edited =
      titleChanged ||
      (bodyChanged && row.body_text !== null) ||
      (excerptChanged && row.excerpt !== null);
    await this.driver.db.mutate(
      edited
        ? "UPDATE pages SET title = ?, title_md = ?, body_text = ?, excerpt = ?, updated_at = ? WHERE id = ?"
        : "UPDATE pages SET title = ?, title_md = ?, body_text = ?, excerpt = ? WHERE id = ?",
      edited
        ? [title, titleMd, bodyText, excerpt, new Date().toISOString(), pageId]
        : [title, titleMd, bodyText, excerpt, pageId],
    );
    // The title and the excerpt are what lists show. Typing further down a
    // long page changes only the search text, which refreshes without
    // churning the lists.
    if (!(titleChanged || excerptChanged) || !row.space_id) return null;
    if (!quiet) this.notifySpaceChange(row.space_id);
    return row.space_id;
  }

  /**
   * One-time (per page) backfill of pages.body_text for the local search index,
   * and of pages.excerpt for the lists. Each is NULL on rows that predate its
   * column, so rebuild each such page's blocks from its op log and derive the
   * text. Runs in the background
   * off init so it never blocks startup, and is naturally idempotent: only NULL
   * rows are touched, and pages with no content ops get '' so an empty page is
   * not rescanned every boot. Existing title columns are unaffected — the write
   * only fires when a derived value actually differs.
   */
  private async backfillBodyText(): Promise<void> {
    const rows = await this.driver.db.query<{ id: string }>(
      "SELECT id FROM pages WHERE body_text IS NULL OR excerpt IS NULL",
    );
    // Lists are told once per space at the end, not once per page.
    const changed = new Set<string>();
    for (const { id } of rows) {
      try {
        const rebuilt = await this.rebuildBlocksFromOps(id);
        if (rebuilt) {
          const space = await this.refreshDerivedTitlesFromBlocks(
            id,
            rebuilt.blocks,
            true,
          );
          if (space) changed.add(space);
        }
        // rebuildBlocksFromOps returns null for a page with no content ops,
        // so nothing above wrote it; pin the NULL columns that remain to '' —
        // this is the one place that distinction is resolved, keeping
        // backfill idempotent.
        await this.driver.db.mutate(
          `UPDATE pages SET body_text = COALESCE(body_text, ''),
                            excerpt = COALESCE(excerpt, '')
           WHERE id = ? AND (body_text IS NULL OR excerpt IS NULL)`,
          [id],
        );
      } catch (err) {
        console.warn("[Engine] body_text backfill failed for", id, err);
      }
    }
    for (const space of changed) this.notifySpaceChange(space);
  }

  /**
   * Seed the asset prefetcher with every reference reachable from local data:
   * all pages' blocks (archived included — they can be restored) plus member
   * avatars. Runs once per boot in the background, so assets referenced by
   * pages that synced while their holder was only briefly online — or before
   * eager prefetch existed — are pulled without anyone opening the page.
   * Uses the page snapshot when it is current and replays the op log
   * otherwise, the same fast/slow split as pages.get.
   */
  private async sweepAssetRefs(): Promise<void> {
    const members = await this.driver.db.query<{ avatar: string }>(
      "SELECT DISTINCT avatar FROM space_members WHERE avatar IS NOT NULL",
    );
    this.assetPrefetcher.noteRefs(members.map((m) => m.avatar));

    const pages = await this.driver.db.query<{ id: string }>(
      "SELECT id FROM pages",
    );
    for (const { id } of pages) {
      try {
        const currentVV = await this.pageClockVV(id);
        const cached = await this.loadSnapshot(id);
        let blocks =
          cached && vvEqual(cached.vv, currentVV) ? cached.blocks : null;
        if (!blocks) {
          const rebuilt = await this.rebuildBlocksFromOps(id);
          if (rebuilt) {
            blocks = rebuilt.blocks;
            // Persist the rebuilt snapshot so the next boot's sweep (and the
            // next page open) take the fast path.
            this.snapshots
              .save(id, blocks, rebuilt.vv, rebuilt.idCounter)
              .catch(() => {});
          }
        }
        if (blocks) {
          this.assetPrefetcher.noteRefs(
            collectAssetRefs(blocks, appDataSchema),
          );
        }
      } catch (err) {
        console.warn("[Engine] asset sweep failed for page", id, err);
      }
    }
  }

  /**
   * Build a sync response for a requesting peer: every op it has not seen.
   *
   * "Not seen" is judged two ways. An op newer than the newest the peer holds
   * from that author is always sent. And when the peer sent `tallies`, an
   * author whose tally disagrees with ours is sent again in full, which is how
   * an op lost in the middle gets back to it (see ./op-tally).
   */
  async buildSpaceSyncResponse(
    spaceId: string,
    remoteSpaceVV: Record<string, number>,
    remotePageVVs: Record<string, Record<string, number>>,
    remoteTallies?: PullTallies,
  ): Promise<{
    spaceOps: SpaceOperation[];
    pageOps: Record<string, import("@tasfer/editor/state-types").Operation[]>;
  }> {
    // Get missing space ops
    const allSpaceOps = await this.getSpaceOps(spaceId);
    const resendSpace = gapAuthors(
      allSpaceOps.map((op) => ({
        peer: op.clock.peerId,
        clock: op.clock.counter,
      })),
      remoteSpaceVV,
      remoteTallies?.space,
    );
    const missingSpaceOps = allSpaceOps.filter((op) => {
      const known = remoteSpaceVV[op.clock.peerId] ?? -1;
      return op.clock.counter > known || resendSpace.has(op.clock.peerId);
    });

    // Get every local page frontier in one query, then only fetch ops for
    // pages where we have something the remote hasn't seen.
    const localRows = await this.driver.db.query<{
      page_id: string;
      peer_id: string;
      max_clock: number;
      n: number;
      s: number;
    }>(
      `SELECT o.scope_id as page_id, o.peer_id, MAX(o.clock) as max_clock,
              ${TALLY_SQL.replaceAll("clock", "o.clock")}
       FROM ops o
       INNER JOIN pages p ON p.id = o.scope_id
       WHERE p.space_id = ?
       GROUP BY o.scope_id, o.peer_id`,
      [spaceId],
    );

    const localPages: Record<
      string,
      Record<string, { max: number; count: number; sum: number }>
    > = {};
    for (const row of localRows) {
      (localPages[row.page_id] ??= {})[row.peer_id] = {
        max: Number(row.max_clock),
        count: Number(row.n),
        sum: Number(row.s),
      };
    }

    const pageOps: Record<
      string,
      import("@tasfer/editor/state-types").Operation[]
    > = {};
    for (const [pageId, local] of Object.entries(localPages)) {
      const remoteVV = remotePageVVs[pageId] ?? {};
      const remoteTally = remoteTallies?.pages[pageId];

      // Skip this page if the remote already has everything we have: nothing
      // newer than its frontier, and no author whose tally points at a hole.
      // An author we hold newer ops from is not judged here — the page is
      // loaded for it anyway, and gapAuthors compares like with like below.
      const worthLoading = Object.entries(local).some(([peerId, ours]) => {
        const known = remoteVV[peerId] ?? -1;
        if (ours.max > known) return true;
        const theirs = remoteTally?.[peerId];
        if (!theirs) return false;
        if (ours.max === known) {
          return ours.count !== theirs[0] || ours.sum !== theirs[1];
        }
        return ours.count > theirs[0];
      });
      if (!worthLoading) continue;

      const rows = await this.driver.db.query<{
        data: Uint8Array;
        peer_id: string;
        clock: number;
      }>(
        "SELECT data, peer_id, clock FROM ops WHERE scope_id = ? ORDER BY clock",
        [pageId],
      );

      const resend = gapAuthors(
        rows.map((row) => ({ peer: row.peer_id, clock: row.clock })),
        remoteVV,
        remoteTally,
      );
      const missing: import("@tasfer/editor/state-types").Operation[] = [];
      for (const row of rows) {
        const known = remoteVV[row.peer_id] ?? -1;
        if (row.clock > known || resend.has(row.peer_id)) {
          try {
            missing.push(
              JSON.parse(new TextDecoder().decode(row.data as Uint8Array)),
            );
          } catch {
            /* skip corrupted ops */
          }
        }
      }
      if (missing.length > 0) {
        pageOps[pageId] = missing;
      }
    }

    return { spaceOps: missingSpaceOps, pageOps };
  }

  /** Build a per-page sync response: return ops the requester is missing + local VV */
  async buildPageSyncResponse(
    pageId: string,
    remoteVV: Record<string, number>,
  ): Promise<{
    ops: import("@tasfer/editor/state-types").Operation[];
    versionVector: Record<string, number>;
  }> {
    const rows = await this.driver.db.query<{
      data: Uint8Array;
      peer_id: string;
      clock: number;
    }>(
      "SELECT data, peer_id, clock FROM ops WHERE scope_id = ? ORDER BY clock",
      [pageId],
    );

    const missing: import("@tasfer/editor/state-types").Operation[] = [];
    const localVV: Record<string, number> = {};
    for (const row of rows) {
      // Build local VV
      if (
        localVV[row.peer_id] === undefined ||
        row.clock > localVV[row.peer_id]
      ) {
        localVV[row.peer_id] = row.clock;
      }
      // Collect missing ops
      const known = remoteVV[row.peer_id] ?? -1;
      if (row.clock > known) {
        try {
          missing.push(
            JSON.parse(new TextDecoder().decode(row.data as Uint8Array)),
          );
        } catch {
          /* skip corrupted */
        }
      }
    }
    return { ops: missing, versionVector: localVV };
  }

  /**
   * How many ops we hold from each author, with a checksum, for a space's own
   * ops and for each of its pages. Sent with a pull so the peer answering it
   * can spot an op we lost in the middle (see ./op-tally).
   */
  async getOpTallies(spaceId: string): Promise<PullTallies> {
    const spaceRows = await this.driver.db.query<{
      peer_id: string;
      n: number;
      s: number;
    }>(
      `SELECT peer_id, ${TALLY_SQL} FROM ops WHERE scope_id = ? GROUP BY peer_id`,
      [`space:${spaceId}`],
    );
    const space: Record<string, OpTally> = {};
    for (const row of spaceRows) {
      space[row.peer_id] = [Number(row.n), Number(row.s)];
    }

    const pageRows = await this.driver.db.query<{
      page_id: string;
      peer_id: string;
      n: number;
      s: number;
    }>(
      `SELECT o.scope_id as page_id, o.peer_id,
              ${TALLY_SQL.replaceAll("clock", "o.clock")}
       FROM ops o
       INNER JOIN pages p ON p.id = o.scope_id
       WHERE p.space_id = ?
       GROUP BY o.scope_id, o.peer_id`,
      [spaceId],
    );
    const pages: Record<string, Record<string, OpTally>> = {};
    for (const row of pageRows) {
      (pages[row.page_id] ??= {})[row.peer_id] = [
        Number(row.n),
        Number(row.s),
      ];
    }
    return { space, pages };
  }

  /** Get the space version vector (for sync requests) */
  async getSpaceVV(spaceId: string): Promise<Record<string, number>> {
    const scopeId = `space:${spaceId}`;
    const rows = await this.driver.db.query<{
      peer_id: string;
      max_clock: number;
    }>(
      "SELECT peer_id, MAX(clock) as max_clock FROM ops WHERE scope_id = ? GROUP BY peer_id",
      [scopeId],
    );
    const vv: Record<string, number> = {};
    for (const r of rows) vv[r.peer_id] = r.max_clock;
    return vv;
  }

  /** Get page version vectors for all pages in a space */
  async getPageVVs(
    spaceId: string,
  ): Promise<Record<string, Record<string, number>>> {
    const rows = await this.driver.db.query<{
      page_id: string;
      peer_id: string;
      max_clock: number;
    }>(
      `SELECT o.scope_id as page_id, o.peer_id, MAX(o.clock) as max_clock
       FROM ops o
       INNER JOIN pages p ON p.id = o.scope_id
       WHERE p.space_id = ?
       GROUP BY o.scope_id, o.peer_id`,
      [spaceId],
    );

    const result: Record<string, Record<string, number>> = {};
    for (const row of rows) {
      if (!result[row.page_id]) result[row.page_id] = {};
      result[row.page_id][row.peer_id] = row.max_clock;
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // Private: Space CRDT helpers
  // ---------------------------------------------------------------------------

  private async getPrivateKey(): Promise<string> {
    const rows = await this.driver.db.query<{ private_key: string }>(
      "SELECT private_key FROM identity WHERE id = 1",
    );
    return rows[0].private_key;
  }

  /** Materialize a replicated `occurrence.<field>|<start>` page_set. */
  private async storeOccurrenceField(
    pageId: string,
    field: string,
    value: unknown,
    db: DbDriver = this.driver.db,
  ): Promise<void> {
    const bar = field.indexOf("|");
    if (bar < 0) return;
    const name = field.slice(OCCURRENCE_FIELD_PREFIX.length, bar);
    const col = OCCURRENCE_COLUMNS[name as OccurrenceField];
    if (!col) return;
    const key = field.slice(bar + 1);
    const stored =
      value === null || value === undefined
        ? null
        : typeof value === "boolean"
          ? value
            ? 1
            : 0
          : value;
    await db.mutate(
      `INSERT INTO page_occurrences (page_id, original_start, ${col})
       VALUES (?, ?, ?)
       ON CONFLICT (page_id, original_start) DO UPDATE SET ${col} = excluded.${col}`,
      [pageId, key, stored],
    );
  }

  /** Change one field of one occurrence, here and (in a space) for peers. */
  private async setOccurrenceField(
    spaceId: string | null,
    seriesId: string,
    key: string,
    field: OccurrenceField,
    value: unknown,
  ): Promise<void> {
    const name = `${OCCURRENCE_FIELD_PREFIX}${field}|${key}`;
    await this.storeOccurrenceField(seriesId, name, value);
    if (spaceId) {
      await this.emitSpaceOp(spaceId, {
        op: "page_set",
        pageId: seriesId,
        field: name,
        value: value ?? null,
      });
    }
  }

  /** Set replicated page fields that pages.update does not take. */
  private async setPageFields(
    spaceId: string | null,
    pageId: string,
    fields: { recurrenceId?: string | null; recurrenceStart?: string | null },
  ): Promise<void> {
    const cols = {
      recurrenceId: "recurrence_id",
      recurrenceStart: "recurrence_start",
    };
    for (const [field, value] of Object.entries(fields)) {
      if (value === undefined) continue;
      await this.driver.db.mutate(
        `UPDATE pages SET ${cols[field as keyof typeof cols]} = ?, updated_at = ? WHERE id = ?`,
        [value, new Date().toISOString(), pageId],
      );
      if (spaceId) {
        await this.emitSpaceOp(spaceId, {
          op: "page_set",
          pageId,
          field,
          value,
        });
      }
    }
  }

  /** Order that appends a page after `parentId`'s live children. */
  private async nextChildOrder(parentId: string): Promise<number> {
    const [row] = await this.driver.db.query<{ max_order: number | null }>(
      'SELECT MAX("order") as max_order FROM pages WHERE parent_id = ? AND archived_at IS NULL',
      [parentId],
    );
    return (row?.max_order ?? 0) + 1;
  }

  /**
   * Hand one series' per-occurrence changes and notes pages, from the key
   * `fromKey` on, to another series with the same dates.
   */
  private async moveOccurrences(
    spaceId: string | null,
    fromId: string,
    toId: string,
    fromKey: string,
  ): Promise<void> {
    const overrides = await this.driver.db.query<OccurrenceRow>(
      "SELECT * FROM page_occurrences WHERE page_id = ? AND original_start >= ?",
      [fromId, fromKey],
    );
    for (const o of overrides) {
      for (const [field, value] of occurrenceRowFields(o)) {
        await this.setOccurrenceField(
          spaceId,
          toId,
          o.original_start,
          field,
          value,
        );
        await this.setOccurrenceField(
          spaceId,
          fromId,
          o.original_start,
          field,
          null,
        );
      }
    }
    const forks = await this.driver.db.query<{ id: string }>(
      `SELECT id FROM pages WHERE recurrence_id = ? AND recurrence_start >= ?
       AND archived_at IS NULL`,
      [fromId, fromKey],
    );
    for (const f of forks) {
      await this.setPageFields(spaceId, f.id, { recurrenceId: toId });
      await this.pages.move({ id: f.id, parentId: toId });
    }
  }

  /**
   * A repeating event's first start moved from `oldStart` to `newStart` (an
   * "all events" edit). Its per-occurrence changes and notes pages are keyed
   * by the old dates; re-key them by the same shift so they stay with the
   * occurrences they were made for instead of being left on dates the series
   * no longer hits. Moved-occurrence times are absolute and stay as they are.
   */
  private async shiftSeriesOccurrences(
    seriesId: string,
    oldStart: string,
    newStart: string,
    tzid: string,
  ): Promise<void> {
    const spaceId = await this.getPageSpaceId(seriesId);
    const shift = (key: string) =>
      shiftOccurrenceKey(key, oldStart, newStart, tzid);

    const overrides = await this.driver.db.query<OccurrenceRow>(
      "SELECT * FROM page_occurrences WHERE page_id = ?",
      [seriesId],
    );
    // Clear every old key first, so a shift onto a key that is itself about
    // to move does not wipe what just landed there.
    for (const o of overrides) {
      for (const [field] of occurrenceRowFields(o)) {
        await this.setOccurrenceField(
          spaceId,
          seriesId,
          o.original_start,
          field,
          null,
        );
      }
    }
    for (const o of overrides) {
      for (const [field, value] of occurrenceRowFields(o)) {
        await this.setOccurrenceField(
          spaceId,
          seriesId,
          shift(o.original_start),
          field,
          value,
        );
      }
    }

    const forks = await this.driver.db.query<{
      id: string;
      recurrence_start: string;
    }>(
      `SELECT id, recurrence_start FROM pages
       WHERE recurrence_id = ? AND recurrence_start IS NOT NULL`,
      [seriesId],
    );
    for (const f of forks) {
      await this.setPageFields(spaceId, f.id, {
        recurrenceStart: shift(f.recurrence_start),
      });
    }
  }

  private async getPageSpaceId(pageId: string): Promise<string | null> {
    const rows = await this.driver.db.query<{ space_id: string | null }>(
      "SELECT space_id FROM pages WHERE id = ?",
      [pageId],
    );
    return rows[0]?.space_id ?? null;
  }

  private nextSpaceHlcCounter(spaceId: string): number {
    const current = this.spaceHlcCounters.get(spaceId) ?? 0;
    const next = current + 1;
    this.spaceHlcCounters.set(spaceId, next);
    return next;
  }

  private async emitSpaceOp(
    spaceId: string,
    partial: Record<string, unknown> & { op: string },
  ): Promise<void> {
    const identity = await this.identity.get();
    const counter = this.nextSpaceHlcCounter(spaceId);
    const clock: HLC = { counter, peerId: identity.publicKey };
    const id = `${identity.publicKey}:${counter}`;

    const op = {
      ...partial,
      id,
      clock,
      spaceId,
      at: Date.now(),
    } as SpaceOperation;
    await this.storeSpaceOp(op);
    // The caller already wrote this change locally. Record it as the value
    // this device holds, or an older op from a peer that arrives next would
    // pass the check and replace it here only — the two devices would then
    // show different values for good.
    this.lwwCheckFromOp(op);

    // When we locally add a member, recompute shared spaces so
    // broadcastToSpacePeers can reach them for this space.
    if (op.op === "member_add" && this.replicator) {
      if (op.publicKey !== identity.publicKey) {
        await this.replicator.addPeer(op.publicKey);
      }
    }

    // Broadcast to peers
    if (this.replicator) {
      this.replicator.pushSpaceOps(spaceId, [op]);
    }
  }

  /**
   * Re-derive `spaces.origin_at` from the space's earliest space_set op — its
   * author's `space_set name` at creation, which every member eventually holds,
   * so every device lands on the same value. Only space_set ops count: a member
   * who joins emits device_add ops before syncing, and their low counters must
   * not pass for the space's birth.
   */
  private async refreshSpaceOrigin(spaceId: string): Promise<void> {
    const [first] = await this.driver.db.query<{ data: Uint8Array }>(
      `SELECT data FROM ops
        WHERE scope_id = ? AND type = 'space_set'
        ORDER BY clock, peer_id
        LIMIT 1`,
      [`space:${spaceId}`],
    );
    let at: number | null = null;
    if (first) {
      try {
        const op = JSON.parse(new TextDecoder().decode(first.data)) as {
          at?: unknown;
        };
        if (typeof op.at === "number" && Number.isFinite(op.at)) at = op.at;
      } catch {
        /* corrupted op: leave the space unordered by origin */
      }
    }
    await this.driver.db.mutate("UPDATE spaces SET origin_at = ? WHERE id = ?", [
      at,
      spaceId,
    ]);
  }

  private async storeSpaceOp(op: SpaceOperation): Promise<void> {
    const scopeId = `space:${op.spaceId}`;
    const data = new TextEncoder().encode(JSON.stringify(op));
    // device_add names its subject in `deviceKey` rather than `publicKey`, so
    // index it the same way — enrollOwnDevices looks certificates up by it.
    const targetKey =
      (op as { publicKey?: string }).publicKey ??
      (op as { deviceKey?: string }).deviceKey ??
      null;
    await this.driver.db.mutate(
      "INSERT OR IGNORE INTO ops (scope_id, peer_id, clock, type, data, timestamp, target_key) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [
        scopeId,
        op.clock.peerId,
        op.clock.counter,
        op.op,
        data,
        Date.now(),
        targetKey,
      ],
    );

    // Update local HLC counter
    const current = this.spaceHlcCounters.get(op.spaceId) ?? 0;
    if (op.clock.counter > current) {
      this.spaceHlcCounters.set(op.spaceId, op.clock.counter);
    }
  }

  private async getSpaceOps(spaceId: string): Promise<SpaceOperation[]> {
    const scopeId = `space:${spaceId}`;
    const rows = await this.driver.db.query<{ data: Uint8Array }>(
      "SELECT data FROM ops WHERE scope_id = ? ORDER BY clock, peer_id",
      [scopeId],
    );
    const ops: SpaceOperation[] = [];
    for (const r of rows) {
      try {
        ops.push(JSON.parse(new TextDecoder().decode(r.data as Uint8Array)));
      } catch {
        /* skip corrupted */
      }
    }
    return ops;
  }

  /**
   * Check if an op's HLC wins for the given (spaceId, entity, field) slot.
   * If it wins (or is the first op for this slot), update the winner and return true.
   */
  private lwwCheck(
    spaceId: string,
    entity: string,
    field: string,
    clock: HLC,
  ): boolean {
    const key = `${spaceId}\0${entity}\0${field}`;
    const current = this.spaceLwwWinners.get(key);
    if (current) {
      // Incoming must be strictly greater to win
      if (
        clock.counter < current.counter ||
        (clock.counter === current.counter && clock.peerId <= current.peerId)
      ) {
        return false;
      }
    }
    this.spaceLwwWinners.set(key, {
      counter: clock.counter,
      peerId: clock.peerId,
    });
    return true;
  }

  /**
   * Write a winning `space_set` / `page_set` into the tables. The LWW check is
   * the caller's: live ops check against the winners map, the migrations
   * against the whole log. Takes the db handle so it can run in a transaction.
   */
  private async writeSetOp(
    db: DbDriver,
    op: SpaceOperation,
    now: string,
  ): Promise<void> {
    if (op.op === "space_set") {
      if (op.field !== "name") return;
      // Upsert so the space row is created when receiving ops for a space
      // we don't yet have locally (bootstrapping from a remote peer).
      await db.mutate(
        `INSERT INTO spaces (id, name, created_at) VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = ?`,
        [op.spaceId, op.value, now, op.value],
      );
      return;
    }
    if (op.op !== "page_set") return;
    // No title fields here: titles are derived locally from doc content
    // ops, never accepted as replicated metadata (see PageAdd docs).
    const fieldMap: Record<string, string> = {
      parentId: "parent_id",
      order: '"order"',
      color: "color",
      task: "task",
      done: "done",
      scheduledAt: "scheduled_at",
      duration: "duration",
      allDay: "all_day",
      recurrence: "recurrence",
      recurrenceId: "recurrence_id",
      recurrenceStart: "recurrence_start",
    };
    if (op.field.startsWith(OCCURRENCE_FIELD_PREFIX)) {
      await this.storeOccurrenceField(op.pageId, op.field, op.value, db);
      return;
    }
    const col = fieldMap[op.field];
    if (!col) return;
    let val = op.value;
    if (op.field === "task" || op.field === "done") {
      val = val ? 1 : 0;
    } else if (op.field === "allDay") {
      val = val === null ? null : val ? 1 : 0;
    }
    // Only a real change touches updated_at, so the migration re-writing
    // every field leaves pages that were right as they were.
    await db.mutate(
      `UPDATE pages SET ${col} = ?, updated_at = ?
        WHERE id = ? AND archived_at IS NULL AND ${col} IS NOT ?`,
      [val, now, op.pageId, val],
    );
  }

  private async applySpaceOp(op: SpaceOperation): Promise<void> {
    const now = new Date().toISOString();
    switch (op.op) {
      case "space_set":
        // `personal` is monotonic rather than LWW: it is set once — at
        // creation, or later by spaces.makePersonal — and no op ever clears
        // it. Resolving it last-writer-wins would let a later-clocked op turn
        // it off, which is the one thing the flag exists to rule out. Upsert,
        // since it can arrive before the name op for a space this replica has
        // never seen.
        if (op.field === "personal") {
          if (op.value === true) {
            await this.driver.db.mutate(
              `INSERT INTO spaces (id, created_at, personal) VALUES (?, ?, 1)
               ON CONFLICT(id) DO UPDATE SET personal = 1`,
              [op.spaceId, now],
            );
          }
          break;
        }
        if (!this.lwwCheck(op.spaceId, "space", op.field, op.clock)) break;
        await this.writeSetOp(this.driver.db, op, now);
        break;

      case "member_add": {
        // A rename outranks the name someone was added under, whichever comes
        // last: a peer sends this op again when it catches up, and taking its
        // name then would undo the rename on this device only.
        const renamed = this.spaceLwwWinners.has(
          `${op.spaceId}\0member:${op.publicKey}\0name`,
        );
        await this.driver.db.mutate(
          `INSERT INTO space_members (space_id, public_key, name, added_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(space_id, public_key) DO UPDATE SET name = ${renamed ? "name" : "excluded.name"}`,
          [op.spaceId, op.publicKey, op.name, now],
        );
        // Record the peer so it has a name to display. Membership is what
        // admits it to sync (see Replicator.admittedPeers), so this must not
        // re-raise `trusted` on conflict: a peer the local user revoked would
        // otherwise be readmitted by the next member_add naming it.
        await this.driver.db.mutate(
          `INSERT INTO peers (public_key, name, trusted) VALUES (?, ?, 1)
           ON CONFLICT(public_key) DO UPDATE SET name = COALESCE(?, name)`,
          [op.publicKey, op.name, op.name],
        );
        break;
      }

      case "device_add": {
        // Verify before caching. An unverifiable certificate is dropped from
        // the PROJECTION only — storeSpaceOp has already persisted the op, so
        // it still relays to other peers, who reach the same verdict
        // independently. Nothing here filters the log.
        const valid = await verifyDeviceCert(this.driver.crypto, {
          rootKey: op.rootKey,
          deviceKey: op.deviceKey,
          cert: op.cert,
          issuedAt: op.issuedAt,
        });
        if (!valid) {
          console.warn(
            `[Engine] rejected device cert for ${op.deviceKey.slice(0, 8)} under root ${op.rootKey.slice(0, 8)}: signature does not verify`,
          );
          break;
        }
        await this.storeDeviceCert({
          rootKey: op.rootKey,
          deviceKey: op.deviceKey,
          cert: op.cert,
          issuedAt: op.issuedAt,
        });
        // A personal space's membership is a read-time join against `devices`
        // (see queryVisibleMembers), so a certificate arriving after the
        // member_add it vouches for promotes that member with no replay. This
        // notify is what tells the transport to re-evaluate admission.
        break;
      }

      case "member_set": {
        if (
          !this.lwwCheck(
            op.spaceId,
            `member:${op.publicKey}`,
            op.field,
            op.clock,
          )
        )
          break;
        const memberFieldMap: Record<string, string> = {
          name: "name",
          avatar: "avatar",
        };
        const memberCol = memberFieldMap[op.field];
        if (memberCol) {
          await this.driver.db.mutate(
            `UPDATE space_members SET ${memberCol} = ? WHERE space_id = ? AND public_key = ? AND archived_at IS NULL`,
            [op.value, op.spaceId, op.publicKey],
          );
        }
        // Also update peer name if that's what changed
        if (op.field === "name") {
          await this.driver.db.mutate(
            "UPDATE peers SET name = ? WHERE public_key = ?",
            [op.value, op.publicKey],
          );
        }
        if (memberCol) await this.adoptOwnProfile(op);
        break;
      }

      case "page_add": {
        if (!this.lwwCheck(op.spaceId, `page:${op.pageId}`, "_alive", op.clock))
          break;
        const exists = await this.driver.db.query(
          "SELECT archived_at FROM pages WHERE id = ?",
          [op.pageId],
        );
        if (exists.length === 0) {
          // Title columns start empty ('' defaults) — they are derived locally
          // from the page's content ops as they arrive (refreshDerivedTitles).
          await this.driver.db.mutate(
            `INSERT INTO pages (id, parent_id, "order", space_id, task, color, scheduled_at, duration, all_day, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              op.pageId,
              op.parentId,
              op.order,
              op.spaceId,
              op.task ? 1 : 0,
              op.color ?? null,
              op.scheduledAt ?? null,
              op.duration ?? null,
              op.allDay !== undefined && op.allDay !== null
                ? op.allDay
                  ? 1
                  : 0
                : null,
              now,
              now,
            ],
          );
        } else if (exists[0].archived_at !== null) {
          // Un-archive: a page_add with higher HLC wins over a prior page_remove
          await this.driver.db.mutate(
            "UPDATE pages SET archived_at = NULL, updated_at = ? WHERE id = ?",
            [now, op.pageId],
          );
        }
        break;
      }

      case "page_remove":
        if (!this.lwwCheck(op.spaceId, `page:${op.pageId}`, "_alive", op.clock))
          break;
        await this.driver.db.mutate(
          "UPDATE pages SET archived_at = ? WHERE id = ? AND archived_at IS NULL",
          [now, op.pageId],
        );
        this.notifyPageDeleted(op.pageId);
        break;

      case "page_set": {
        if (!this.lwwCheck(op.spaceId, `page:${op.pageId}`, op.field, op.clock))
          break;
        await this.writeSetOp(this.driver.db, op, now);
        break;
      }
      default: {
        // Unknown space op type (e.g. from a newer peer). storeSpaceOp has
        // already persisted it to the log + version vector, so it survives and
        // propagates to other peers untouched (forward-compat) — we simply
        // don't materialize it into space/page state we can't model, mirroring
        // how the page-level reducer no-ops unknown ops. The SpaceOperation
        // union is append-only; see /docs/internals/compatibility.
        break;
      }
    }
  }

  private notifySpaceChange(spaceId: string) {
    for (const cb of this.spaceChangeListeners) cb(spaceId);
  }

  private notifyPageDeleted(pageId: string) {
    for (const cb of this.pageDeleteListeners) cb(pageId);
  }

  private notifyIdentityChange() {
    for (const cb of this.identityChangeListeners) cb();
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private async buildParentChain(
    parentId: string | null,
  ): Promise<PagePathSegment[]> {
    const chain: PagePathSegment[] = [];
    const visited = new Set<string>();
    let currentId = parentId;

    while (currentId && !visited.has(currentId)) {
      visited.add(currentId);
      const rows = await this.driver.db.query<{
        id: string;
        title: string;
        title_md: string;
        parent_id: string | null;
        color: string | null;
      }>(
        "SELECT id, title, title_md, parent_id, color FROM pages WHERE id = ? AND archived_at IS NULL",
        [currentId],
      );

      if (rows.length === 0) break;

      const r = rows[0];
      chain.unshift({
        id: r.id,
        title: r.title,
        titleMd: r.title_md,
        color: r.color,
      });
      currentId = r.parent_id;
    }

    return chain;
  }

  /**
   * Same result as `buildParentChain`, for many pages of one space: loads the
   * space's live pages in a single query and memoizes each ancestor chain.
   */
  private async spaceParentChainResolver(
    spaceId: string,
  ): Promise<(parentId: string | null) => PagePathSegment[]> {
    const rows = await this.driver.db.query<{
      id: string;
      title: string;
      title_md: string;
      parent_id: string | null;
      color: string | null;
    }>(
      "SELECT id, title, title_md, parent_id, color FROM pages WHERE space_id = ? AND archived_at IS NULL",
      [spaceId],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const chains = new Map<string, PagePathSegment[]>();

    const resolve = (
      id: string | null,
      visiting: Set<string>,
    ): PagePathSegment[] => {
      if (!id) return [];
      const cached = chains.get(id);
      if (cached) return cached;
      const r = byId.get(id);
      // A cycle ends the chain where it loops, as buildParentChain does.
      if (!r || visiting.has(id)) return [];
      visiting.add(id);
      const chain = [
        ...resolve(r.parent_id, visiting),
        { id: r.id, title: r.title, titleMd: r.title_md, color: r.color },
      ];
      chains.set(id, chain);
      return chain;
    };

    return (parentId) => resolve(parentId, new Set());
  }

  /**
   * Load a page's ops paired with the wall-clock time each was persisted.
   * Version history needs the timestamps to tell an editing session from the
   * silence around it; the plain op replay in `loadPageOps` does not.
   */
  private async loadTimedPageOps(
    pageId: string,
  ): Promise<
    import("@tasfer/editor/sync/version-history").TimedOperation[]
  > {
    const rows = await this.driver.db.query<{
      data: Uint8Array;
      timestamp: number;
    }>(
      "SELECT data, timestamp FROM ops WHERE scope_id = ? ORDER BY clock, peer_id",
      [pageId],
    );
    const timed: import("@tasfer/editor/sync/version-history").TimedOperation[] =
      [];
    for (const r of rows) {
      try {
        timed.push({
          op: JSON.parse(new TextDecoder().decode(r.data as Uint8Array)),
          timestamp: r.timestamp || 0,
        });
      } catch {
        /* skip corrupted */
      }
    }
    return timed;
  }

  /** Load all ops for a page as parsed Operation objects */
  private async loadPageOps(
    pageId: string,
  ): Promise<import("@tasfer/editor/state-types").Operation[]> {
    const rows = await this.driver.db.query<{ data: Uint8Array }>(
      "SELECT data FROM ops WHERE scope_id = ? ORDER BY clock, peer_id",
      [pageId],
    );
    const ops: import("@tasfer/editor/state-types").Operation[] = [];
    for (const r of rows) {
      try {
        ops.push(JSON.parse(new TextDecoder().decode(r.data as Uint8Array)));
      } catch {
        /* skip corrupted */
      }
    }
    return ops;
  }

  /**
   * Rebuild a page's Block[] from persisted CRDT ops, paired with the clock
   * version vector of those exact ops so the result can be persisted as a
   * snapshot whose validity token matches its blocks.
   */
  private async rebuildBlocksFromOps(pageId: string): Promise<{
    blocks: import("@tasfer/editor/serlization/loadPage").Block[];
    vv: Record<string, number>;
    idCounter: number;
  } | null> {
    const ops = await this.loadPageOps(pageId);
    if (ops.length === 0) return null;

    const { rebuildState } = await import("@tasfer/editor/sync/reducer");
    const { maxOpIdCounter } = await import("@tasfer/editor/sync/sync");
    const page = rebuildState(pageId, ops, appDataSchema);
    if (page.blocks.length === 0) return null;

    const vv: Record<string, number> = {};
    for (const op of ops) {
      const peer = op.clock.peerId;
      if (op.clock.counter > (vv[peer] ?? -1)) vv[peer] = op.clock.counter;
    }
    return { blocks: page.blocks, vv, idCounter: maxOpIdCounter(ops) };
  }
}

// =============================================================================
// Utilities
// =============================================================================

/**
 * Ranks which of *this host's* block types best names a version-history entry.
 * A heading the entry introduced reads as its subject ("added 'Pricing'");
 * body text is a fallback. The editor core cannot make this call — it has no
 * closed set of block types — so the host supplies it.
 */
function versionSubjectPriority(blockType: string): number {
  if (blockType.startsWith("heading")) return 2;
  if (blockType === "quote") return 1;
  return 0;
}

/**
 * A short plain-text excerpt of a page body centered on the first occurrence of
 * `query`, for search-result previews. Returns null when the query is empty or
 * doesn't appear in the body (e.g. it matched only the title). Newlines are
 * flattened to spaces and elided context is marked with an ellipsis; the match
 * itself is highlighted by the caller.
 */
const SNIPPET_RADIUS = 40;
function bodySnippet(bodyText: string | null, query: string): string | null {
  const q = query.trim();
  if (!q || !bodyText) return null;
  const flat = bodyText.replace(/\s+/g, " ").trim();
  const idx = flat.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return null;

  const start = Math.max(0, idx - SNIPPET_RADIUS);
  const end = Math.min(flat.length, idx + q.length + SNIPPET_RADIUS);
  let snippet = flat.slice(start, end);
  if (start > 0) snippet = "…" + snippet;
  if (end < flat.length) snippet = snippet + "…";
  return snippet;
}

/** The stored files that asset refs name; a ref to anything else is dropped. */
function hashesOf(refs: string[]): string[] {
  return refs.map(assetHashFromRef).filter((hash) => hash !== null);
}

/**
 * Exact equality of two clock version vectors. A peer present in one side with
 * counter -1 (never seen) is treated as absent, so `{}` and `{ p: -1 }` compare
 * equal — though MAX(clock) never yields a sentinel in practice.
 */
function vvEqual(
  a: Record<string, number>,
  b: Record<string, number>,
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if ((a[k] ?? -1) !== (b[k] ?? -1)) return false;
  }
  return true;
}

/**
 * Filename for an asset stored under `assets/`, as `<sha256-hex>.<ext>`.
 *
 * Both components can originate off-device: a peer supplies them in a binary
 * asset frame, and `ext` also comes from a picked file's name. This is the one
 * place the path is assembled, so it is where they are constrained — a hash
 * must be a full SHA-256 digest, and anything that is not a short alphanumeric
 * extension degrades to `bin`. Neither component can then escape `assets/`.
 */
export function assetFileName(hash: string, ext: string): string {
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    throw new Error(`Invalid asset hash: ${hash}`);
  }
  const lower = ext.toLowerCase();
  return `${hash}.${/^[a-z0-9]{1,8}$/.test(lower) ? lower : "bin"}`;
}

async function hashBytes(data: Uint8Array): Promise<string> {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    data.buffer as ArrayBuffer,
  );
  return bytesToHex(new Uint8Array(hash));
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return bytes;
}

/**
 * Derive a shared signaling encryption key from the pairing secret
 * and both peers' public keys. Both sides independently compute the
 * same key — used for all future signaling through Cloudflare.
 */
async function deriveSharedSignalingKey(
  secretHex: string,
  pubA: string,
  pubB: string,
): Promise<string> {
  const secret = hexToBytes(secretHex);
  const sorted = pubA < pubB ? `${pubA}:${pubB}` : `${pubB}:${pubA}`;
  const info = new TextEncoder().encode("tasfer-shared-key:" + sorted);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    secret.buffer as ArrayBuffer,
    "HKDF",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info },
    keyMaterial,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}
