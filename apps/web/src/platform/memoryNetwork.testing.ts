/** Test-only: several devices on one in-memory network that can be cut. */

import type { NetworkDriver, NetworkPeer, NetworkTopic } from "./driver";
import { memoryEngine } from "./memoryEngine.testing";
import { Replicator } from "./sync";

interface Link {
  ends: [Member, Member];
  open: boolean;
}

interface Member {
  device: MemoryDevice;
  topic: string;
  key: string;
  joins: Set<(peer: NetworkPeer) => void>;
  leaves: Set<(publicKey: string) => void>;
  peers: Map<Link, NetworkPeer & { deliver(data: Uint8Array): void; drop(): void }>;
}

interface MemoryDevice {
  id: string;
  online: boolean;
  keys: Map<string, string>;
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * The relay and WebRTC in one: devices on the same topic meet, and only hear
 * each other when both registered the same key for it. `onSend` sees each
 * message before it is delivered and may cut a device there.
 */
export class MemoryNetwork {
  private members = new Set<Member>();
  private links = new Set<Link>();
  onSend: (from: string, to: string, type: string) => void = () => {};

  driver(): { network: NetworkDriver; device: MemoryDevice } {
    const device: MemoryDevice = { id: "", online: true, keys: new Map() };
    const network: NetworkDriver = {
      setLocalId: (id) => void (device.id = id),
      registerTopicKey: (topic, key) => void device.keys.set(topic, hex(key)),
      unregisterTopicKey: (topic) => void device.keys.delete(topic),
      join: async (bytes) => this.join(device, hex(bytes)),
      destroy: async () => {
        for (const m of [...this.members]) if (m.device === device) this.leave(m);
      },
    };
    return { network, device };
  }

  /** Take a device off the network, or bring it back: it reconnects by itself. */
  setOnline(device: MemoryDevice, online: boolean): void {
    device.online = online;
    if (!online) {
      for (const link of [...this.links]) {
        if (link.ends.some((m) => m.device === device)) this.cut(link);
      }
      return;
    }
    for (const m of this.members) if (m.device === device) this.meet(m);
  }

  private async join(device: MemoryDevice, topic: string): Promise<NetworkTopic> {
    const key = device.keys.get(topic);
    if (!key) throw new Error("no key registered for this topic");
    const member: Member = {
      device,
      topic,
      key,
      joins: new Set(),
      leaves: new Set(),
      peers: new Map(),
    };
    this.members.add(member);
    setTimeout(() => this.meet(member), 0);
    return {
      onPeerJoin: (cb) => {
        member.joins.add(cb);
        return () => member.joins.delete(cb);
      },
      onPeerLeave: (cb) => {
        member.leaves.add(cb);
        return () => member.leaves.delete(cb);
      },
      getPeers: () => [...member.peers.values()],
      destroy: async () => this.leave(member),
    };
  }

  private leave(member: Member): void {
    this.members.delete(member);
    for (const link of [...member.peers.keys()]) this.cut(link);
  }

  private meet(member: Member): void {
    if (!this.members.has(member) || !member.device.online) return;
    for (const other of this.members) {
      if (other === member || other.device === member.device) continue;
      if (other.topic !== member.topic || other.key !== member.key) continue;
      if (!other.device.online) continue;
      if ([...member.peers.keys()].some((l) => l.ends.includes(other))) continue;
      const link: Link = { ends: [member, other], open: true };
      this.links.add(link);
      member.peers.set(link, this.peer(link, member, other));
      other.peers.set(link, this.peer(link, other, member));
      for (const end of link.ends) {
        for (const cb of end.joins) cb(end.peers.get(link)!);
      }
    }
  }

  private peer(link: Link, self: Member, other: Member) {
    const handlers = new Set<(data: Uint8Array) => void>();
    const closers = new Set<() => void>();
    return {
      remotePublicKey: other.device.id,
      send: (data: Uint8Array) => {
        if (!link.open) return;
        const type =
          data[0] === 0x7b
            ? (JSON.parse(new TextDecoder().decode(data)) as { type: string }).type
            : "binary";
        this.onSend(self.device.id, other.device.id, type);
        setTimeout(() => {
          if (link.open) other.peers.get(link)?.deliver(data);
        }, 0);
      },
      onMessage: (cb: (data: Uint8Array) => void) => {
        handlers.add(cb);
        return () => handlers.delete(cb);
      },
      onClose: (cb: () => void) => {
        closers.add(cb);
        return () => closers.delete(cb);
      },
      close: () => this.cut(link),
      deliver: (data: Uint8Array) => handlers.forEach((cb) => cb(data)),
      drop: () => closers.forEach((cb) => cb()),
    };
  }

  private cut(link: Link): void {
    if (!link.open) return;
    link.open = false;
    this.links.delete(link);
    const [a, b] = link.ends;
    for (const [self, other] of [
      [a, b],
      [b, a],
    ]) {
      const peer = self.peers.get(link);
      self.peers.delete(link);
      peer?.drop();
      for (const cb of self.leaves) cb(other.device.id);
    }
  }
}

/** A real engine and replicator, running on `net`. */
export async function networkedDevice(net: MemoryNetwork, name: string) {
  const memory = await memoryEngine();
  await memory.engine.identity.update({ name });

  let current: { replicator: Replicator; device: MemoryDevice };
  let engine = memory.engine;
  const boot = async () => {
    const { network, device } = net.driver();
    const replicator = new Replicator(network, engine.asReplicatorHost());
    engine.setReplicator(replicator);
    engine.setSync(replicator);
    current = { replicator, device };
    await replicator.start();
    await engine.resumePendingInvites();
  };
  await boot();

  return {
    publicKey: memory.publicKey,
    get engine() {
      return engine;
    },
    connected: () => current.replicator.getConnectedPeers(),
    setOnline: (online: boolean) => net.setOnline(current.device, online),
    /** Kill the app, keeping its database, and open it again. */
    restart: async () => {
      await current.replicator.destroy();
      const { Engine } = await import("./engine");
      engine = new Engine(memory.driver);
      await engine.init();
      await boot();
    },
    close: () => current.replicator.destroy(),
  };
}
