import { describe, expect, it, vi } from "vitest";
import type { NetworkDriver, NetworkPeer, NetworkTopic } from "./driver";
import {
  Replicator,
  type DeviceLinkPayload,
  type ReplicatorHost,
} from "./sync";
import type { Peer } from "./types";

/**
 * Pairing has to survive the network it runs on. A device link is the least
 * forgiving case: the accepting side is trusted the moment the proofs match,
 * but owns nothing until the enrolment payload lands — so a drop in that gap
 * must be recoverable, and a wait that can never end must say so.
 */

const LOCAL_PUBLIC_KEY = "a".repeat(64);
const REMOTE_PUBLIC_KEY = "b".repeat(64);
const SECRET = "c".repeat(64);
const decoder = new TextDecoder();
const encoder = new TextEncoder();

class FakePeer implements NetworkPeer {
  readonly remotePublicKey = REMOTE_PUBLIC_KEY;
  readonly sent: Array<Record<string, unknown>> = [];
  private messageHandler: ((data: Uint8Array) => void) | undefined;

  send(data: Uint8Array): void {
    this.sent.push(JSON.parse(decoder.decode(data)) as Record<string, unknown>);
  }

  onMessage(cb: (data: Uint8Array) => void): () => void {
    this.messageHandler = cb;
    return () => {
      if (this.messageHandler === cb) this.messageHandler = undefined;
    };
  }

  onClose(): () => void {
    return () => {};
  }

  close(): void {}

  receive(message: Record<string, unknown>): void {
    this.messageHandler?.(encoder.encode(JSON.stringify(message)));
  }

  ofType(type: string): Array<Record<string, unknown>> {
    return this.sent.filter((m) => m.type === type);
  }
}

const PAYLOAD: DeviceLinkPayload = {
  rootPublicKey: "d".repeat(64),
  rootPrivateKey: "e".repeat(64),
  cert: "cert",
  issuedAt: 1,
  deviceCerts: [],
  spaces: [],
  profile: { name: "Owner", avatar: null },
  prefs: [],
};

function makeReplicator() {
  const peer = new FakePeer();
  const topic: NetworkTopic = {
    onPeerJoin: () => () => {},
    onPeerLeave: () => () => {},
    getPeers: () => [peer],
    destroy: vi.fn(async () => {}),
  };
  const network = {
    setLocalId: vi.fn(),
    registerTopicKey: vi.fn(),
    unregisterTopicKey: vi.fn(),
    join: vi.fn(async () => topic),
    destroy: vi.fn(async () => {}),
  } as unknown as NetworkDriver;

  const host = {
    getIdentity: vi.fn(async () => ({ publicKey: LOCAL_PUBLIC_KEY })),
    getPeerRecords: vi.fn(async () => [] as Peer[]),
    getPeerSharedKey: vi.fn(async () => null),
    getSpaceIds: vi.fn(async () => []),
    getOwnDeviceKeys: vi.fn(async () => []),
    getSpaceMembers: vi.fn(async () => []),
    getCrypto: () => ({
      sign: async () => "proof",
      verify: async () => true,
    }),
  } as unknown as ReplicatorHost;

  return { peer, network, host, replicator: new Replicator(network, host) };
}

/** The already-linked side, listening on a code it just showed. */
async function startInitiator(
  ttlMs: number,
  callbacks: Parameters<Replicator["startPairing"]>[0]["callbacks"] = {},
) {
  const { peer, replicator } = makeReplicator();
  const issueDeviceLink = vi.fn(async () => PAYLOAD);
  await replicator.startPairing({
    invite: {
      secret: SECRET,
      spaceId: "__device__",
      expiresAt: Date.now() + ttlMs,
    },
    role: "initiator",
    mode: "device",
    localPublicKey: LOCAL_PUBLIC_KEY,
    localName: "Laptop",
    privateKey: "priv",
    callbacks,
    issueDeviceLink,
  });
  return { peer, replicator, issueDeviceLink };
}

const hello = {
  type: "pair-hello",
  publicKey: REMOTE_PUBLIC_KEY,
  name: "Phone",
  proof: "proof",
  spaceId: "__device__",
};

describe("Replicator — pairing recovery", () => {
  it("re-sends the enrolment payload when a half-linked device says hello again", async () => {
    const { peer } = await startInitiator(60_000);

    peer.receive(hello);
    await vi.waitFor(() => expect(peer.ofType("device-link").length).toBe(1));

    // What a device that dropped before the payload landed does on reconnect.
    peer.receive(hello);
    await vi.waitFor(() => expect(peer.ofType("device-link").length).toBe(2));

    // The handshake itself does not repeat — only the payload it still owes.
    expect(peer.ofType("pair-ack").length).toBe(1);
  });

  it("sends nothing to a device whose proof does not check out", async () => {
    const { peer, host, replicator } = makeReplicator();
    vi.spyOn(host, "getCrypto").mockReturnValue({
      sign: async () => "proof",
      verify: async () => false,
    } as never);
    const issueDeviceLink = vi.fn(async () => PAYLOAD);
    const onError = vi.fn();
    await replicator.startPairing({
      invite: {
        secret: SECRET,
        spaceId: "__device__",
        expiresAt: Date.now() + 60_000,
      },
      role: "initiator",
      mode: "device",
      localPublicKey: LOCAL_PUBLIC_KEY,
      localName: "Laptop",
      privateKey: "priv",
      callbacks: { onError },
      issueDeviceLink,
    });
    peer.receive(hello);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith("invalid-proof"));
    expect(issueDeviceLink).not.toHaveBeenCalled();
    expect(peer.ofType("device-link")).toEqual([]);
  });

  it("sends the enrolment payload once for a hello and the ack that follows it", async () => {
    const onComplete = vi.fn();
    const { peer, issueDeviceLink } = await startInitiator(60_000, {
      onComplete,
    });

    peer.receive(hello);
    peer.receive({ ...hello, type: "pair-ack" });
    await vi.waitFor(() => expect(peer.ofType("device-link").length).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(issueDeviceLink).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("adopts the enrolment payload once when an older app sends it twice", async () => {
    const { peer, replicator } = makeReplicator();
    const applyDeviceLink = vi.fn(
      () => new Promise<void>((resolve) => setTimeout(resolve, 10)),
    );
    await replicator.startPairing({
      invite: {
        secret: SECRET,
        spaceId: "__device__",
        expiresAt: Date.now() + 60_000,
      },
      role: "acceptor",
      mode: "device",
      localPublicKey: LOCAL_PUBLIC_KEY,
      localName: "Phone",
      privateKey: "priv",
      callbacks: {},
      applyDeviceLink,
    });

    peer.receive(hello);
    peer.receive({ type: "device-link", ...PAYLOAD });
    peer.receive({ type: "device-link", ...PAYLOAD });
    await vi.waitFor(() => expect(applyDeviceLink).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(applyDeviceLink).toHaveBeenCalledTimes(1);
  });

  it("waits for the account only between the accepted code and its arrival", async () => {
    const { peer, replicator } = makeReplicator();
    await replicator.startPairing({
      invite: {
        secret: SECRET,
        spaceId: "__device__",
        expiresAt: Date.now() + 60_000,
      },
      role: "acceptor",
      mode: "device",
      localPublicKey: LOCAL_PUBLIC_KEY,
      localName: "Phone",
      privateKey: "priv",
      callbacks: {},
      applyDeviceLink: vi.fn(async () => {}),
    });
    // Nobody has answered yet: closing the screen is a plain cancel.
    expect(replicator.isAwaitingEnrolment(SECRET)).toBe(false);

    peer.receive(hello);
    await vi.waitFor(() =>
      expect(replicator.isAwaitingEnrolment(SECRET)).toBe(true),
    );

    peer.receive({ type: "device-link", ...PAYLOAD });
    await vi.waitFor(() =>
      expect(replicator.isAwaitingEnrolment(SECRET)).toBe(false),
    );
  });

  it("never holds a code open on the side that shows it", async () => {
    const { peer, replicator } = await startInitiator(60_000);
    peer.receive(hello);
    await vi.waitFor(() => expect(peer.ofType("device-link").length).toBe(1));
    expect(replicator.isAwaitingEnrolment(SECRET)).toBe(false);
  });

  /** The device entering the code, with the name question still open. */
  async function startAcceptor() {
    const { peer, replicator } = makeReplicator();
    let settle: (profile: { name: string; avatar: string | null } | null) => void =
      () => {};
    const settleProfile = vi.fn(
      () =>
        new Promise<{ name: string; avatar: string | null } | null>(
          (resolve) => (settle = resolve),
        ),
    );
    const onComplete = vi.fn();
    await replicator.startPairing({
      invite: {
        secret: SECRET,
        spaceId: "__device__",
        expiresAt: Date.now() + 60_000,
      },
      role: "acceptor",
      mode: "device",
      localPublicKey: LOCAL_PUBLIC_KEY,
      localName: "Phone",
      privateKey: "priv",
      callbacks: { onComplete },
      settleProfile,
    });
    return {
      peer,
      replicator,
      settleProfile,
      onComplete,
      settle: (p: Parameters<typeof settle>[0]) => settle(p),
    };
  }

  it("tells the other device nothing until the name is settled", async () => {
    const { peer, settleProfile, onComplete, settle } = await startAcceptor();
    peer.receive(hello);
    await vi.waitFor(() => expect(settleProfile).toHaveBeenCalled());
    // A hello or an ack is what the other device enrols on.
    expect(peer.sent).toEqual([]);
    expect(onComplete).not.toHaveBeenCalled();

    settle({ name: "Mine", avatar: null });
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    // One message, or the account would be sent twice.
    expect(peer.sent.map((m) => m.type)).toEqual(["pair-hello"]);
    expect(peer.sent[0].profile).toEqual({ name: "Mine", avatar: null });
  });

  it("leaves both devices alone when linking is cancelled at the name", async () => {
    const { peer, replicator, settleProfile, onComplete, settle } =
      await startAcceptor();
    peer.receive(hello);
    await vi.waitFor(() => expect(settleProfile).toHaveBeenCalled());
    // Still a plain cancel: linking must not carry on in the background.
    expect(replicator.isAwaitingEnrolment(SECRET)).toBe(false);
    await replicator.cancelPairing(SECRET);
    settle(null);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(peer.sent).toEqual([]);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("hands the kept profile to the device that enrols", async () => {
    const { peer, issueDeviceLink } = await startInitiator(60_000);
    const profile = { name: "Phone", avatar: "f".repeat(64) };
    peer.receive({ ...hello, profile });
    await vi.waitFor(() =>
      expect(issueDeviceLink).toHaveBeenCalledWith(REMOTE_PUBLIC_KEY, profile),
    );
  });

  it("joins a peer's topic once when several callers connect at the same time", async () => {
    const { network, host, replicator } = makeReplicator();
    // Slow enough for the second caller to arrive while the first still joins.
    vi.mocked(host.getPeerSharedKey).mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return "f".repeat(64);
    });
    const connect = () =>
      (
        replicator as unknown as {
          connectToPeer(publicKey: string): Promise<void>;
        }
      ).connectToPeer(REMOTE_PUBLIC_KEY);

    await Promise.all([connect(), connect()]);

    expect(network.join).toHaveBeenCalledTimes(1);
  });

  it("reports a code that ran out while a device was still waiting on it", async () => {
    vi.useFakeTimers();
    try {
      const onError = vi.fn();
      await startInitiator(1000, { onError });

      await vi.advanceTimersByTimeAsync(1500);
      expect(onError).toHaveBeenCalledWith("expired");
    } finally {
      vi.useRealTimers();
    }
  });
});
