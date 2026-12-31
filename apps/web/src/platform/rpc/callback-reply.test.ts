/**
 * Most callbacks only report, so nothing comes back from the tab. The name
 * question of a device link does: linking before it is answered would merge two
 * devices the person has not agreed to merge yet.
 */

import { describe, expect, it } from "vitest";
import type { LinkNameChoice, PairCallbacks, Platform } from "../types";
import { createPlatformClient } from "./client";
import { servePlatform } from "./server";

const invite = { secret: "s", spaceId: "__device__", expiresAt: 1 };
const choice: LinkNameChoice = {
  theirs: { name: "Hamza", avatar: null },
  mine: { name: "Hamza K", avatar: null },
};

function connect(onAsk: (asked: Promise<unknown>) => void) {
  const { port1, port2 } = new MessageChannel();
  const engine = {
    sync: {
      getConnectionState: () => "disconnected",
      getConnectedPeers: () => [],
      onConnectionChange: () => () => {},
      onConnectedPeersChange: () => () => {},
    },
    pairing: {
      acceptDeviceLink: async (_: unknown, callbacks: PairCallbacks) => {
        onAsk(callbacks.onChooseName!(choice));
      },
    },
  } as unknown as Platform;
  const teardown = servePlatform(engine, port1);
  const { platform } = createPlatformClient(port2);
  const close = () => {
    port1.close();
    port2.close();
  };
  return { platform, teardown, close };
}

describe("a callback the engine waits on", () => {
  it("resolves with what the tab answered, and not before", async () => {
    let asked!: Promise<unknown>;
    const { platform, close } = connect((p) => {
      asked = p;
    });
    let answer!: (side: "mine") => void;
    await platform.pairing.acceptDeviceLink(invite, {
      onChooseName: () => new Promise((resolve) => (answer = resolve)),
    });
    let done = false;
    void asked.then(() => (done = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(done).toBe(false);

    answer("mine");
    expect(await asked).toBe("mine");
    close();
  });

  it("fails rather than choosing when the tab goes away", async () => {
    let asked!: Promise<unknown>;
    const { platform, teardown, close } = connect((p) => {
      asked = p;
    });
    await platform.pairing.acceptDeviceLink(invite, {
      onChooseName: () => new Promise(() => {}),
    });
    teardown();
    await expect(asked).rejects.toThrow("gone");
    close();
  });
});
