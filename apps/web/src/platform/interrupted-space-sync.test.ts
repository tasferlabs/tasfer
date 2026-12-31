/**
 * A reload in the middle of a first sync must not lose a member. An op that is
 * saved counts as received, so no peer sends it again: if the app closed after
 * saving it and before applying it, the member stayed unknown for good.
 */

import { describe, expect, it } from "vitest";
import { Engine } from "./engine";
import { memoryEngine } from "./memoryEngine.testing";
import type { SpaceOperation } from "./types";

const SPACE = "sp-first-sync";
const AUTHOR = "author-key";
const CAROL = "c".repeat(64);

function spaceOps(...parts: Record<string, unknown>[]): SpaceOperation[] {
  return parts.map((part, i) => ({
    ...part,
    id: `${AUTHOR}:${i + 1}`,
    clock: { counter: i + 1, peerId: AUTHOR },
    spaceId: SPACE,
    at: 1_000 + i,
  })) as SpaceOperation[];
}

async function setup() {
  const device = await memoryEngine();
  const ops = spaceOps(
    { op: "space_set", field: "name", value: "Shared" },
    { op: "member_add", publicKey: device.publicKey, name: "Me" },
    { op: "member_add", publicKey: CAROL, name: "Carol" },
  );
  const { db } = device.driver;
  const members = async () =>
    (
      await db.query<{ public_key: string }>(
        "SELECT public_key FROM space_members WHERE space_id = ?",
        [SPACE],
      )
    ).map((row) => row.public_key);
  const savedClock = async () =>
    (
      await db.query<{ clock: number | null }>(
        "SELECT MAX(clock) AS clock FROM ops WHERE scope_id = ? AND peer_id = ?",
        [`space:${SPACE}`, AUTHOR],
      )
    )[0].clock;
  return { ...device, db, ops, members, savedClock };
}

describe("a first sync cut off by a reload", () => {
  it("leaves the op it was on unsaved, so the next sync brings it back", async () => {
    const { engine, driver, db, ops, members, savedClock } = await setup();

    // The app closes the moment Carol would be written: nothing after that
    // reaches the database.
    const mutate = db.mutate;
    let closed = false;
    db.mutate = async (sql, params) => {
      if (sql.includes("INTO space_members") && params?.includes(CAROL)) {
        closed = true;
      }
      if (closed) throw new Error("closed");
      return mutate(sql, params);
    };
    await expect(engine.handleRemoteSpaceOps(SPACE, ops)).rejects.toThrow();
    db.mutate = mutate;

    expect(await members()).not.toContain(CAROL);
    // What the device tells its peers it has: everything before Carol.
    expect(await savedClock()).toBe(2);

    const reloaded = new Engine(driver);
    await reloaded.init();
    await reloaded.handleRemoteSpaceOps(SPACE, ops.slice(2));
    expect(await members()).toContain(CAROL);
  });

  it("restores a member an older build saved without applying", async () => {
    const { engine, driver, db, publicKey, members } = await setup();
    const ops = spaceOps(
      { op: "space_set", field: "name", value: "Shared" },
      { op: "member_add", publicKey, name: "Me" },
      { op: "member_add", publicKey: CAROL, name: "Carol" },
      { op: "member_set", publicKey: CAROL, field: "name", value: "Caroline" },
    );
    await engine.handleRemoteSpaceOps(SPACE, ops);
    await db.mutate("DELETE FROM space_members WHERE public_key = ?", [CAROL]);
    await db.exec("PRAGMA user_version = 3");

    await new Engine(driver).init();

    expect(await members()).toContain(CAROL);
    const [row] = await db.query<{ name: string }>(
      "SELECT name FROM space_members WHERE public_key = ?",
      [CAROL],
    );
    expect(row.name).toBe("Caroline");
  });

  it("does not bring back trust the person took away", async () => {
    const { engine, driver, db, ops, members } = await setup();
    await engine.handleRemoteSpaceOps(SPACE, ops);
    await engine.peers.untrust(CAROL);
    await db.mutate("DELETE FROM space_members WHERE public_key = ?", [CAROL]);
    await db.exec("PRAGMA user_version = 3");

    const upgraded = new Engine(driver);
    await upgraded.init();

    expect(await members()).toContain(CAROL);
    const carol = (await upgraded.peers.list()).find(
      (peer) => peer.publicKey === CAROL,
    );
    expect(carol?.trusted).toBe(false);
  });
});
