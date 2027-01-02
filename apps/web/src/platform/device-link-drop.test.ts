/**
 * Linking a device while the connection drops, at each point it can. The new
 * device learns the person's other devices in the handover, so from there on it
 * can carry on with any of them, not only the one that showed the code.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryNetwork, networkedDevice } from "./memoryNetwork.testing";

type Device = Awaited<ReturnType<typeof networkedDevice>>;

const open: Device[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((d) => d.close()));
});

async function device(net: MemoryNetwork, name: string) {
  const d = await networkedDevice(net, name);
  open.push(d);
  return d;
}

const settle = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const until = (check: () => unknown) => vi.waitFor(check, { timeout: 4000 });
const spaceNames = async (d: Device) =>
  (await d.engine.spaces.list()).map((s) => s.name).sort();
const pageIds = async (d: Device) => {
  const spaces = await d.engine.spaces.list();
  const pages = await Promise.all(spaces.map((s) => d.engine.pages.list(s.id)));
  return pages.flat().map((p) => p.id);
};

/** A laptop and a phone already linked, and a tablet about to be. */
async function setup() {
  const net = new MemoryNetwork();
  const laptop = await device(net, "Owner");
  const phone = await device(net, "Owner");
  const tablet = await device(net, "Owner");
  const space = await laptop.engine.spaces.create("Notes");
  const page = await laptop.engine.pages.create({
    spaceId: space.id,
    parentId: null,
    title: "Groceries",
  });

  const code = await laptop.engine.pairing.createDeviceLink(60_000);
  await phone.engine.pairing.acceptDeviceLink(code);
  await until(async () => expect(await pageIds(phone)).toEqual([page.id]));
  await laptop.engine.pairing.revokeDeviceLink();
  return { net, laptop, phone, tablet, page: page.id };
}

describe("linking a device while the connection drops", () => {
  it("links with no drop", async () => {
    const { laptop, phone, tablet, page } = await setup();
    const code = await laptop.engine.pairing.createDeviceLink(60_000);
    await tablet.engine.pairing.acceptDeviceLink(code);
    await until(async () => {
      expect(await pageIds(tablet)).toEqual([page]);
      expect(tablet.connected().sort()).toEqual(
        [laptop.publicKey, phone.publicKey].sort(),
      );
    });
  });

  it.each(["pair-hello", "pair-ack", "device-link"])(
    "carries on after a drop at %s",
    async (at) => {
      const { net, laptop, tablet, page } = await setup();
      let dropped = false;
      net.onSend = (from, to, type) => {
        if (dropped || type !== at) return;
        if (![from, to].includes(tablet.publicKey)) return;
        dropped = true;
        tablet.setOnline(false);
      };
      const code = await laptop.engine.pairing.createDeviceLink(60_000);
      await tablet.engine.pairing.acceptDeviceLink(code);
      await until(() => expect(dropped).toBe(true));
      await settle();
      tablet.setOnline(true);
      await until(async () =>
        expect(await pageIds(tablet)).toEqual([page]),
      );
    },
  );

  it("finishes with the other device when the one showing the code goes away", async () => {
    const { net, laptop, phone, tablet, page } = await setup();
    const enrolled = vi.fn(() => laptop.setOnline(false));
    // Gone the moment the handover lands: nothing was synced from it yet.
    net.onSend = (from, to, type) => {
      if (from === laptop.publicKey && to === tablet.publicKey && type === "hello")
        laptop.setOnline(false);
    };
    const code = await laptop.engine.pairing.createDeviceLink(60_000);
    await tablet.engine.pairing.acceptDeviceLink(code, { onEnrolled: enrolled });
    await until(() => expect(enrolled).toHaveBeenCalled());
    await until(async () => {
      expect(tablet.connected()).toEqual([phone.publicKey]);
      expect(await pageIds(tablet)).toEqual([page]);
    });
  });

  it("carries on when the new device restarts before the handover", async () => {
    const { net, laptop, tablet, page } = await setup();
    let dropped = false;
    net.onSend = (from, _to, type) => {
      if (dropped || from !== laptop.publicKey || type !== "device-link") return;
      dropped = true;
      tablet.setOnline(false);
    };
    const code = await laptop.engine.pairing.createDeviceLink(60_000);
    await tablet.engine.pairing.acceptDeviceLink(code);
    await until(() => expect(dropped).toBe(true));
    await settle();
    expect(await spaceNames(tablet)).not.toContain("Notes");
    await tablet.restart();
    await until(async () =>
      expect(await pageIds(tablet)).toEqual([page]),
    );
  });

  it("still hands over after the screen showing the code is closed", async () => {
    const { net, laptop, tablet, page } = await setup();
    const stranger = await device(net, "Stranger");
    let dropped = false;
    net.onSend = (from, _to, type) => {
      if (dropped || from !== laptop.publicKey || type !== "device-link") return;
      dropped = true;
      tablet.setOnline(false);
    };
    const code = await laptop.engine.pairing.createDeviceLink(60_000);
    await tablet.engine.pairing.acceptDeviceLink(code);
    await until(() => expect(dropped).toBe(true));
    await settle();
    await laptop.engine.pairing.cancel(code);

    // The code is spent: only the device that used it is let back in.
    const handed = vi.fn();
    net.onSend = (_from, to, type) => {
      if (type === "device-link") handed(to);
    };
    await stranger.engine.pairing.acceptDeviceLink(code);
    await settle();
    expect(handed).not.toHaveBeenCalled();

    tablet.setOnline(true);
    await until(async () => expect(await pageIds(tablet)).toEqual([page]));
    expect(handed.mock.calls).toEqual([[tablet.publicKey]]);
    expect(await spaceNames(stranger)).not.toContain("Notes");
  });

  it("knows no other device until the code was accepted", async () => {
    const { net, laptop, phone, tablet } = await setup();
    net.onSend = (from, _to, type) => {
      if (from === tablet.publicKey && type === "pair-hello")
        tablet.setOnline(false);
    };
    const code = await laptop.engine.pairing.createDeviceLink(60_000);
    await tablet.engine.pairing.acceptDeviceLink(code);
    await settle();
    const known = (await tablet.engine.peers.list()).map((p) => p.publicKey);
    expect(known).not.toContain(phone.publicKey);
  });
});
