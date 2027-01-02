/**
 * Closing the link screen cancels pairing, except once the code was accepted:
 * both devices trust each other by then, and stopping would leave this one
 * linked with nothing on it.
 */

import { describe, expect, it, vi } from "vitest";
import { memoryEngine } from "./memoryEngine.testing";

const invite = {
  secret: "c".repeat(64),
  spaceId: "__device__",
  expiresAt: Date.now() + 60_000,
};

async function cancelWhile(awaitingEnrolment: boolean, codeUsed = false) {
  const { engine } = await memoryEngine();
  const cancelPairing = vi.fn(async () => {});
  engine.setReplicator({
    cancelPairing,
    isAwaitingEnrolment: () => awaitingEnrolment,
    closeToNewDevices: () => codeUsed,
    onPeerReady: () => () => {},
  } as never);
  await engine.pairing.cancel(invite);
  return cancelPairing;
}

describe("closing the link screen", () => {
  it("cancels while the devices are still connecting", async () => {
    expect(await cancelWhile(false)).toHaveBeenCalledWith(invite.secret);
  });

  it("lets linking finish once the code was accepted", async () => {
    expect(await cancelWhile(true)).not.toHaveBeenCalled();
  });

  it("keeps a used code open for the device that used it", async () => {
    expect(await cancelWhile(false, true)).not.toHaveBeenCalled();
  });
});
