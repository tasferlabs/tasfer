/**
 * Inviting or linking someone again lifts the sync pause set on them before.
 * The pause used to stay, so pairing reported success and nothing synced.
 */

import { describe, expect, it, vi } from "vitest";
import { memoryEngine } from "./memoryEngine.testing";
import type { PairCallbacks } from "./types";

const PEER = "b".repeat(64);
const ROOT = "d".repeat(64);
const SECRET = "c".repeat(64);

async function setup() {
  const device = await memoryEngine();
  let session: PairCallbacks | undefined;
  const refreshSpaces = vi.fn(async () => {});
  device.engine.setReplicator({
    startPairing: async (opts: { callbacks: PairCallbacks }) => {
      session = opts.callbacks;
    },
    cancelPairing: async () => {},
    isPairingActive: () => false,
    pushSpaceOps: () => {},
    pushOwnState: async () => {},
    refreshSpaces,
    addPeer: async () => {},
    onPeerReady: () => () => {},
  } as never);

  /** The other side proved it holds the code. */
  const completePairing = async () => {
    await session?.onComplete?.(
      { publicKey: PEER, name: "Bea", trusted: true, lastSeen: null },
      "Shared",
    );
  };
  const pauses = async () => {
    const prefs = await device.engine.prefs.getAll();
    return Object.entries(prefs)
      .filter(([key, value]) => key.startsWith("sync.paused.") && value)
      .map(([key]) => key);
  };
  return { ...device, refreshSpaces, completePairing, pauses };
}

describe("pairing with someone whose sync is paused", () => {
  it("resumes a co-member who accepts a new invite", async () => {
    const { engine, completePairing, pauses, refreshSpaces } = await setup();
    const space = await engine.spaces.create("Shared");
    await engine.peers.setSyncPaused({ publicKey: PEER }, true);
    expect(await pauses()).toHaveLength(1);
    refreshSpaces.mockClear();

    await engine.pairing.createInvite(space.id, 60_000);
    await completePairing();

    expect(await pauses()).toEqual([]);
    expect(refreshSpaces).toHaveBeenCalled();
  });

  it("resumes a person paused as a whole, not only the device that paired", async () => {
    const { engine, driver, completePairing, pauses } = await setup();
    await driver.db.mutate(
      "INSERT INTO devices (public_key, root_key, cert, issued_at) VALUES (?, ?, ?, ?)",
      [PEER, ROOT, "cert", 1],
    );
    await engine.peers.setSyncPaused({ rootKey: ROOT }, true);

    await engine.pairing.acceptInvite({
      secret: SECRET,
      spaceId: "sp-shared",
      expiresAt: Date.now() + 60_000,
    });
    await completePairing();

    expect(await pauses()).toEqual([]);
  });

  it("resumes a device that is linked again", async () => {
    const { engine, completePairing, pauses } = await setup();
    await engine.peers.setSyncPaused({ publicKey: PEER }, true);

    await engine.pairing.createDeviceLink(60_000);
    await completePairing();

    expect(await pauses()).toEqual([]);
  });

  it("leaves a pause on somebody else alone", async () => {
    const { engine, completePairing, pauses } = await setup();
    const other = "e".repeat(64);
    await engine.peers.setSyncPaused({ publicKey: other }, true);

    await engine.pairing.createDeviceLink(60_000);
    await completePairing();

    expect(await pauses()).toEqual([`sync.paused.device.${other}`]);
  });
});
