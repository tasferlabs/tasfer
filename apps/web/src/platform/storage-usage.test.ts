/**
 * The Storage screen's numbers. The totals must add up however an image is
 * shared: it counts once in every total, under a live page when one uses it,
 * and in the trash only when nothing live does.
 */

import { describe, expect, it } from "vitest";
import {
  computeStorageUsage,
  type SizedFsDriver,
  type StorageUsagePageRow,
  type StorageUsageSpaceRow,
  type StorageUsageStore,
} from "./storage-usage";

/** Whole rows as the database holds them; the measurement reads a few columns. */
type SpaceRow = StorageUsageSpaceRow & { id: string } & Record<string, unknown>;
type PageRow = StorageUsagePageRow & { id: string } & Record<string, unknown>;

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);
const HASH_D = "d".repeat(64);

const encoder = new TextEncoder();

/** An op of exactly `bytes` bytes that names the given stored files. */
function op(bytes: number, ...hashes: string[]): Uint8Array {
  const text = hashes.map((hash) => `"url":"${hash}"`).join(",");
  return encoder.encode(text.padEnd(bytes, " "));
}

function space(id: string, patch: Partial<SpaceRow> = {}): SpaceRow {
  return {
    id,
    name: id,
    archived_at: null,
    archive_stamp: 0,
    archive_by: null,
    created_at: "2026-01-01T00:00:00.000Z",
    personal: 0,
    origin_at: null,
    ...patch,
  };
}

function page(id: string, patch: Partial<PageRow> = {}): PageRow {
  return {
    id,
    title: id,
    title_md: id,
    parent_id: null,
    order: 0,
    space_id: null,
    task: 0,
    color: null,
    scheduled_at: null,
    duration: null,
    all_day: null,
    recurrence_id: null,
    archived_at: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...patch,
  };
}

function fakeStore(
  spaces: SpaceRow[],
  pages: PageRow[],
  ops: Record<string, Uint8Array[]>,
  /** What each page holds now. A page left out cannot be read. */
  now: Record<string, string[]> = {},
  profilePictures: string[] = [],
): StorageUsageStore {
  return {
    listImagesOnPage: async (pageId: string) => now[pageId] ?? null,
    listProfilePictures: async () => profilePictures,
    listSpaceIds: async () => spaces.map((row) => row.id),
    getSpace: async (id: string) => spaces.find((row) => row.id === id) ?? null,
    listPageIds: async () => pages.map((row) => row.id),
    getPage: async (id: string) => pages.find((row) => row.id === id) ?? null,
    listOpData: async (scopeId: string) => ops[scopeId] ?? [],
  };
}

/** Files by path, each given as its size in bytes. */
function fakeFs(files: Record<string, number>, sized = true): SizedFsDriver {
  const fs: SizedFsDriver = {
    read: async (path) =>
      path in files ? new Uint8Array(files[path]) : null,
    write: async () => {},
    delete: async () => {},
    list: async (dir) =>
      Object.keys(files)
        .filter((path) => path.startsWith(`${dir}/`))
        .map((path) => path.slice(dir.length + 1)),
    exists: async (path) => path in files,
  };
  if (sized) fs.size = async (path) => files[path] ?? null;
  return fs;
}

const TRASHED = "2026-02-01T00:00:00.000Z";

function sample() {
  const store = fakeStore(
    [space("home", { personal: 1 }), space("lab"), space("old", { archived_at: TRASHED })],
    [
      page("thesis", { space_id: "home", color: "amber" }),
      page("log", { space_id: "lab" }),
      page("travel", { space_id: "home", archived_at: TRASHED }),
      page("relic", { space_id: "old" }),
    ],
    {
      "space:home": [op(10)],
      "space:lab": [op(20)],
      "space:old": [op(30)],
      thesis: [op(100, HASH_A), op(150, HASH_A, HASH_B)],
      log: [op(200, HASH_B)],
      travel: [op(300, HASH_B, HASH_C)],
      relic: [op(400)],
    },
  );
  const files = {
    [`tasfer/assets/${HASH_A}.png`]: 1000,
    [`tasfer/assets/${HASH_B}.webp`]: 2000,
    [`tasfer/assets/${HASH_C}.jpg`]: 4000,
    [`tasfer/assets/${HASH_D}.dic`]: 500,
    "tasfer/snapshots/thesis.json": 70,
    "tasfer/snapshots/log.json": 30,
  };
  return { store, files };
}

describe("storage usage", () => {
  it("splits the bytes by kind, and the kinds add up to the total", async () => {
    const { store, files } = sample();
    const usage = await computeStorageUsage({
      store,
      fs: fakeFs(files),
      basePath: "tasfer",
    });

    expect(usage.kinds).toEqual({
      // A and B are used by live pages. C is only on a trashed page.
      images: 3000,
      // thesis 250 + log 200, and the home and lab spaces' own logs.
      pages: 480,
      // travel 300 + relic 400 + the trashed space's log 30 + image C.
      trash: 4730,
      dictionaries: 500,
      cache: 100,
      other: 0,
    });
    expect(usage.total).toBe(8810);
    expect(usage.counts).toEqual({
      images: 2,
      pages: 2,
      trashedPages: 2,
      trashedSpaces: 1,
    });
  });

  it("counts a shared image once, under a live page's space", async () => {
    const { store, files } = sample();
    const usage = await computeStorageUsage({
      store,
      fs: fakeFs(files),
      basePath: "tasfer",
    });

    const bytes = Object.fromEntries(
      usage.spaces.map((row) => [row.id, row.bytes]),
    );
    // home: its log 10, thesis 250, travel 300, images A, B (first live user)
    // and C (only travel uses it).
    expect(bytes).toEqual({ home: 7560, lab: 220, old: 430 });
    // The dictionary and the cache belong to no space.
    expect(usage.unassigned).toBe(600);
    expect(usage.spaces.map((row) => row.id)).toEqual(["home", "old", "lab"]);
    expect(usage.spaces[0]).toMatchObject({ pages: 1, images: 3, personal: true });
    expect(usage.spaces[1]).toMatchObject({ archived: true, pages: 0 });
  });

  it("lists the largest pages and images, largest first", async () => {
    const { store, files } = sample();
    const usage = await computeStorageUsage({
      store,
      fs: fakeFs(files),
      basePath: "tasfer",
      top: 2,
    });

    expect(usage.largestPages).toEqual([
      {
        id: "travel",
        title: "travel",
        color: null,
        spaceId: "home",
        spaceName: "home",
        archived: true,
        images: 2,
        bytes: 6300,
      },
      {
        id: "thesis",
        title: "thesis",
        color: "amber",
        spaceId: "home",
        spaceName: "home",
        archived: false,
        images: 2,
        bytes: 3250,
      },
    ]);
    expect(usage.largestImages).toEqual([
      {
        hash: HASH_C,
        ext: "jpg",
        bytes: 4000,
        place: "page",
        pageId: "travel",
        pageTitle: "travel",
        archived: true,
      },
      {
        hash: HASH_B,
        ext: "webp",
        bytes: 2000,
        place: "page",
        pageId: "thesis",
        pageTitle: "thesis",
        archived: false,
      },
    ]);
  });

  it("tells an image on a page from one only its history has", async () => {
    const usage = await computeStorageUsage({
      store: fakeStore(
        [space("home")],
        [page("a", { space_id: "home" }), page("b", { space_id: "home" })],
        { a: [op(200, HASH_A, HASH_B)], b: [op(100, HASH_B)] },
        { a: [], b: [HASH_B] },
      ),
      fs: fakeFs({
        [`tasfer/assets/${HASH_A}.png`]: 1000,
        [`tasfer/assets/${HASH_B}.png`]: 2000,
      }),
      basePath: "tasfer",
    });

    // A was taken off page a. B was too, but is still on page b.
    expect(usage.largestImages).toMatchObject([
      { hash: HASH_B, place: "page", pageId: "b" },
      { hash: HASH_A, place: "history", pageId: "a" },
    ]);
    expect(usage.largestPages).toMatchObject([
      { id: "b", images: 1, bytes: 2100 },
      { id: "a", images: 0, bytes: 200 },
    ]);
    // The files are still there, so the total has both.
    expect(usage.total).toBe(3300);
  });

  it("knows profile pictures, and does not put them in the trash", async () => {
    const usage = await computeStorageUsage({
      store: fakeStore(
        [space("home")],
        [page("gone", { space_id: "home", archived_at: TRASHED })],
        { gone: [op(100, HASH_B)] },
        { gone: [HASH_B] },
        [HASH_A, HASH_B],
      ),
      fs: fakeFs({
        [`tasfer/assets/${HASH_A}.bin`]: 1000,
        [`tasfer/assets/${HASH_B}.png`]: 2000,
        [`tasfer/assets/${HASH_C}.png`]: 500,
      }),
      basePath: "tasfer",
    });

    expect(usage.largestImages).toMatchObject([
      { hash: HASH_B, place: "profile", pageId: null, archived: false },
      { hash: HASH_A, place: "profile", pageId: null, archived: false },
      { hash: HASH_C, place: "unknown", pageId: null },
    ]);
    expect(usage.kinds).toMatchObject({ images: 3500, trash: 100, other: 0 });
  });

  it("counts images whatever extension they came with", async () => {
    const usage = await computeStorageUsage({
      store: fakeStore(
        [space("home")],
        [page("a", { space_id: "home" })],
        { a: [op(100, HASH_A, HASH_B)] },
        { a: [HASH_A, HASH_B] },
      ),
      fs: fakeFs({
        [`tasfer/assets/${HASH_A}.jfif`]: 1000,
        [`tasfer/assets/${HASH_B}.bin`]: 2000,
        // The same picture, stored under two extensions.
        [`tasfer/assets/${HASH_B}.png`]: 2000,
        [`tasfer/assets/${HASH_C}.bin`]: 7,
      }),
      basePath: "tasfer",
    });

    expect(usage.kinds).toMatchObject({ images: 5000, other: 7 });
    expect(usage.counts.images).toBe(2);
    expect(usage.largestImages[0]).toMatchObject({ ext: "png", bytes: 4000 });
  });

  it("measures by reading when the driver cannot report a size", async () => {
    const { store, files } = sample();
    const usage = await computeStorageUsage({
      store,
      fs: fakeFs(files, false),
      basePath: "tasfer",
    });
    expect(usage.total).toBe(8810);
  });

  it("reports zeros for an empty device", async () => {
    const usage = await computeStorageUsage({
      store: fakeStore([], [], {}),
      fs: fakeFs({}),
      basePath: "tasfer",
    });
    expect(usage.total).toBe(0);
    expect(usage.spaces).toEqual([]);
    expect(usage.largestPages).toEqual([]);
    expect(usage.largestImages).toEqual([]);
  });
});
