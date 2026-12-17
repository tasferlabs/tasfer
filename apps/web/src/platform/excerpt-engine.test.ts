/**
 * The start of a page's text beyond its title, kept beside the title so the
 * calendar can show it, and filled in for pages from before it was kept.
 */


import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { loadPage } from "@tasfer/editor/serlization/loadPage";
import type { DbDriver, DbRow, Driver } from "./driver";
import { WebCryptoDriver } from "./adapters/web-crypto";
import { Engine } from "./engine";
import type { SpaceOperation } from "./types";

function memoryDb(): DbDriver {
  const db = new DatabaseSync(":memory:");
  const bind = (params: unknown[] = []) =>
    params.map((p) => (typeof p === "boolean" ? Number(p) : p)) as never[];
  const driver: DbDriver = {
    query: async <T extends DbRow = DbRow>(sql: string, params?: unknown[]) =>
      db.prepare(sql).all(...bind(params)) as T[],
    mutate: async (sql, params) => {
      const r = db.prepare(sql).run(...bind(params));
      return {
        changes: Number(r.changes),
        lastInsertRowId: Number(r.lastInsertRowid),
      };
    },
    exec: async (sql) => {
      db.exec(sql);
    },
    transaction: async (fn) => {
      db.exec("BEGIN");
      try {
        const out = await fn(driver);
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return driver;
}

async function device(): Promise<{
  engine: Engine;
  publicKey: string;
  driver: Driver;
}> {
  const driver: Driver = {
    db: memoryDb(),
    fs: {
      read: async () => null,
      write: async () => {},
      delete: async () => {},
      list: async () => [],
      exists: async () => false,
    },
    crypto: new WebCryptoDriver(),
    network: {
      setLocalId: () => {},
      registerTopicKey: () => {},
      unregisterTopicKey: () => {},
      join: async () => {
        throw new Error("offline");
      },
      destroy: async () => {},
    },
    basePath: "test",
  };
  const engine = new Engine(driver);
  await engine.init();
  const { publicKey } = await engine.identity.get();
  return { engine, publicKey, driver };
}

const AUTHOR = "author-key";
const SPACE = "sp-excerpt";
let counter = 0;

function op(partial: Record<string, unknown>): SpaceOperation {
  counter++;
  return {
    ...partial,
    id: `${AUTHOR}:${counter}`,
    clock: { counter, peerId: AUTHOR },
    spaceId: SPACE,
    at: 1_000 + counter,
  } as SpaceOperation;
}

async function joinedDevice() {
  const d = await device();
  await d.engine.handleRemoteSpaceOps(SPACE, [
    op({ op: "space_set", field: "name", value: "Cal" }),
    op({ op: "member_add", publicKey: d.publicKey, name: "Me" }),
  ]);
  return d;
}

const DAY = 86_400_000;
const WEEK_START = Date.parse("2026-10-12T00:00:00Z"); // Monday

/** Title refreshes wait out a short debounce after the ops land. */
const settle = () => new Promise((r) => setTimeout(r, 1_300));

async function eventWithText(md: string) {
  const d = await joinedDevice();
  const page = await d.engine.pages.create({
    title: "Meeting notes",
    parentId: null,
    spaceId: SPACE,
    scheduledAt: "2026-10-13T09:00:00.000Z",
    duration: 90,
  });
  await d.engine.ops.writeBlocks(page.id, loadPage(md).blocks);
  await settle();
  const week = () => d.engine.pages.calendar(WEEK_START, WEEK_START + 7 * DAY);
  return { ...d, page, week };
}

describe("page excerpt", () => {
  it("reaches the calendar, without the title", async () => {
    const { week } = await eventWithText(
      "# Meeting notes\n\nAgenda for Monday: the April run at site 4.",
    );
    const [entry] = await week();
    expect(entry.title).toBe("Meeting notes");
    expect(entry.excerpt).toBe("Agenda for Monday: the April run at site 4.");
  });

  it("is filled in for older pages without making them look just edited", async () => {
    const { engine, driver, page, week } = await eventWithText(
      "# Meeting notes\n\nWho writes up the filtering step.",
    );
    // A page from before the column: no excerpt yet.
    await driver.db.mutate("UPDATE pages SET excerpt = NULL WHERE id = ?", [
      page.id,
    ]);
    const before = await driver.db.query<{ updated_at: string }>(
      "SELECT updated_at FROM pages WHERE id = ?",
      [page.id],
    );
    expect((await week())[0].excerpt).toBe("");

    await (
      engine as unknown as { backfillBodyText(): Promise<void> }
    ).backfillBodyText();

    expect((await week())[0].excerpt).toBe("Who writes up the filtering step.");
    const after = await driver.db.query<{ updated_at: string }>(
      "SELECT updated_at FROM pages WHERE id = ?",
      [page.id],
    );
    expect(after[0].updated_at).toBe(before[0].updated_at);
  });
});
