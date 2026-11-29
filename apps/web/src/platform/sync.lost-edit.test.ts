/**
 * A live edit is sent once. If it is lost while later edits from the same
 * author still arrive, the receiver's version vector moves past the hole, and
 * catch-up, which only compared version vectors, never asked for the lost edit
 * again: the two devices disagreed for good.
 *
 * A pull now also carries how many edits it holds per author (see ./op-tally),
 * so the next catch-up notices the hole and fills it.
 */

import { describe, expect, it, vi } from "vitest";
import type { Operation } from "@tasfer/editor";
import { memoryEngine } from "./memoryEngine.testing";
import { gapAuthors, readPullTallies, tallyOf } from "./op-tally";
import type { SpaceOperation } from "./types";

const SPACE = "sp-sync";
const AUTHOR = "author-key";
const WRITER = "writer-peer";

type Device = Awaited<ReturnType<typeof device>>;

async function device() {
  const d = await memoryEngine();
  const sent: SpaceOperation[] = [];
  d.engine.setReplicator({
    pushSpaceOps: (_spaceId: string, ops: SpaceOperation[]) => {
      sent.push(...ops);
    },
    pushPageOps: () => {},
    onPeerReady: () => () => {},
    addPeer: async () => {},
  } as never);
  return { ...d, sent };
}

/** Two devices in one space, both holding a page the first one made. */
async function pair() {
  const a = await device();
  const b = await device();
  const start = [
    { op: "space_set", field: "name", value: "Shared" },
    { op: "member_add", publicKey: a.publicKey, name: "A" },
    { op: "member_add", publicKey: b.publicKey, name: "B" },
  ].map((p, i) => ({
    ...p,
    id: `${AUTHOR}:${i + 1}`,
    clock: { counter: i + 1, peerId: AUTHOR },
    spaceId: SPACE,
    at: 1_000 + i,
  })) as SpaceOperation[];
  await a.engine.handleRemoteSpaceOps(SPACE, start);
  await b.engine.handleRemoteSpaceOps(SPACE, start);
  const page = await a.engine.pages.create({
    title: "Plan",
    parentId: null,
    spaceId: SPACE,
  });
  await b.engine.handleRemoteSpaceOps(SPACE, a.sent.splice(0));
  // Level the two before each scenario: B takes the page's first heading edit.
  await catchUp(a, b);
  return { a, b, pageId: page.id };
}

/** Four edits by one author: a paragraph each. */
function edits(pageId: string): Operation[] {
  return [1, 2, 3, 4].map(
    (n) =>
      ({
        op: "block_insert",
        id: `${WRITER}:${n}`,
        clock: { counter: n, peerId: WRITER },
        pageId,
        orderKey: `a${n}`,
        blockId: `${WRITER}-block-${n}`,
        blockType: "paragraph",
      }) as unknown as Operation,
  );
}

/** `to` pulls from `from`, the way a reconnect does. Returns what was sent. */
async function catchUp(from: Device, to: Device, withTallies = true) {
  const response = await from.engine.buildSpaceSyncResponse(
    SPACE,
    await to.engine.getSpaceVV(SPACE),
    await to.engine.getPageVVs(SPACE),
    withTallies ? await to.engine.getOpTallies(SPACE) : undefined,
  );
  if (response.spaceOps.length > 0) {
    await to.engine.handleRemoteSpaceOps(SPACE, response.spaceOps);
  }
  for (const [pageId, ops] of Object.entries(response.pageOps)) {
    await to.engine.handleRemotePageOps(pageId, ops);
  }
  return response;
}

async function clocksHeld(d: Device, scopeId: string, author: string) {
  const rows = await d.driver.db.query<{ clock: number }>(
    "SELECT clock FROM ops WHERE scope_id = ? AND peer_id = ? ORDER BY clock",
    [scopeId, author],
  );
  return rows.map((r) => r.clock);
}

describe("a page edit lost in the middle", () => {
  it("is fetched again on the next catch-up", async () => {
    const { a, b, pageId } = await pair();
    const [e1, e2, e3, e4] = edits(pageId);
    await a.engine.ops.persist(pageId, [e1, e2, e3, e4]);
    // e2 never arrives; the later ones do.
    await b.engine.handleRemotePageOps(pageId, [e1]);
    await b.engine.handleRemotePageOps(pageId, [e3, e4]);
    expect(await clocksHeld(b, pageId, WRITER)).toEqual([1, 3, 4]);

    await catchUp(a, b);

    expect(await clocksHeld(b, pageId, WRITER)).toEqual([1, 2, 3, 4]);
  });

  it("stays lost for a peer that sends no tallies (the old behaviour)", async () => {
    const { a, b, pageId } = await pair();
    const [e1, e2, e3, e4] = edits(pageId);
    await a.engine.ops.persist(pageId, [e1, e2, e3, e4]);
    await b.engine.handleRemotePageOps(pageId, [e1, e3, e4]);

    const response = await catchUp(a, b, false);

    expect(response.pageOps).toEqual({});
    expect(await clocksHeld(b, pageId, WRITER)).toEqual([1, 3, 4]);
  });

  it("is fetched even when the device missing it also holds newer edits", async () => {
    const { a, b, pageId } = await pair();
    const [e1, e2, e3, e4] = edits(pageId);
    // Both got their edits from a third device. A missed e2; B missed e4.
    await a.engine.handleRemotePageOps(pageId, [e1, e3, e4]);
    await b.engine.handleRemotePageOps(pageId, [e1, e2, e3]);

    await catchUp(a, b);
    await catchUp(b, a);

    expect(await clocksHeld(a, pageId, WRITER)).toEqual([1, 2, 3, 4]);
    expect(await clocksHeld(b, pageId, WRITER)).toEqual([1, 2, 3, 4]);
  });

  it("drops the page snapshot, which would otherwise hide the edit", async () => {
    const { a, b, pageId } = await pair();
    const [e1, e2, e3, e4] = edits(pageId);
    await a.engine.ops.persist(pageId, [e1, e2, e3, e4]);
    await b.engine.handleRemotePageOps(pageId, [e1, e3, e4]);
    const deleted = vi.spyOn(b.driver.fs, "delete");

    // Edits arriving in order, or ones already held, leave the snapshot alone.
    await b.engine.handleRemotePageOps(pageId, [e3, e4]);
    expect(deleted).not.toHaveBeenCalled();

    await catchUp(a, b);

    expect(deleted).toHaveBeenCalledTimes(1);
    expect(String(deleted.mock.calls[0][0])).toContain(pageId);
  });
});

describe("catch-up between devices with nothing lost", () => {
  it("sends nothing when both hold the same edits", async () => {
    const { a, b, pageId } = await pair();
    const all = edits(pageId);
    await a.engine.ops.persist(pageId, all);
    await b.engine.handleRemotePageOps(pageId, all);

    const response = await catchUp(a, b);

    expect(response.spaceOps).toEqual([]);
    expect(response.pageOps).toEqual({});
  });

  it("sends only the newer edits to a device that is behind", async () => {
    const { a, b, pageId } = await pair();
    const [e1, e2, e3, e4] = edits(pageId);
    await a.engine.ops.persist(pageId, [e1, e2, e3, e4]);
    await b.engine.handleRemotePageOps(pageId, [e1, e2]);

    const response = await catchUp(a, b);

    expect(response.pageOps[pageId].map((op) => op.id)).toEqual([e3.id, e4.id]);
  });

  it("sends nothing back from the device that is behind", async () => {
    const { a, b, pageId } = await pair();
    const [e1, e2, e3, e4] = edits(pageId);
    await a.engine.ops.persist(pageId, [e1, e2, e3, e4]);
    await b.engine.handleRemotePageOps(pageId, [e1, e2]);

    const response = await catchUp(b, a);

    expect(response.pageOps).toEqual({});
  });
});

describe("a space change lost in the middle", () => {
  it("is fetched again on the next catch-up", async () => {
    const { a, b } = await pair();
    await a.engine.spaces.rename(SPACE, "One");
    await a.engine.spaces.rename(SPACE, "Two");
    await a.engine.spaces.rename(SPACE, "Three");
    const renames = a.sent.splice(0);
    expect(renames.length).toBeGreaterThanOrEqual(3);
    // Everything but the second change reaches B.
    const lost = renames[1];
    await b.engine.handleRemoteSpaceOps(
      SPACE,
      renames.filter((op) => op !== lost),
    );
    const scope = `space:${SPACE}`;
    expect(await clocksHeld(b, scope, lost.clock.peerId)).not.toContain(
      lost.clock.counter,
    );

    await catchUp(a, b);

    expect(await clocksHeld(b, scope, lost.clock.peerId)).toEqual(
      await clocksHeld(a, scope, lost.clock.peerId),
    );
  });
});

describe("gapAuthors", () => {
  const held = (clocks: number[]) => clocks.map((clock) => ({ peer: "p", clock }));

  it("flags an author the remote holds fewer edits from", () => {
    const remote = { p: tallyOf([1, 3, 4]) };
    expect([...gapAuthors(held([1, 2, 3, 4]), { p: 4 }, remote)]).toEqual(["p"]);
  });

  it("flags an author when the counts match but the edits differ", () => {
    const remote = { p: tallyOf([1, 2, 4]) };
    expect([...gapAuthors(held([1, 3, 4]), { p: 4 }, remote)]).toEqual(["p"]);
  });

  it("ignores edits newer than the remote's newest when comparing", () => {
    const remote = { p: tallyOf([1, 2]) };
    expect(gapAuthors(held([1, 2, 3, 4]), { p: 2 }, remote).size).toBe(0);
  });

  it("does not flag an author we are simply behind on", () => {
    const remote = { p: tallyOf([1, 2, 3, 4]) };
    expect(gapAuthors(held([1, 2]), { p: 4 }, remote).size).toBe(0);
  });

  it("flags nothing for a peer that sent no tallies", () => {
    expect(gapAuthors(held([1, 2, 3]), { p: 3 }, undefined).size).toBe(0);
  });
});

describe("readPullTallies", () => {
  it("reads nothing from a pull without tallies", () => {
    expect(readPullTallies(undefined)).toBeUndefined();
  });

  it("keeps well-formed tallies and skips malformed ones", () => {
    expect(
      readPullTallies({
        space: { p: [2, 3], q: "nope" },
        pages: { page: { p: [1, 1], q: [1] } },
      }),
    ).toEqual({ space: { p: [2, 3] }, pages: { page: { p: [1, 1] } } });
  });
});
