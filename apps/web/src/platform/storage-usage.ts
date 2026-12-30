/**
 * Storage usage: how much room this device's data takes, and what takes it.
 *
 * Read-only. It lists files and reads rows, adds up bytes, and never writes,
 * so it is safe to run while the app is in use. The numbers are estimates:
 * they count the edit log and the files the app keeps, not the database's own
 * bookkeeping.
 *
 * A page's size is its edit log (which is also its history) plus the images on
 * it now. An image on several pages counts in each page's size, but only once
 * in every total. One that was taken off a page still counts in the totals:
 * the page's history can bring it back, so the file is kept.
 */

import type { FsDriver } from "./driver";

/** The space columns the measurement reads. */
export interface StorageUsageSpaceRow {
  name: string;
  /** 0 or 1. */
  personal: number;
  /** ISO string once the space is archived, else null. */
  archived_at: string | null;
}

/** The page columns the measurement reads. */
export interface StorageUsagePageRow {
  title: string;
  color: string | null;
  space_id: string | null;
  /** ISO string once the page is archived, else null. */
  archived_at: string | null;
}

/** The database reads the measurement needs. The engine provides them. */
export interface StorageUsageStore {
  /** The id of every space, archived or not. */
  listSpaceIds(): Promise<string[]>;
  getSpace(id: string): Promise<StorageUsageSpaceRow | null>;
  /** The id of every page, archived or not. */
  listPageIds(): Promise<string[]>;
  getPage(id: string): Promise<StorageUsagePageRow | null>;
  /**
   * The stored bytes of every edit in one edit log: a page id for a page's
   * log, `"space:" + spaceId` for a space's own.
   */
  listOpData(scopeId: string): Promise<Uint8Array[]>;
  /**
   * The content hashes of the images on a page as it is now, or null when the
   * page cannot be read.
   */
  listImagesOnPage(pageId: string): Promise<string[] | null>;
  /** The content hashes of everyone's profile pictures, the person's own too. */
  listProfilePictures(): Promise<string[]>;
}

/**
 * A file driver that can tell a file's size without reading it. Drivers that
 * cannot are still measured, by reading the file.
 */
export interface SizedFsDriver extends FsDriver {
  /** Size of a file in bytes, or null when it does not exist. */
  size?(path: string): Promise<number | null>;
}

/** Bytes by what they are. They add up to {@link StorageUsage.total}. */
export interface StorageUsageKinds {
  /** Images used by pages that are not in the trash, and unused ones. */
  images: number;
  /** The edit log of pages and spaces that are not in the trash. */
  pages: number;
  /** Trashed pages and spaces, with the images only they use. */
  trash: number;
  /** Spelling dictionaries the person added. */
  dictionaries: number;
  /** Saved page snapshots. Rebuilt from the edit log when missing. */
  cache: number;
  /** Stored files that are neither an image nor a dictionary. */
  other: number;
}

export interface StorageUsageSpace {
  id: string;
  name: string;
  personal: boolean;
  /** The whole space is in the trash. */
  archived: boolean;
  bytes: number;
  /** Pages not in the trash. */
  pages: number;
  images: number;
}

export interface StorageUsagePage {
  id: string;
  title: string;
  color: string | null;
  spaceId: string | null;
  spaceName: string | null;
  /** The page, or its whole space, is in the trash. */
  archived: boolean;
  images: number;
  bytes: number;
}

/**
 * Where an image belongs: on a page now, only in a page's history, a profile
 * picture, or nowhere the measurement looks. The last one is not a promise
 * that nothing needs the file.
 */
export type StorageUsageImagePlace = "page" | "history" | "profile" | "unknown";

export interface StorageUsageImage {
  hash: string;
  /** Lower-case file extension, without the dot. */
  ext: string;
  bytes: number;
  place: StorageUsageImagePlace;
  /** The page it is on, or whose history has it. Null for the other places. */
  pageId: string | null;
  pageTitle: string | null;
  /** Only trashed pages use it. */
  archived: boolean;
}

export interface StorageUsage {
  /** Everything measured, in bytes. */
  total: number;
  kinds: StorageUsageKinds;
  counts: {
    /** Stored images that are not only in the trash. */
    images: number;
    /** Pages not in the trash. */
    pages: number;
    trashedPages: number;
    trashedSpaces: number;
  };
  /** Largest first. Their bytes plus {@link unassigned} equal the total. */
  spaces: StorageUsageSpace[];
  /** Bytes that belong to no space: dictionaries, the cache, unused files. */
  unassigned: number;
  /** Largest first, at most `top` of them. */
  largestPages: StorageUsagePage[];
  /** Largest first, at most `top` of them. */
  largestImages: StorageUsageImage[];
}

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "jfif",
  "pjpeg",
  "pjp",
  "apng",
  "jxl",
  "webp",
  "gif",
  "svg",
  "avif",
  "bmp",
  "ico",
  "heic",
  "heif",
  "tif",
  "tiff",
]);
const DICTIONARY_EXTENSIONS = new Set(["aff", "dic", "txt"]);

/** A content hash as it appears inside an op's JSON. */
const HASH_PATTERN = /[0-9a-f]{64}/g;

type FileKind = "image" | "dictionary" | "other";

interface StoredFile {
  hash: string;
  ext: string;
  bytes: number;
  kind: FileKind;
  /** The page whose space this file is counted under. */
  owner: PageEntry | null;
  /** The owner has it on the page now, and not only in its history. */
  onOwner: boolean;
  profile: boolean;
}

interface PageEntry {
  id: string;
  title: string;
  color: string | null;
  spaceId: string | null;
  archived: boolean;
  opBytes: number;
  /** The stored files on the page now. */
  files: StoredFile[];
  /** The stored files only its history names. */
  pastFiles: StoredFile[];
}

function kindOf(ext: string): FileKind {
  if (IMAGE_EXTENSIONS.has(ext)) return "image";
  if (DICTIONARY_EXTENSIONS.has(ext)) return "dictionary";
  return "other";
}

async function sizeOf(fs: SizedFsDriver, path: string): Promise<number> {
  if (fs.size) return (await fs.size(path)) ?? 0;
  return (await fs.read(path))?.byteLength ?? 0;
}

/** Sizes of every file in a directory, a few at a time. */
async function listSizes(
  fs: SizedFsDriver,
  dir: string,
): Promise<{ name: string; bytes: number }[]> {
  const names = await fs.list(dir);
  const sizes = new Array<{ name: string; bytes: number }>(names.length);
  let next = 0;
  const worker = async () => {
    while (next < names.length) {
      const index = next++;
      const name = names[index];
      sizes[index] = { name, bytes: await sizeOf(fs, `${dir}/${name}`) };
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, names.length) }, worker));
  return sizes;
}

function sum(values: Iterable<number>): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

/**
 * Measure what this device stores. `basePath` is the driver's data folder,
 * the one that holds `assets/` and `snapshots/`. `top` is how many of the
 * largest pages and images to return.
 */
export async function computeStorageUsage({
  store,
  fs,
  basePath,
  top = 5,
}: {
  store: StorageUsageStore;
  fs: SizedFsDriver;
  basePath: string;
  top?: number;
}): Promise<StorageUsage> {
  // Files: the content-addressed store, and the snapshot cache.
  const files = new Map<string, StoredFile>();
  for (const { name, bytes } of await listSizes(fs, `${basePath}/assets`)) {
    const dot = name.lastIndexOf(".");
    const hash = dot === -1 ? name : name.slice(0, dot);
    const ext = dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
    const kind = kindOf(ext);
    const twin = files.get(hash);
    if (twin) {
      // The same content, stored a second time under another extension.
      twin.bytes += bytes;
      if (twin.kind === "other") Object.assign(twin, { ext, kind });
      continue;
    }
    files.set(hash, {
      hash,
      ext,
      bytes,
      kind,
      owner: null,
      onOwner: false,
      profile: false,
    });
  }
  for (const hash of await store.listProfilePictures()) {
    const file = files.get(hash);
    if (file) Object.assign(file, { profile: true, kind: "image" });
  }
  const cache = sum(
    (await listSizes(fs, `${basePath}/snapshots`)).map((file) => file.bytes),
  );

  // Spaces, with the size of each one's own edit log.
  const spaces = new Map<
    string,
    { name: string; personal: boolean; archived: boolean; opBytes: number }
  >();
  for (const id of await store.listSpaceIds()) {
    const row = await store.getSpace(id);
    if (!row) continue;
    spaces.set(id, {
      name: row.name,
      personal: row.personal === 1,
      archived: row.archived_at !== null,
      // A space's own edits are kept under "space:" + its id; a bare id is a
      // page's log.
      opBytes: sum(
        (await store.listOpData(`space:${id}`)).map((op) => op.byteLength),
      ),
    });
  }

  // Pages: the size of each edit log, and the stored files it names.
  const decoder = new TextDecoder();
  const pages: PageEntry[] = [];
  for (const id of await store.listPageIds()) {
    const row = await store.getPage(id);
    if (!row) continue;
    const space = row.space_id ? spaces.get(row.space_id) : undefined;
    const page: PageEntry = {
      id,
      title: row.title,
      color: row.color,
      spaceId: row.space_id,
      archived: row.archived_at !== null || space?.archived === true,
      opBytes: 0,
      files: [],
      pastFiles: [],
    };
    const named = new Set<StoredFile>();
    for (const op of await store.listOpData(id)) {
      page.opBytes += op.byteLength;
      if (files.size === 0) continue;
      for (const hash of decoder.decode(op).match(HASH_PATTERN) ?? []) {
        const file = files.get(hash);
        if (file) named.add(file);
      }
    }
    if (named.size > 0) {
      const now = await store.listImagesOnPage(id);
      for (const file of named) {
        // Pages only store images, whatever extension the file came with.
        if (file.kind === "other") file.kind = "image";
        // A page that cannot be read keeps all of them.
        if (!now || now.includes(file.hash)) page.files.push(file);
        else page.pastFiles.push(file);
      }
    }
    pages.push(page);
  }

  // Each file is counted under one page: a live one when there is one, and
  // among those, one that has it on the page rather than in its history.
  const claims = pages.flatMap((page) => [
    ...page.files.map((file) => ({ page, file, onPage: true })),
    ...page.pastFiles.map((file) => ({ page, file, onPage: false })),
  ]);
  const rank = (page: PageEntry | null, onPage: boolean) =>
    page ? (page.archived ? 0 : 2) + (onPage ? 1 : 0) : -1;
  for (const { page, file, onPage } of claims) {
    if (rank(page, onPage) > rank(file.owner, file.onOwner)) {
      file.owner = page;
      file.onOwner = onPage;
    }
  }
  const inTrash = (file: StoredFile) =>
    file.owner?.archived === true && !file.profile;
  // A profile picture is shown as one unless it is on a live page as well.
  const placeOf = (file: StoredFile): StorageUsageImagePlace => {
    if (file.owner && file.onOwner && !file.owner.archived) return "page";
    if (file.profile) return "profile";
    if (!file.owner) return "unknown";
    return file.onOwner ? "page" : "history";
  };

  const kinds: StorageUsageKinds = {
    images: 0,
    pages: 0,
    trash: 0,
    dictionaries: 0,
    cache,
    other: 0,
  };
  let imageCount = 0;
  for (const file of files.values()) {
    if (inTrash(file)) kinds.trash += file.bytes;
    else if (file.kind === "image") {
      kinds.images += file.bytes;
      imageCount++;
    } else if (file.kind === "dictionary") kinds.dictionaries += file.bytes;
    else kinds.other += file.bytes;
  }
  for (const page of pages) {
    if (page.archived) kinds.trash += page.opBytes;
    else kinds.pages += page.opBytes;
  }
  for (const space of spaces.values()) {
    if (space.archived) kinds.trash += space.opBytes;
    else kinds.pages += space.opBytes;
  }
  const total = sum(Object.values(kinds));

  const bySpace = new Map<string, StorageUsageSpace>();
  for (const [id, space] of spaces) {
    bySpace.set(id, {
      id,
      name: space.name,
      personal: space.personal,
      archived: space.archived,
      bytes: space.opBytes,
      pages: 0,
      images: 0,
    });
  }
  for (const page of pages) {
    const space = page.spaceId ? bySpace.get(page.spaceId) : undefined;
    if (!space) continue;
    space.bytes += page.opBytes;
    if (!page.archived) space.pages++;
  }
  for (const file of files.values()) {
    const spaceId = file.owner?.spaceId;
    const space = spaceId ? bySpace.get(spaceId) : undefined;
    if (!space) continue;
    space.bytes += file.bytes;
    if (file.kind === "image") space.images++;
  }
  const spaceList = [...bySpace.values()].sort((a, b) => b.bytes - a.bytes);

  const largestPages = pages
    .map((page): StorageUsagePage => {
      const images = page.files.filter((file) => file.kind === "image");
      return {
        id: page.id,
        title: page.title,
        color: page.color,
        spaceId: page.spaceId,
        spaceName: (page.spaceId && spaces.get(page.spaceId)?.name) || null,
        archived: page.archived,
        images: images.length,
        bytes: page.opBytes + sum(page.files.map((file) => file.bytes)),
      };
    })
    .filter((page) => page.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, top);

  const largestImages = [...files.values()]
    .filter((file) => file.kind === "image" && file.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, top)
    .map((file): StorageUsageImage => {
      const place = placeOf(file);
      const page = place === "profile" ? null : file.owner;
      return {
        hash: file.hash,
        ext: file.ext,
        bytes: file.bytes,
        place,
        pageId: page?.id ?? null,
        pageTitle: page?.title ?? null,
        archived: inTrash(file),
      };
    });

  return {
    total,
    kinds,
    counts: {
      images: imageCount,
      pages: pages.filter((page) => !page.archived).length,
      trashedPages: pages.filter((page) => page.archived).length,
      trashedSpaces: [...spaces.values()].filter((space) => space.archived)
        .length,
    },
    spaces: spaceList,
    unassigned: total - sum(spaceList.map((space) => space.bytes)),
    largestPages,
    largestImages,
  };
}
