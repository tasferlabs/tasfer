/**
 * WebRTC Network Driver — E2E Encrypted Signaling via Cloudflare
 *
 * Shared across all platforms (Electron, Web, Capacitor).
 * WebRTC is available everywhere — Electron is Chromium, mobile WebViews
 * support DataChannels. One transport, one network, all peers can talk.
 *
 * Architecture:
 *   - Each topic gets its own WebSocket to the Cloudflare Worker
 *   - All signaling payloads (SDP, ICE) are AES-GCM encrypted before
 *     leaving the device — Cloudflare only sees opaque blobs. A topic cannot
 *     be joined without its key, so this holds unconditionally: there is no
 *     cleartext fallback (`join()` throws rather than downgrade).
 *   - After signaling, data flows directly peer-to-peer over DataChannels
 *   - If ICE fails, falls back to relay through CF (also encrypted)
 *   - A host with no WebRTC implementation (headless Node) can take that relay
 *     path from the start — see {@link WebRtcDriverOptions.relayOnly}
 *
 * Signaling protocol (per-topic WebSocket, JSON):
 *
 *   → { type: "signal", target, data }   (encrypted SDP offer/answer/ICE)
 *   → { type: "relay",  target, data }   (encrypted binary — fallback)
 *   → { type: "turn-request" }           (mint TURN credentials for this room)
 *   ← { type: "peers",     peerIds }     (current peers on connect)
 *   ← { type: "peer-join", peerId }
 *   ← { type: "peer-left", peerId }
 *   ← { type: "signal",    from, data }
 *   ← { type: "relay",     from, data }
 *   ← { type: "turn-response", iceServers } / { type: "turn-response", error }
 *
 * TURN credentials are requested over the signaling socket rather than HTTP:
 * the server mints them only for connected room members, which is what rate
 * limits minting without punishing users who share an IP (CGNAT).
 */

import { invariant } from "@shared/invariant";
import type { NetworkDriver, NetworkTopic, NetworkPeer } from "../driver";

// =============================================================================
// Config
// =============================================================================

/** Options a host passes when it cannot use the driver's default transport. */
export interface WebRtcDriverOptions {
  /**
   * Route every peer over the encrypted relay instead of attempting a direct
   * DataChannel — the transport the driver otherwise reaches only when ICE
   * fails. For a runtime with no WebRTC implementation at all (a headless Node
   * host without `node-datachannel`), this is the whole transport, so nothing
   * here builds an RTCPeerConnection and no TURN credentials are requested.
   *
   * Every frame is still encrypted to the topic key before it reaches the
   * relay; what changes is that the relay carries document bytes rather than
   * just the introduction. Peers on the other side need no special mode — the
   * existing `relay-start` signal tells them to fall back.
   */
  relayOnly?: boolean;
}

const STUN_ONLY_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

function normalizeIceServers(value: unknown): RTCIceServer[] | null {
  const entries = Array.isArray(value) ? value : [value];
  const servers: RTCIceServer[] = [];

  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null) continue;
    const candidate = entry as {
      urls?: unknown;
      username?: unknown;
      credential?: unknown;
    };
    const rawUrls = typeof candidate.urls === "string"
      ? [candidate.urls]
      : Array.isArray(candidate.urls)
        ? candidate.urls.filter((url): url is string => typeof url === "string")
        : [];
    // Cloudflare documents port 53 as browser-blocked. Add its standard web
    // port alternatives as well: mobile networks often block 3478/5349 while
    // permitting the same TURN service on 80/443.
    const browserUrls = new Set(rawUrls.filter((url) => !/:53(?:\?|$)/.test(url)));
    if (browserUrls.has("turn:turn.cloudflare.com:3478?transport=tcp")) {
      browserUrls.add("turn:turn.cloudflare.com:80?transport=tcp");
    }
    if (browserUrls.has("turns:turn.cloudflare.com:5349?transport=tcp")) {
      browserUrls.add("turns:turn.cloudflare.com:443?transport=tcp");
    }
    const urls = [...browserUrls];
    if (urls.length === 0) continue;

    const server: RTCIceServer = { urls };
    if (typeof candidate.username === "string") server.username = candidate.username;
    if (typeof candidate.credential === "string") server.credential = candidate.credential;
    servers.push(server);
  }

  return servers.length > 0 ? servers : null;
}

/**
 * How long before we re-request TURN credentials. The server mints them with
 * a 1h TTL and may serve a room-cached mint up to 20 minutes old, so a peer
 * connection created at any moment gets credentials that are still valid.
 */
const TURN_CREDENTIAL_REFRESH_MS = 30 * 60 * 1000; // 30m

/** Cool-off after a failed credential request, so a down server isn't hammered. */
const TURN_CREDENTIAL_RETRY_MS = 60 * 1000; // 1m

/**
 * Bound on waiting for a turn-response. Covers the server's 5s upstream mint
 * budget plus transit; past it, connections proceed with whatever ICE config
 * is already held.
 */
const TURN_RESPONSE_TIMEOUT_MS = 6000;

/** Direct WebRTC gets a bounded chance before the encrypted relay takes over. */
const INITIAL_CONNECTION_TIMEOUT_MS = 12_000;
const DISCONNECTED_GRACE_MS = 5_000;
const ICE_RESTART_TIMEOUT_MS = 10_000;

/**
 * How long a peer stays marked as direct-hostile after ICE gave up on it.
 *
 * On a network where ICE cannot work at all — blocked STUN, or a resolver that
 * fails the STUN hostname lookup — every signaling reconnect would otherwise
 * re-run the full handshake and burn INITIAL_CONNECTION_TIMEOUT_MS before
 * relaying again, restarting any sync that was in flight. Remembering the
 * failure sends the reconnect straight to the relay. It expires because the
 * verdict is about the network, not the peer, and networks change.
 */
const DIRECT_RETRY_AFTER_MS = 5 * 60_000;

/**
 * Signaling-socket keepalive cadence. Must stay under the tightest common
 * NAT/proxy idle window — mobile carriers routinely cull at 60s, and an idle
 * socket dropped that way gives the client only a 1006 with no close frame.
 * The DO answers these from its hibernation auto-response, so pinging a silent
 * room never wakes it.
 */
const WS_PING_INTERVAL_MS = 25_000;

/**
 * Exact frame the DO's auto-response is keyed on. Byte-for-byte equality is
 * what makes the reply hibernation-free — see `apps/live/src/signal-room.ts`.
 */
const WS_PING_FRAME = '{"type":"ping"}';

/**
 * Ceiling on one signaling connect. Without it a mobile connect that blackholes
 * hangs on the OS TCP timeout (observed at 60–90s) before the retry loop even
 * learns it failed.
 */
const WS_CONNECT_TIMEOUT_MS = 12_000;

/**
 * How long a socket must stay open before it counts as a success. Resetting
 * the backoff on `onopen` alone lets a connection that dies milliseconds later
 * pin the retry loop at the 1s floor indefinitely.
 */
const WS_STABLE_MS = 10_000;

// =============================================================================
// E2E Encryption — AES-256-GCM with HKDF-derived keys
// =============================================================================

const te = new TextEncoder();
const td = new TextDecoder();

/**
 * Import a raw 256-bit key and derive an AES-GCM CryptoKey via HKDF.
 * The info string makes keys domain-separated even if the raw material
 * is reused across contexts.
 */
async function deriveAesKey(rawKey: Uint8Array, info: string): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw", rawKey.buffer as ArrayBuffer, "HKDF", false, ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(32), // fixed salt — uniqueness comes from info
      info: te.encode(info),
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Encrypt a string → base64(iv + ciphertext). */
async function encrypt(key: CryptoKey, plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    te.encode(plaintext),
  );
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv);
  out.set(new Uint8Array(ct), 12);
  return uint8ToBase64(out);
}

/** Decrypt base64(iv + ciphertext) → string. Returns null on failure. */
async function decrypt(key: CryptoKey, encoded: string): Promise<string | null> {
  try {
    const bytes = base64ToUint8(encoded);
    const iv = bytes.slice(0, 12);
    const ct = bytes.slice(12);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
    return td.decode(pt);
  } catch {
    return null;
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// =============================================================================
// Message chunking — split large messages so they fit within DataChannel limits
// =============================================================================

/**
 * WebRTC DataChannels have a browser-dependent max message size (16KB–256KB).
 * We use 15KB payload per chunk to stay safely under all implementations.
 *
 * Wire format:
 *   Single message (fits in one chunk):
 *     [0x00] [payload...]
 *
 *   Chunked message:
 *     [0x01] [msgId: uint32] [chunkIndex: uint16] [totalChunks: uint16] [payload...]
 *
 * Overhead: 1 byte for small messages, 9 bytes per chunk for large messages.
 */

const MAX_CHUNK_PAYLOAD = 15 * 1024; // 15 KB — safe for all browsers
const FLAG_SINGLE = 0x00;
const FLAG_CHUNKED = 0x01;
const CHUNK_HEADER_SIZE = 9; // 1 flag + 4 msgId + 2 chunkIndex + 2 totalChunks

/**
 * Split `data` into DataChannel-sized frames. `msgId` scopes the chunks of one
 * message; each peer owns its own counter (a module-level counter would be
 * shared mutable state across every topic and editor on the page).
 */
function chunkMessage(data: Uint8Array, msgId: number): Uint8Array[] {
  if (data.byteLength <= MAX_CHUNK_PAYLOAD) {
    // Fits in a single frame — prepend flag byte
    const frame = new Uint8Array(1 + data.byteLength);
    frame[0] = FLAG_SINGLE;
    frame.set(data, 1);
    return [frame];
  }

  const totalChunks = Math.ceil(data.byteLength / MAX_CHUNK_PAYLOAD);
  const chunks: Uint8Array[] = [];

  for (let i = 0; i < totalChunks; i++) {
    const start = i * MAX_CHUNK_PAYLOAD;
    const end = Math.min(start + MAX_CHUNK_PAYLOAD, data.byteLength);
    const payload = data.subarray(start, end);

    const frame = new Uint8Array(CHUNK_HEADER_SIZE + payload.byteLength);
    const view = new DataView(frame.buffer);
    frame[0] = FLAG_CHUNKED;
    view.setUint32(1, msgId >>> 0);
    view.setUint16(5, i);
    view.setUint16(7, totalChunks);
    frame.set(payload, CHUNK_HEADER_SIZE);
    chunks.push(frame);
  }

  return chunks;
}

/**
 * Ceiling on one reassembled message. Far above any real ops batch, but keeps
 * a misbehaving peer from ballooning memory through the reassembly buffer.
 */
const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;

/**
 * How many partially-received messages one peer may have in flight.
 *
 * The DataChannel is ordered, so in practice only one message is ever being
 * reassembled. The relay path is not so simple: frames there are individually
 * encrypted and decrypted, and a `pending.clear()` on every new msgId would let
 * two interleaved messages silently evict each other. Holding a few and
 * evicting the oldest is bounded and loses nothing that was going to complete.
 */
const MAX_PENDING_MESSAGES = 4;

/** Reassembly buffer for incoming chunked messages from a single peer. */
class ChunkAssembler {
  private pending = new Map<number, { chunks: (Uint8Array | null)[]; received: number; totalSize: number }>();

  /**
   * Process an incoming frame. Returns the complete message once all chunks
   * arrive, or null if still waiting for more chunks. Malformed or
   * protocol-violating frames are dropped, never thrown on: the peer is
   * remote input.
   */
  process(frame: Uint8Array): Uint8Array | null {
    if (frame.byteLength === 0) return null;
    if (frame[0] === FLAG_SINGLE) {
      return frame.subarray(1);
    }
    if (frame[0] !== FLAG_CHUNKED || frame.byteLength < CHUNK_HEADER_SIZE) return null;

    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    const msgId = view.getUint32(1);
    const chunkIndex = view.getUint16(5);
    const totalChunks = view.getUint16(7);
    const payload = frame.subarray(CHUNK_HEADER_SIZE);
    if (totalChunks === 0 || chunkIndex >= totalChunks) return null;

    let entry = this.pending.get(msgId);
    if (entry && entry.chunks.length !== totalChunks) {
      // Contradictory totals for one msgId — discard the poisoned message.
      this.pending.delete(msgId);
      return null;
    }
    if (!entry) {
      // Evict the oldest in-flight message once too many are open, rather than
      // assuming a new msgId means every other one is abandoned. Map iteration
      // is insertion-ordered, so the first key is the oldest.
      while (this.pending.size >= MAX_PENDING_MESSAGES) {
        const oldest = this.pending.keys().next().value;
        if (oldest === undefined) break;
        this.pending.delete(oldest);
      }
      entry = { chunks: new Array(totalChunks).fill(null), received: 0, totalSize: 0 };
      this.pending.set(msgId, entry);
    }

    if (entry.chunks[chunkIndex] === null) {
      entry.chunks[chunkIndex] = payload;
      entry.received++;
      entry.totalSize += payload.byteLength;
      if (entry.totalSize > MAX_MESSAGE_BYTES) {
        this.pending.delete(msgId);
        return null;
      }
    }

    if (entry.received < entry.chunks.length) return null;

    // All chunks received — reassemble
    this.pending.delete(msgId);
    const assembled = new Uint8Array(entry.totalSize);
    let offset = 0;
    for (const chunk of entry.chunks) {
      assembled.set(chunk!, offset);
      offset += chunk!.byteLength;
    }
    return assembled;
  }

  clear() {
    this.pending.clear();
  }
}

/**
 * Send-buffer watermarks.
 *
 * `dc.send()` never blocks — it appends to the SCTP send buffer, and the
 * browser tears the channel down once that buffer overflows (16 MB in Chrome),
 * surfacing only as an opaque `error` followed by `close`. A space bootstrap
 * or a single large asset chunks into far more than that, so writes stop at
 * HIGH and resume when `bufferedamountlow` fires at LOW.
 */
const SEND_HIGH_WATER = 1024 * 1024; // 1 MB queued → stop writing
const SEND_LOW_WATER = 256 * 1024; // drained to 256 KB → resume

/**
 * Same watermark for the relay path, over the signaling socket instead.
 *
 * `ws.send()` never blocks either, and a relay-mode bootstrap hands it an
 * entire document as fast as AES-GCM can encrypt the chunks. WebSocket has no
 * `bufferedamountlow` event, so the drain is polled rather than awaited.
 */
const WS_SEND_HIGH_WATER = 1024 * 1024;
const WS_DRAIN_POLL_MS = 50;

// =============================================================================
// Peer — wraps one RTCPeerConnection + DataChannel
// =============================================================================

class WebRtcPeer implements NetworkPeer {
  readonly remotePublicKey: string;
  readonly pc: RTCPeerConnection;
  private dc: RTCDataChannel | null = null;
  private messageListeners = new Set<(data: Uint8Array) => void>();
  private closeListeners = new Set<() => void>();
  private dcReady: Promise<void>;
  private resolveDcReady!: () => void;
  private assembler = new ChunkAssembler();
  private nextMsgId = 0;
  private opened = false;
  private closed = false;
  /** Serializes sends so one message's chunks never interleave with another's
   *  while a batch is parked waiting for the send buffer to drain. */
  private sendQueue: Promise<void> = Promise.resolve();
  /** Bytes chunked but not yet handed to the socket. Read by `bufferedAmount()`. */
  private pendingBytes = 0;
  /** Resolvers for batches parked at the high-water mark; released on close so
   *  a channel that dies mid-drain doesn't strand the queue. */
  private drainWaiters = new Set<() => void>();

  constructor(remotePublicKey: string, pc: RTCPeerConnection) {
    this.remotePublicKey = remotePublicKey;
    this.pc = pc;
    this.dcReady = new Promise((r) => { this.resolveDcReady = r; });
  }

  /** Called by the topic when a data channel is established */
  _setDataChannel(dc: RTCDataChannel, onOpen?: () => void, onClose?: () => void) {
    this.dc = dc;
    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = SEND_LOW_WATER;
    const rShort = this.remotePublicKey.slice(0, 8);

    dc.onmessage = (e) => {
      const frame = new Uint8Array(e.data as ArrayBuffer);
      const message = this.assembler.process(frame);
      if (message) {
        for (const cb of this.messageListeners) cb(message);
      }
    };

    dc.onclose = () => {
      this._fireClose();
      onClose?.();
    };

    dc.onerror = (e) => {
      console.error(`[WebRTC] datachannel error remote=${rShort}`, e);
    };

    const handleOpen = () => {
      if (this.opened) return;
      this.opened = true;
      this.resolveDcReady();
      onOpen?.();
    };

    if (dc.readyState === "open") {
      handleOpen();
    } else {
      dc.onopen = handleOpen;
    }
  }

  hasOpened(): boolean {
    return this.opened;
  }

  isReady(): boolean {
    return this.dc?.readyState === "open";
  }

  _fireClose() {
    this.closed = true;
    this.assembler.clear();
    // Unblock anything awaiting the channel, or queued batches never settle
    // and their bytes stay counted in `pendingBytes` forever.
    this.resolveDcReady();
    for (const release of [...this.drainWaiters]) release();
    for (const cb of this.closeListeners) cb();
    this.messageListeners.clear();
    this.closeListeners.clear();
  }

  /**
   * Resolves once the send buffer has room again — immediately when it is
   * already below the high-water mark, otherwise on the next
   * `bufferedamountlow` event (or on close, whichever comes first).
   */
  private waitForDrain(dc: RTCDataChannel): Promise<void> {
    if (this.closed || dc.bufferedAmount < SEND_HIGH_WATER) return Promise.resolve();
    return new Promise((resolve) => {
      const release = () => {
        dc.removeEventListener("bufferedamountlow", release);
        this.drainWaiters.delete(release);
        resolve();
      };
      this.drainWaiters.add(release);
      dc.addEventListener("bufferedamountlow", release);
    });
  }

  send(data: Uint8Array): void {
    if (this.closed) return;
    const chunks = chunkMessage(data, this.nextMsgId++);
    const batchBytes = chunks.reduce((n, c) => n + c.byteLength, 0);
    this.pendingBytes += batchBytes;

    this.sendQueue = this.sendQueue.then(async () => {
      let unsent = batchBytes;
      try {
        await this.dcReady;
        for (const chunk of chunks) {
          const dc = this.dc;
          if (this.closed || dc?.readyState !== "open") break;
          await this.waitForDrain(dc);
          if (this.closed || dc.readyState !== "open") break;
          dc.send(chunk as ArrayBufferView<ArrayBuffer>);
          unsent -= chunk.byteLength;
          this.pendingBytes -= chunk.byteLength;
        }
      } catch (e) {
        console.error(`[WebRTC] send failed remote=${this.remotePublicKey.slice(0, 8)}`, e);
      } finally {
        // Whatever never went out must not stay counted, or flush() spins.
        this.pendingBytes -= unsent;
      }
    });
  }

  onMessage(cb: (data: Uint8Array) => void): () => void {
    this.messageListeners.add(cb);
    return () => { this.messageListeners.delete(cb); };
  }

  onClose(cb: () => void): () => void {
    this.closeListeners.add(cb);
    return () => { this.closeListeners.delete(cb); };
  }

  /**
   * Bytes still owed to the remote: queued in the socket's send buffer, plus
   * chunks parked behind the high-water mark. Both must reach zero before
   * `flush()` lets `pause()` tear the connection down.
   */
  bufferedAmount(): number {
    return (this.dc?.bufferedAmount ?? 0) + this.pendingBytes;
  }

  close(): void {
    this.dc?.close();
    this.pc.close();
    this._fireClose();
  }
}

// =============================================================================
// RelayPeer — fallback when ICE fails, routes data through CF (encrypted)
// =============================================================================

class RelayPeer implements NetworkPeer {
  readonly remotePublicKey: string;
  private relaySend: (target: string, data: string) => Promise<void>;
  private messageListeners = new Set<(data: Uint8Array) => void>();
  private closeListeners = new Set<() => void>();
  private closed = false;
  private assembler = new ChunkAssembler();
  private nextMsgId = 0;
  /** Serializes sends: each chunk is separately encrypted, and `crypto.subtle`
   *  does not resolve in call order. Without this the relay would emit the
   *  chunks of two messages interleaved. */
  private sendQueue: Promise<void> = Promise.resolve();
  /** Bytes chunked but not yet handed to the socket. Read by `flush()`. */
  private pendingBytes = 0;

  constructor(
    remotePublicKey: string,
    relaySend: (target: string, data: string) => Promise<void>,
  ) {
    this.remotePublicKey = remotePublicKey;
    this.relaySend = relaySend;
  }

  send(data: Uint8Array): void {
    if (this.closed) return;
    const chunks = chunkMessage(data, this.nextMsgId++);
    const batchBytes = chunks.reduce((n, c) => n + c.byteLength, 0);
    this.pendingBytes += batchBytes;

    this.sendQueue = this.sendQueue.then(async () => {
      let unsent = batchBytes;
      try {
        for (const chunk of chunks) {
          if (this.closed) break;
          await this.relaySend(this.remotePublicKey, uint8ToBase64(chunk));
          unsent -= chunk.byteLength;
          this.pendingBytes -= chunk.byteLength;
        }
      } catch (e) {
        console.error(
          `[WebRTC] relay send failed remote=${this.remotePublicKey.slice(0, 8)}`,
          e,
        );
      } finally {
        // Whatever never went out must not stay counted, or flush() spins.
        this.pendingBytes -= unsent;
      }
    });
  }

  /** Called by the topic when a relay message arrives for this peer */
  _receiveRelay(data: Uint8Array): void {
    const message = this.assembler.process(data);
    if (message) {
      for (const cb of this.messageListeners) cb(message);
    }
  }

  onMessage(cb: (data: Uint8Array) => void): () => void {
    this.messageListeners.add(cb);
    return () => { this.messageListeners.delete(cb); };
  }

  onClose(cb: () => void): () => void {
    this.closeListeners.add(cb);
    return () => { this.closeListeners.delete(cb); };
  }

  /**
   * Bytes chunked but not yet written to the CF WebSocket. Non-zero while the
   * send queue drains its per-chunk encryption, which is what `flush()` needs
   * to wait for before `pause()` tears the socket down.
   */
  bufferedAmount(): number {
    return this.pendingBytes;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.assembler.clear();
    for (const cb of this.closeListeners) cb();
    this.messageListeners.clear();
    this.closeListeners.clear();
  }
}

// =============================================================================
// Topic — manages peer connections + its own WebSocket to CF
// =============================================================================

/** Driver-side TURN credential state, shared by every topic. */
interface TurnCredentialManager {
  /** A topic's socket (re)opened — refresh credentials through it if stale. */
  socketOpened(topic: WebRtcTopic): void;
  /** A turn-response frame arrived (routed outside the ordered inbound chain). */
  handleTurnResponse(msg: unknown): void;
  /**
   * Resolves once no credential request is in flight. Resolves immediately
   * while TURN credentials are held — a background rotation must not delay
   * new connections.
   */
  credentialsSettled(): Promise<void>;
}

class WebRtcTopic implements NetworkTopic {
  private localPeerId: string;
  private topicHex: string;
  private signalUrl: string;
  /** Never null: a topic without a key would signal in cleartext. See `join()`. */
  private encKey: CryptoKey;
  /** Read per connection, not captured: TURN credentials expire and are refreshed. */
  private getRtcConfig: () => RTCConfiguration;
  private turn: TurnCredentialManager;
  /** See {@link WebRtcDriverOptions.relayOnly}. */
  private relayOnly: boolean;
  private ws: WebSocket | null = null;
  private wsReady: Promise<void> = Promise.resolve();
  /** Serializes inbound frame handling — see {@link enqueueWsMessage}. */
  private inbound: Promise<void> = Promise.resolve();
  private destroyed = false;
  /** Tells the driver to drop its reference to this topic. */
  private onDestroyed: () => void;
  private suspended = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** Keepalive for the live socket; owned by whichever socket is current. */
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  /** Pending "this connection held long enough to count" reset. */
  private stableTimer: ReturnType<typeof setTimeout> | null = null;
  private connectionDeadlines = new Map<string, ReturnType<typeof setTimeout>>();
  private disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private restartAttempted = new Set<string>();
  /** When ICE last gave up on a peer — see {@link DIRECT_RETRY_AFTER_MS}. */
  private directFailedAt = new Map<string, number>();
  /**
   * Peers whose direct connection we kept alive past their `peer-left`. They
   * are unreachable by relay until they rejoin, so a later transport failure
   * has to remove them instead of falling back — see {@link _handlePeerLeft}.
   */
  private departedFromRoom = new Set<string>();
  private pendingIce = new Map<string, (RTCIceCandidateInit | null)[]>();
  private signalQueues = new Map<string, Promise<void>>();

  private peers = new Map<string, WebRtcPeer | RelayPeer>();
  private joinListeners = new Set<(peer: NetworkPeer) => void>();
  private leaveListeners = new Set<(publicKey: string) => void>();

  constructor(
    localPeerId: string,
    topicHex: string,
    signalUrl: string,
    encKey: CryptoKey,
    getRtcConfig: () => RTCConfiguration,
    turn: TurnCredentialManager,
    relayOnly = false,
    onDestroyed: () => void = () => {},
  ) {
    this.onDestroyed = onDestroyed;
    this.localPeerId = localPeerId;
    this.topicHex = topicHex;
    this.signalUrl = signalUrl;
    this.encKey = encKey;
    this.getRtcConfig = getRtcConfig;
    this.turn = turn;
    this.relayOnly = relayOnly;
  }

  /** Connect to the CF Worker and start receiving signals. */
  async connect(): Promise<void> {
    await this.ensureWs();
  }

  // ---------------------------------------------------------------------------
  // WebSocket management (per-topic)
  // ---------------------------------------------------------------------------

  private ensureWs(): Promise<void> {
    if (this.ws?.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.ws?.readyState === WebSocket.CONNECTING) return this.wsReady;

    // A CLOSING socket falls through the guards above. Drop the reference now,
    // which is what makes `isCurrent()` false for its handlers: they may still
    // settle their own `wsReady` (so nothing awaiting it hangs), but they must
    // not touch state that now belongs to the socket we are about to install.
    this.ws = null;
    // Its keepalive would otherwise keep firing (harmlessly, but forever) until
    // the replacement socket opens — which may never happen.
    this.clearSocketTimers();

    // Captured per call rather than stored on the instance: a superseded
    // socket's handlers would otherwise settle the *next* socket's promise.
    let resolveReady!: () => void;
    let rejectReady!: (err: Error) => void;
    this.wsReady = new Promise((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    // The reconnect timer calls ensureWs() and ignores the result, so nothing
    // may be awaiting this. Mark it handled; `connect()` still sees the throw.
    this.wsReady.catch(() => {});

    const url = `${this.signalUrl}/topic/${this.topicHex}?peerId=${encodeURIComponent(this.localPeerId)}`;
    const topicShort = this.topicHex.slice(0, 8);

    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      console.error(`[WS] failed to create WebSocket topic=${topicShort} url=${url}:`, err.message);
      rejectReady(err);
      // Constructing the socket can fail on its own (a resolver that is not up
      // yet, a temporarily unusable network stack). Without a retry here the
      // topic would have no live socket and no pending reconnect — silent for
      // good, while callers wait on peers that can never arrive.
      this.scheduleReconnect(topicShort);
      return this.wsReady;
    }
    this.ws = socket;

    /** False once this socket has been superseded or torn down. */
    const isCurrent = () => this.ws === socket;
    let opened = false;

    /**
     * Tear this socket down and queue the next attempt. Runs at most once,
     * driven by whichever arrives first: the close event, or the connect
     * deadline below.
     *
     * It cannot live in `onclose` alone. Node's global WebSocket (undici) does
     * not fire a close event when close() is called on a socket still in
     * CONNECTING: it emits `error`, parks the socket in CLOSING for good, and
     * never runs onclose. With the retry queued only from onclose, a single
     * connect timeout ended that topic's reconnect loop for the life of the
     * process — and left `connect()` awaiting a promise that never settled.
     */
    let wentDown = false;
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    const handleDown = (reason: string) => {
      if (wentDown) return;
      wentDown = true;
      clearTimeout(connectTimer);

      // If the socket died before onopen fired, reject the pending promise
      // so callers don't hang forever.
      if (!opened) {
        rejectReady(new Error(`WebSocket closed before open (${reason})`));
      }

      // Superseded socket: a newer one owns the peers, the reconnect timer and
      // the `ws` reference. Touching any of them here would tear down a live
      // connection and start a second reconnect loop.
      if (!isCurrent()) return;

      // Only now: while superseded, the timers belong to the newer socket.
      this.clearSocketTimers();

      // Drop only what the socket was carrying. Listeners stay so reconnected
      // peers re-trigger handlePeerJoin in the Replicator.
      this._dropSignalingDependentPeers();
      this.ws = null;

      this.scheduleReconnect(topicShort);
    };

    // Fail fast instead of waiting out the OS TCP timeout.
    connectTimer = setTimeout(() => {
      if (opened || !isCurrent()) return;
      console.error(`[WS] connect timed out topic=${topicShort} after ${WS_CONNECT_TIMEOUT_MS}ms`);
      // Best effort: this socket may never leave CLOSING and may still emit a
      // late `error`. Clearing our reference in handleDown is what makes those
      // stray events no-ops.
      try { socket.close(); } catch { /* already gone */ }
      handleDown(`connect timeout after ${WS_CONNECT_TIMEOUT_MS}ms`);
    }, WS_CONNECT_TIMEOUT_MS);

    socket.onopen = () => {
      if (!isCurrent()) return;
      opened = true;
      clearTimeout(connectTimer);
      console.log(`[WS] connected topic=${topicShort} peer=${this.localPeerId.slice(0, 8)}`);
      this.startKeepalive(socket, isCurrent);
      // Only a connection that *holds* clears the backoff — see WS_STABLE_MS.
      this.stableTimer = setTimeout(() => {
        this.stableTimer = null;
        if (isCurrent()) this.reconnectAttempt = 0;
      }, WS_STABLE_MS);
      resolveReady();
      this.turn.socketOpened(this);
    };

    socket.onmessage = (e) => {
      if (!isCurrent()) return;
      this.enqueueWsMessage(e.data);
    };

    socket.onclose = (ev) => {
      // Never an error, clean or not: a sleeping laptop or a network change
      // drops an open socket, and the reconnect below handles it.
      console.log(`[WS] closed topic=${topicShort} code=${ev.code} clean=${ev.wasClean} reason=${ev.reason || "(none)"}`);
      handleDown(`code=${ev.code}`);
    };

    socket.onerror = () => {
      // A socket we already gave up on can still emit this — see handleDown.
      if (!isCurrent()) return;
      // Browsers also emit this when an open socket drops. Only a connection
      // that never opened is worth an error.
      const log = opened ? console.log : console.error;
      log(`[WS] connection error topic=${topicShort} url=${url}`);
      // Reconnection is driven by handleDown, not from here: an error is not
      // reliably followed by a close event.
    };

    return this.wsReady;
  }

  /**
   * Queue another connect attempt with exponential backoff (1s, 2s, 4s, 8s,
   * max 30s). Skipped when destroyed (terminal) or suspended (backgrounded):
   * suspend() closed the socket on purpose and resume() re-opens it.
   */
  private scheduleReconnect(topicShort: string): void {
    if (this.destroyed || this.suspended) return;
    if (this.reconnectTimer) return;

    const delay = Math.min(1000 * 2 ** this.reconnectAttempt, 30000);
    this.reconnectAttempt++;
    console.log(`[WS] reconnecting topic=${topicShort} attempt=${this.reconnectAttempt} delay=${delay}ms`);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.ensureWs().catch(() => { /* will retry on next onclose */ });
    }, delay);
  }

  /**
   * Ping until this socket is superseded or closed. A send that throws means
   * the socket is already going down; onclose does the cleanup.
   */
  private startKeepalive(socket: WebSocket, isCurrent: () => boolean): void {
    this.clearSocketTimers();
    this.pingTimer = setInterval(() => {
      if (!isCurrent() || socket.readyState !== WebSocket.OPEN) return;
      try { socket.send(WS_PING_FRAME); } catch { /* closing */ }
    }, WS_PING_INTERVAL_MS);
  }

  /** Drop the current socket's keepalive and pending backoff reset. */
  private clearSocketTimers(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.stableTimer) {
      clearTimeout(this.stableTimer);
      this.stableTimer = null;
    }
  }

  /**
   * Hand an inbound frame to the serialized handler chain.
   *
   * Each frame decrypts asynchronously, and `crypto.subtle` does not resolve in
   * call order — processing them concurrently lets an `ice` frame overtake the
   * `offer` that creates its RTCPeerConnection (the candidate is then dropped),
   * and lets relay chunks reassemble out of order. One at a time, in arrival
   * order, is the only thing the signaling protocol will tolerate.
   *
   * turn-response is the one exception, delivered here outside the chain:
   * the chain's head may be a `peers` frame awaiting that very response
   * (see credentialsSettled), so routing it through would deadlock.
   */
  private enqueueWsMessage(raw: unknown): void {
    let msg: unknown;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : String(raw));
    } catch { return; }
    if (typeof msg !== "object" || msg === null) return;

    if ((msg as { type?: unknown }).type === "turn-response") {
      this.turn.handleTurnResponse(msg);
      return;
    }

    // Keepalive reply — carries nothing, and must not occupy the ordered chain.
    if ((msg as { type?: unknown }).type === "pong") return;

    this.inbound = this.inbound
      .then(() => this.handleWsMessage(msg))
      .catch((e) => {
        console.error(`[WS] message handler failed topic=${this.topicHex.slice(0, 8)}`, e);
      });
  }

  private wsSend(msg: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return;
    }
    throw new Error(
      `WebSocket is not open (state=${this.ws?.readyState ?? "null"}) topic=${this.topicHex.slice(0, 8)}`,
    );
  }

  /**
   * Send a turn-request if the socket is open. The driver owns credential
   * state and timing; the topic only provides the transport.
   */
  trySendTurnRequest(): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify({ type: "turn-request" }));
    return true;
  }

  // ---------------------------------------------------------------------------
  // Encrypted signal/relay sending
  // ---------------------------------------------------------------------------

  private sendSignal(target: string, data: unknown): Promise<void> {
    // Encryption resolves out of order. Serialize per peer so offer/answer,
    // candidates and the end-of-candidates marker stay in signaling order.
    const previous = this.signalQueues.get(target) ?? Promise.resolve();
    const pending = previous.catch(() => {}).then(async () => {
      const encrypted = await encrypt(this.encKey, JSON.stringify(data));
      this.wsSend({ type: "signal", target, data: encrypted });
    });
    this.signalQueues.set(target, pending);
    void pending.finally(() => {
      if (this.signalQueues.get(target) === pending) this.signalQueues.delete(target);
    }).catch(() => {});
    return pending;
  }

  private async sendRelay(target: string, data: string): Promise<void> {
    await this.waitForWsDrain();
    const encrypted = await encrypt(this.encKey, data);
    this.wsSend({ type: "relay", target, data: encrypted });
  }

  /**
   * Hold relay writes while the signaling socket's send buffer is over the
   * high-water mark — the relay's equivalent of {@link WebRtcPeer.waitForDrain}.
   * Returns as soon as the socket drains, is replaced, or dies; a dead socket
   * lets `wsSend` throw, which the caller already treats as a failed send.
   */
  private async waitForWsDrain(): Promise<void> {
    const socket = this.ws;
    if (!socket) return;
    while (
      this.ws === socket &&
      socket.readyState === WebSocket.OPEN &&
      socket.bufferedAmount >= WS_SEND_HIGH_WATER
    ) {
      await new Promise((resolve) => setTimeout(resolve, WS_DRAIN_POLL_MS));
    }
  }

  // ---------------------------------------------------------------------------
  // Incoming WebSocket messages
  // ---------------------------------------------------------------------------

  private async handleWsMessage(msg: any) {
    const topicShort = this.topicHex.slice(0, 8);
    // The signaling server is untrusted (it is the party this file encrypts
    // against), so its frames are validated before they are dereferenced.
    const isPeerId = (v: unknown): v is string => typeof v === "string" && v.length > 0;

    switch (msg.type) {
      case "peers": {
        if (!Array.isArray(msg.peerIds)) return;
        const peerIds: string[] = msg.peerIds.filter(isPeerId);
        console.log(`[WS] peers topic=${topicShort} count=${peerIds.length} ids=[${peerIds.map((id) => id.slice(0, 8)).join(", ")}]`);
        // Hold new connections briefly while a TURN mint is in flight, so the
        // first RTCPeerConnections are built relay-capable.
        await this.turn.credentialsSettled();
        for (const peerId of peerIds) {
          await this._handlePeerJoin(peerId);
        }
        break;
      }
      case "peer-join":
        if (!isPeerId(msg.peerId)) return;
        console.log(`[WS] peer-join topic=${topicShort} peer=${msg.peerId.slice(0, 8)}`);
        await this.turn.credentialsSettled();
        await this._handlePeerJoin(msg.peerId);
        break;
      case "peer-left":
        if (!isPeerId(msg.peerId)) return;
        console.log(`[WS] peer-left topic=${topicShort} peer=${msg.peerId.slice(0, 8)}`);
        this._handlePeerLeft(msg.peerId);
        break;
      case "signal": {
        if (!isPeerId(msg.from) || typeof msg.data !== "string") return;
        const decrypted = await decrypt(this.encKey, msg.data);
        if (decrypted === null) {
          console.error(`[WebRTC] signal decryption failed from=${msg.from.slice(0, 8)}`);
          return;
        }
        // The plaintext is peer-controlled: a room member can encrypt garbage.
        let data: unknown;
        try {
          data = JSON.parse(decrypted);
        } catch {
          console.error(`[WebRTC] signal payload is not JSON from=${msg.from.slice(0, 8)}`);
          return;
        }
        if (typeof data !== "object" || data === null) return;
        await this._handleSignal(msg.from, data);
        break;
      }
      case "relay": {
        if (!isPeerId(msg.from) || typeof msg.data !== "string") return;
        const decrypted = await decrypt(this.encKey, msg.data);
        if (decrypted === null) {
          console.error(`[WebRTC] relay decryption failed from=${msg.from.slice(0, 8)}`);
          return;
        }
        let bytes: Uint8Array;
        try {
          bytes = base64ToUint8(decrypted);
        } catch {
          console.error(`[WebRTC] relay payload is not base64 from=${msg.from.slice(0, 8)}`);
          return;
        }
        this._handleRelayMessage(msg.from, bytes);
        break;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Peer connection management (same logic as before)
  // ---------------------------------------------------------------------------

  private configurePeer(remotePeerId: string, peer: WebRtcPeer): void {
    const pc = peer.pc;
    const rShort = remotePeerId.slice(0, 8);

    pc.onicecandidate = (e) => {
      const candidate = e.candidate ? e.candidate.toJSON() : null;
      void this.sendSignal(remotePeerId, { type: "ice", candidate }).catch(
        (err) => console.error(`[WebRTC] failed to send ice remote=${rShort}`, err),
      );
    };

    pc.onicecandidateerror = (e) => {
      console.warn(
        `[WebRTC] ICE candidate error remote=${rShort} code=${e.errorCode} url=${e.url || "(unknown)"} detail=${e.errorText || "(none)"}`,
      );
    };

    pc.onconnectionstatechange = () => {
      console.log(`[WebRTC] connectionState=${pc.connectionState} remote=${rShort}`);
      if (this.peers.get(remotePeerId) !== peer) return;
      if (pc.connectionState === "failed") {
        this._promoteToRelay(remotePeerId);
      } else if (pc.connectionState === "connected" && peer.isReady()) {
        this.markPeerConnected(remotePeerId, peer);
      } else if (pc.connectionState === "closed") {
        this._removePeer(remotePeerId);
      }
    };

    pc.oniceconnectionstatechange = () => {
      console.log(`[WebRTC] iceConnectionState=${pc.iceConnectionState} remote=${rShort}`);
      if (this.peers.get(remotePeerId) !== peer) return;
      if (pc.iceConnectionState === "failed") {
        this._promoteToRelay(remotePeerId);
      } else if (pc.iceConnectionState === "disconnected" && peer.hasOpened()) {
        this.scheduleIceRecovery(remotePeerId, peer);
      } else if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
        this.clearDisconnectTimer(remotePeerId);
        if (peer.isReady()) this.markPeerConnected(remotePeerId, peer);
      }
    };
  }

  private markPeerConnected(remotePeerId: string, peer: WebRtcPeer): void {
    if (this.peers.get(remotePeerId) !== peer) return;
    this.clearConnectionDeadline(remotePeerId);
    this.clearDisconnectTimer(remotePeerId);
    this.restartAttempted.delete(remotePeerId);
    // Direct works with this peer after all; let the next attempt start there.
    this.directFailedAt.delete(remotePeerId);
  }

  private handleDataChannelClose(remotePeerId: string, peer: WebRtcPeer): void {
    if (this.peers.get(remotePeerId) !== peer) return;
    console.warn(`[WebRTC] datachannel closed remote=${remotePeerId.slice(0, 8)}`);
    this._removePeer(remotePeerId, peer);
  }

  private startConnectionDeadline(remotePeerId: string, peer: WebRtcPeer, timeoutMs: number): void {
    this.clearConnectionDeadline(remotePeerId);
    if (peer.pc.connectionState === "connected" && peer.isReady()) return;

    const timer = setTimeout(() => {
      this.connectionDeadlines.delete(remotePeerId);
      if (this.peers.get(remotePeerId) !== peer) return;
      if (peer.pc.connectionState === "connected" && peer.isReady()) return;
      console.warn(`[WebRTC] direct connection timed out remote=${remotePeerId.slice(0, 8)} after=${timeoutMs}ms`);
      this._promoteToRelay(remotePeerId);
    }, timeoutMs);
    this.connectionDeadlines.set(remotePeerId, timer);
  }

  private clearConnectionDeadline(remotePeerId: string): void {
    const timer = this.connectionDeadlines.get(remotePeerId);
    if (timer) clearTimeout(timer);
    this.connectionDeadlines.delete(remotePeerId);
  }

  private clearDisconnectTimer(remotePeerId: string): void {
    const timer = this.disconnectTimers.get(remotePeerId);
    if (timer) clearTimeout(timer);
    this.disconnectTimers.delete(remotePeerId);
  }

  private scheduleIceRecovery(remotePeerId: string, peer: WebRtcPeer): void {
    if (this.disconnectTimers.has(remotePeerId)) return;
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(remotePeerId);
      if (this.peers.get(remotePeerId) !== peer || peer.pc.iceConnectionState !== "disconnected") return;

      // Only the deterministic offerer restarts ICE, preventing offer glare.
      if (this.localPeerId > remotePeerId && !this.restartAttempted.has(remotePeerId)) {
        this.restartAttempted.add(remotePeerId);
        void this.restartIce(remotePeerId, peer);
      } else {
        this.startConnectionDeadline(remotePeerId, peer, ICE_RESTART_TIMEOUT_MS);
      }
    }, DISCONNECTED_GRACE_MS);
    this.disconnectTimers.set(remotePeerId, timer);
  }

  private async restartIce(remotePeerId: string, peer: WebRtcPeer): Promise<void> {
    if (this.peers.get(remotePeerId) !== peer) return;
    try {
      peer.pc.restartIce();
      const offer = await peer.pc.createOffer({ iceRestart: true });
      await peer.pc.setLocalDescription(offer);
      await this.sendSignal(remotePeerId, { type: "offer", sdp: offer });
      console.log(`[WebRTC] ICE restart sent remote=${remotePeerId.slice(0, 8)}`);
      this.startConnectionDeadline(remotePeerId, peer, ICE_RESTART_TIMEOUT_MS);
    } catch (e) {
      console.error(`[WebRTC] ICE restart failed remote=${remotePeerId.slice(0, 8)}`, e);
      this._promoteToRelay(remotePeerId);
    }
  }

  private recentlyFailedDirect(remotePeerId: string): boolean {
    const failedAt = this.directFailedAt.get(remotePeerId);
    if (failedAt === undefined) return false;
    if (Date.now() - failedAt < DIRECT_RETRY_AFTER_MS) return true;
    this.directFailedAt.delete(remotePeerId);
    return false;
  }

  private queueIce(remotePeerId: string, candidate: RTCIceCandidateInit | null): void {
    const queued = this.pendingIce.get(remotePeerId) ?? [];
    if (queued.length < 64) queued.push(candidate);
    this.pendingIce.set(remotePeerId, queued);
  }

  private async flushPendingIce(remotePeerId: string, peer: WebRtcPeer): Promise<void> {
    const queued = this.pendingIce.get(remotePeerId);
    if (!queued) return;
    this.pendingIce.delete(remotePeerId);
    for (const candidate of queued) {
      try {
        await peer.pc.addIceCandidate(candidate ? new RTCIceCandidate(candidate) : null);
      } catch (e) {
        console.warn(`[WebRTC] dropped stale ICE candidate from=${remotePeerId.slice(0, 8)}`, e);
      }
    }
  }

  async _handlePeerJoin(remotePeerId: string) {
    // The room can name us back: a reconnect under the same peerId leaves the
    // old socket briefly alive, and the server lists it as a peer. Connecting
    // to ourselves wedges a peer slot forever — `isInitiator` is false for
    // equal ids, so the responder branch would wait for a channel nobody opens.
    if (remotePeerId === this.localPeerId) return;
    // Back in the room: a connection we kept through its absence is reachable
    // by relay again, so it no longer needs the departed special case.
    this.departedFromRoom.delete(remotePeerId);
    if (this.peers.has(remotePeerId)) return;

    const rShort = remotePeerId.slice(0, 8);
    const topicShort = this.topicHex.slice(0, 8);

    // No direct transport on this host at all — the relay is the only pipe.
    if (this.relayOnly) {
      this._promoteToRelay(remotePeerId);
      return;
    }

    // ICE already failed here recently — go straight to the relay rather than
    // spend another INITIAL_CONNECTION_TIMEOUT_MS proving it again.
    if (this.recentlyFailedDirect(remotePeerId)) {
      console.log(`[WebRTC] skipping direct attempt remote=${rShort} topic=${topicShort} — ICE failed recently`);
      this._promoteToRelay(remotePeerId);
      return;
    }

    const pc = new RTCPeerConnection(this.getRtcConfig());
    const peer = new WebRtcPeer(remotePeerId, pc);
    this.peers.set(remotePeerId, peer);
    this.configurePeer(remotePeerId, peer);

    // Deterministic: higher ID creates the offer (prevents duplicate connections)
    const isInitiator = this.localPeerId > remotePeerId;
    console.log(`[WebRTC] new peer remote=${rShort} topic=${topicShort} role=${isInitiator ? "initiator" : "responder"}`);

    if (isInitiator) {
      const dc = pc.createDataChannel("data", { ordered: true });
      peer._setDataChannel(
        dc,
        () => {
          console.log(`[WebRTC] datachannel opened remote=${rShort}`);
          this.markPeerConnected(remotePeerId, peer);
          for (const cb of this.joinListeners) cb(peer);
        },
        () => this.handleDataChannelClose(remotePeerId, peer),
      );

      // A peer-left (or suspend) arriving while these await can close `pc`, and
      // both calls then reject. Drop the half-built peer rather than leave it
      // in the map with no offer ever sent.
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        console.log(`[WebRTC] sent offer remote=${rShort}`);
        await this.sendSignal(remotePeerId, { type: "offer", sdp: offer });
        this.startConnectionDeadline(remotePeerId, peer, INITIAL_CONNECTION_TIMEOUT_MS);
      } catch (e) {
        console.error(`[WebRTC] offer failed remote=${rShort}`, e);
        this._removePeer(remotePeerId, peer);
      }
    } else {
      pc.ondatachannel = (e) => {
        peer._setDataChannel(
          e.channel,
          () => {
            console.log(`[WebRTC] datachannel opened remote=${rShort}`);
            this.markPeerConnected(remotePeerId, peer);
            for (const cb of this.joinListeners) cb(peer);
          },
          () => this.handleDataChannelClose(remotePeerId, peer),
        );
      };
    }
  }

  /** Called when we receive signaling data from a remote peer */
  async _handleSignal(from: string, data: any) {
    const fShort = from.slice(0, 8);
    console.log(`[WebRTC] signal recv type=${data.type} from=${fShort}`);

    let peer = this.peers.get(from);

    // Ignore signaling for peers that already fell back to relay
    if (peer instanceof RelayPeer) return;

    // A relay-only host has no answer to give: an offer that arrives before
    // the room's peer-join still has to produce a RelayPeer, and its SDP and
    // candidates are dropped. `relay-start` needs no reply — the sender is
    // already relaying.
    if (this.relayOnly) {
      if (!peer) this._promoteToRelay(from, data.type !== "relay-start");
      return;
    }

    if (data.type === "offer") {
      // Ignore renegotiation offers on an already-connected peer — these are
      // spurious retries caused by duplicate peer-join events on the initiator side.
      // Exception: if ICE is unhealthy, accept the offer as a restart on the
      // existing connection so its DataChannel can recover in place.
      if (peer instanceof WebRtcPeer && peer.pc.connectionState === "connected") {
        const iceHealthy =
          peer.pc.iceConnectionState === "connected" ||
          peer.pc.iceConnectionState === "completed";
        if (iceHealthy) {
          console.warn(`[WebRTC] ignoring renegotiation offer from ${fShort} (already connected)`);
          return;
        }
        console.log(`[WebRTC] stale connection to ${fShort} (ice=${peer.pc.iceConnectionState}) — accepting reconnect offer`);
      }

      if (!peer) {
        const pc = new RTCPeerConnection(this.getRtcConfig());
        peer = new WebRtcPeer(from, pc);
        this.peers.set(from, peer);
        this.configurePeer(from, peer);

        pc.ondatachannel = (e) => {
          (peer as WebRtcPeer)._setDataChannel(
            e.channel,
            () => {
              this.markPeerConnected(from, peer as WebRtcPeer);
              for (const cb of this.joinListeners) cb(peer!);
            },
            () => this.handleDataChannelClose(from, peer as WebRtcPeer),
          );
        };
      }

      // Everything below is driven by a remote peer's SDP. Malformed or
      // out-of-state descriptions reject; without a catch the rejection escapes
      // the message queue and the half-built peer is stranded in the map.
      try {
        const rtcPeer = peer as WebRtcPeer;
        await rtcPeer.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        await this.flushPendingIce(from, rtcPeer);
        const answer = await rtcPeer.pc.createAnswer();
        await rtcPeer.pc.setLocalDescription(answer);
        await this.sendSignal(from, { type: "answer", sdp: answer });
        this.startConnectionDeadline(
          from,
          rtcPeer,
          rtcPeer.hasOpened() ? ICE_RESTART_TIMEOUT_MS : INITIAL_CONNECTION_TIMEOUT_MS,
        );
      } catch (e) {
        console.error(`[WebRTC] failed to answer offer from=${fShort}`, e);
        this._removePeer(from, peer);
      }
    } else if (data.type === "answer") {
      if (!peer) return;
      try {
        const rtcPeer = peer as WebRtcPeer;
        await rtcPeer.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        await this.flushPendingIce(from, rtcPeer);
      } catch (e) {
        console.error(`[WebRTC] failed to apply answer from=${fShort}`, e);
      }
    } else if (data.type === "ice") {
      if (data.candidate !== null && (typeof data.candidate !== "object" || !data.candidate)) return;
      const candidate = data.candidate as RTCIceCandidateInit | null;
      if (!peer || !(peer as WebRtcPeer).pc.remoteDescription) {
        this.queueIce(from, candidate);
        return;
      }
      try {
        await (peer as WebRtcPeer).pc.addIceCandidate(candidate ? new RTCIceCandidate(candidate) : null);
      } catch (e) {
        // A restart candidate can overtake its offer; keep it for the next
        // remote description instead of discarding a potentially viable path.
        this.queueIce(from, candidate);
        console.warn(`[WebRTC] deferred ICE candidate from=${fShort}`, e);
      }
    } else if (data.type === "relay-start") {
      this._promoteToRelay(from, false);
    }
  }

  _handlePeerLeft(remotePeerId: string) {
    // The room tracks signaling sockets, not transports. A peer whose
    // DataChannel is already open is still reachable after its signaling socket
    // drops, and it announces itself again when that socket comes back — tearing
    // the connection down here would turn a signaling blip into a full resync.
    // A genuine departure closes the channel too, and that path removes it.
    const peer = this.peers.get(remotePeerId);
    if (peer && this.survivesSignalingLoss(peer)) {
      console.log(`[WebRTC] ${remotePeerId.slice(0, 8)} left the room — keeping the open direct connection`);
      this.departedFromRoom.add(remotePeerId);
      return;
    }
    this._removePeer(remotePeerId);
  }

  /** True for peers whose transport is independent of the signaling socket. */
  private survivesSignalingLoss(peer: WebRtcPeer | RelayPeer): boolean {
    // A relay peer *is* the socket, and a half-built direct peer still needs
    // signaling to finish its handshake. Neither outlives the connection.
    return peer instanceof WebRtcPeer && peer.isReady();
  }

  /**
   * Our signaling socket went away. Close the peers that depended on it and
   * leave the ones that do not — see {@link survivesSignalingLoss}.
   */
  private _dropSignalingDependentPeers() {
    for (const [remotePeerId, peer] of [...this.peers]) {
      if (this.survivesSignalingLoss(peer)) continue;
      this.clearConnectionDeadline(remotePeerId);
      this.clearDisconnectTimer(remotePeerId);
      this.restartAttempted.delete(remotePeerId);
      this.departedFromRoom.delete(remotePeerId);
      this.peers.delete(remotePeerId);
      peer.close();
    }
    // Scratch state for in-flight signaling exchanges; meaningless once the
    // socket that was carrying them is gone.
    this.pendingIce.clear();
    this.signalQueues.clear();
  }

  /** ICE failed — swap to relay transport, transparent to the Replicator */
  private _promoteToRelay(remotePeerId: string, notifyRemote = true) {
    const existing = this.peers.get(remotePeerId);
    if (existing instanceof RelayPeer) return;

    // A peer that already left the room cannot be relayed to — the server has
    // no socket to forward through. Its direct connection outlived the room
    // membership and has now failed too, so it is simply gone.
    if (this.departedFromRoom.has(remotePeerId)) {
      console.log(`[WebRTC] ${remotePeerId.slice(0, 8)} lost its direct connection after leaving the room — dropping`);
      this._removePeer(remotePeerId);
      return;
    }

    this.clearConnectionDeadline(remotePeerId);
    this.clearDisconnectTimer(remotePeerId);
    this.restartAttempted.delete(remotePeerId);
    this.pendingIce.delete(remotePeerId);
    this.signalQueues.delete(remotePeerId);
    // Stamped once per window, not on every promotion: `_handlePeerJoin` comes
    // straight here *because* of a recent failure, and re-stamping on that path
    // would push the retry deadline out on each reconnect — a peer rejoining
    // more often than DIRECT_RETRY_AFTER_MS would never be tried directly
    // again, however long ago the network recovered. An expired stamp is
    // cleared by the check itself, so a genuinely new failure restarts the clock.
    if (!this.recentlyFailedDirect(remotePeerId)) {
      this.directFailedAt.set(remotePeerId, Date.now());
    }

    if (notifyRemote) {
      void this.sendSignal(remotePeerId, { type: "relay-start" }).catch((e) => {
        console.error(`[WebRTC] failed to signal relay fallback remote=${remotePeerId.slice(0, 8)}`, e);
      });
    }

    // Remove from the map before closing so stale connection callbacks no-op.
    this.peers.delete(remotePeerId);
    existing?.close();

    // Create a relay peer that sends through the CF WebSocket (encrypted)
    const relayPeer = new RelayPeer(remotePeerId, (target, data) =>
      this.sendRelay(target, data),
    );
    this.peers.set(remotePeerId, relayPeer);

    console.log(
      this.relayOnly
        ? `[WebRTC] relay-only host — connecting to ${remotePeerId.slice(0, 8)}… through the relay`
        : `[WebRTC] direct transport unavailable for ${remotePeerId.slice(0, 8)}… — falling back to relay`,
    );

    // Fire join listeners so the Replicator sees a new (relay) peer
    for (const cb of this.joinListeners) cb(relayPeer);
  }

  /** Route an incoming relay message to the right RelayPeer */
  _handleRelayMessage(from: string, data: Uint8Array) {
    let peer = this.peers.get(from);

    // The remote side detected ICE failure before us and started relaying —
    // promote our side too so the message isn't dropped
    if (peer && !(peer instanceof RelayPeer)) {
      this._promoteToRelay(from, false);
      peer = this.peers.get(from);
    }

    if (peer instanceof RelayPeer) {
      peer._receiveRelay(data);
    }
  }

  private _removePeer(remotePeerId: string, expected?: WebRtcPeer | RelayPeer) {
    const peer = this.peers.get(remotePeerId);
    if (expected && peer && peer !== expected) return;
    this.clearConnectionDeadline(remotePeerId);
    this.clearDisconnectTimer(remotePeerId);
    this.restartAttempted.delete(remotePeerId);
    this.pendingIce.delete(remotePeerId);
    this.signalQueues.delete(remotePeerId);
    this.departedFromRoom.delete(remotePeerId);
    if (!peer) return;
    this.peers.delete(remotePeerId);
    peer.close();
    for (const cb of this.leaveListeners) cb(remotePeerId);
  }

  // ---------------------------------------------------------------------------
  // NetworkTopic interface
  // ---------------------------------------------------------------------------

  onPeerJoin(cb: (peer: NetworkPeer) => void): () => void {
    this.joinListeners.add(cb);
    return () => { this.joinListeners.delete(cb); };
  }

  onPeerLeave(cb: (publicKey: string) => void): () => void {
    this.leaveListeners.add(cb);
    return () => { this.leaveListeners.delete(cb); };
  }

  getPeers(): NetworkPeer[] {
    return Array.from(this.peers.values());
  }

  /** Total bytes still queued across this topic's peer send buffers. */
  bufferedAmount(): number {
    let total = 0;
    for (const peer of this.peers.values()) {
      total += peer.bufferedAmount();
    }
    return total;
  }

  /**
   * Suspend the topic for app backgrounding: close peers and the signaling
   * socket, halt the reconnect backoff, but keep listeners so resume() can
   * rebuild the connection. Unlike destroy(), this is reversible.
   */
  suspend(): void {
    if (this.suspended) return;
    this.suspended = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.clearSocketTimers();
    this._reset();
    this.ws?.close(1000);
    this.ws = null;
  }

  /** Re-open the signaling socket after a suspend(); peers rediscover via CF. */
  async resume(): Promise<void> {
    if (!this.suspended) return;
    this.suspended = false;
    this.reconnectAttempt = 0;
    // Backgrounding usually means the network moved (Wi-Fi ↔ cellular), so the
    // last verdict on direct connectivity no longer applies.
    this.directFailedAt.clear();
    await this.ensureWs();
  }

  /**
   * Tear down peer connections but keep listeners intact.
   * Used on WebSocket reconnect — peers will re-establish, listeners must survive.
   */
  _reset() {
    for (const peer of this.peers.values()) {
      peer.close();
    }
    this.peers.clear();
    for (const timer of this.connectionDeadlines.values()) clearTimeout(timer);
    for (const timer of this.disconnectTimers.values()) clearTimeout(timer);
    this.connectionDeadlines.clear();
    this.disconnectTimers.clear();
    this.restartAttempted.clear();
    this.pendingIce.clear();
    this.signalQueues.clear();
    this.departedFromRoom.clear();
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    this.onDestroyed();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.clearSocketTimers();
    this._reset();
    this.joinListeners.clear();
    this.leaveListeners.clear();
    this.ws?.close();
    this.ws = null;
  }
}

// =============================================================================
// Driver — manages topics, each with its own WebSocket to CF
// =============================================================================

class WebRtcNetworkDriver implements NetworkDriver, TurnCredentialManager {
  private signalUrl: string;
  /** See {@link WebRtcDriverOptions.relayOnly}. */
  private relayOnly: boolean;
  private localPeerId: string = "";
  private topics = new Map<string, WebRtcTopic>();
  private topicKeys = new Map<string, Uint8Array>();
  private rtcConfig: RTCConfiguration = STUN_ONLY_CONFIG;
  private hasTurnCredentials = false;
  private credentialsFetchedAt = 0;
  private credentialsFailedAt = 0;
  private turnRequest: {
    settled: Promise<void>;
    resolve: () => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private refreshTimer: ReturnType<typeof setInterval> | null = null;

  constructor(signalUrl: string, options: WebRtcDriverOptions = {}) {
    this.signalUrl = signalUrl;
    this.relayOnly = options.relayOnly ?? false;
  }

  /**
   * The ICE configuration a new RTCPeerConnection should use. Topics call this
   * per connection rather than capturing the config, so a topic that outlives a
   * credential rotation still builds connections with valid TURN credentials.
   */
  private readonly currentRtcConfig = (): RTCConfiguration => this.rtcConfig;

  setLocalId(id: string): void {
    this.localPeerId = id;
  }

  registerTopicKey(topicHex: string, key: Uint8Array): void {
    this.topicKeys.set(topicHex, key);
  }

  unregisterTopicKey(topicHex: string): void {
    this.topicKeys.delete(topicHex);
  }

  /**
   * Request TURN credentials through `topic`'s signaling socket, unless they
   * are fresh, cooling down after a failure, or already being requested.
   * `force` bypasses the freshness check for the periodic rotation.
   * Returns true when a request went out; the matching turn-response (or the
   * timeout) settles it via handleTurnResponse / finishTurnRequest.
   */
  private startTurnRequest(topic: WebRtcTopic, force: boolean): boolean {
    // TURN exists to rescue a direct connection. A relay-only host builds none,
    // so asking for credentials would only spend the server's mint budget.
    if (this.relayOnly) return false;
    if (this.turnRequest) return false;
    const now = Date.now();
    if (!force && now - this.credentialsFetchedAt < TURN_CREDENTIAL_REFRESH_MS) return false;
    if (now - this.credentialsFailedAt < TURN_CREDENTIAL_RETRY_MS) return false;
    if (!topic.trySendTurnRequest()) return false;

    let resolve!: () => void;
    const settled = new Promise<void>((r) => { resolve = r; });
    const timer = setTimeout(() => {
      // Keep whatever config is held — existing credentials may outlive a
      // failed rotation — and back off before the next attempt.
      this.credentialsFailedAt = Date.now();
      console.warn("[WebRTC] TURN credential request timed out");
      this.finishTurnRequest();
    }, TURN_RESPONSE_TIMEOUT_MS);
    this.turnRequest = { settled, resolve, timer };
    return true;
  }

  private finishTurnRequest(): void {
    const req = this.turnRequest;
    if (!req) return;
    this.turnRequest = null;
    clearTimeout(req.timer);
    req.resolve();
  }

  socketOpened(topic: WebRtcTopic): void {
    this.startTurnRequest(topic, false);
  }

  handleTurnResponse(msg: unknown): void {
    const frame = msg as { iceServers?: unknown; error?: unknown };
    // The signaling server is untrusted — validate before adopting.
    const iceServers = normalizeIceServers(frame.iceServers);
    if (iceServers) {
      const hasStun = iceServers.some((server) => {
        const urls = typeof server.urls === "string" ? [server.urls] : server.urls;
        return urls.some((url) => url.startsWith("stun:"));
      });
      this.rtcConfig = {
        iceServers: hasStun
          ? iceServers
          : [{ urls: "stun:stun.cloudflare.com:3478" }, ...iceServers],
      };
      this.hasTurnCredentials = true;
      this.credentialsFetchedAt = Date.now();
      this.credentialsFailedAt = 0;
      console.log("[WebRTC] TURN credentials fetched");
    } else {
      // Keep the current config: STUN-only if we never had credentials, the
      // previous (possibly still valid) credentials if a rotation failed.
      this.credentialsFailedAt = Date.now();
      console.warn("[WebRTC] TURN credentials unavailable, using STUN only:", frame.error);
    }
    this.finishTurnRequest();
  }

  credentialsSettled(): Promise<void> {
    if (!this.turnRequest || this.hasTurnCredentials) return Promise.resolve();
    return this.turnRequest.settled;
  }

  /**
   * Rotate TURN credentials for as long as any topic is open. Without this a
   * long-lived topic would keep building peer connections from credentials that
   * expired at their TTL.
   */
  private startCredentialRefresh(): void {
    if (this.relayOnly || this.refreshTimer) return;
    this.refreshTimer = setInterval(() => {
      // Any topic with an open socket can carry the request. If none is open,
      // skip: the next socketOpened() refreshes by staleness.
      for (const topic of this.topics.values()) {
        if (this.startTurnRequest(topic, true)) break;
      }
    }, TURN_CREDENTIAL_REFRESH_MS);
  }

  async join(topic: Uint8Array): Promise<NetworkTopic> {
    const hex = Array.from(topic).map((b) => b.toString(16).padStart(2, "0")).join("");
    if (this.topics.has(hex)) return this.topics.get(hex)!;

    invariant(this.localPeerId, "NetworkDriver: setLocalId() must be called before join()");

    // Fail closed. Signaling carries SDP, ICE candidates (which leak local
    // addresses), and — on relay fallback — document bytes. Joining without a
    // key would send all of it to the relay in cleartext, so refuse instead.
    const rawKey = this.topicKeys.get(hex);
    invariant(rawKey, `NetworkDriver: registerTopicKey() must be called before join(${hex.slice(0, 8)}…)`);
    const encKey = await deriveAesKey(rawKey, `tasfer-signal:${hex}`);

    // Another join() may have built this topic while the key was derived. Two
    // sockets under one peerId evict each other on the server, over and over.
    const joined = this.topics.get(hex);
    if (joined) return joined;

    // TURN credentials are requested once the topic's socket opens (see
    // socketOpened); `peers` handling gates on the response so first
    // connections are built relay-capable.
    this.startCredentialRefresh();

    const nt: WebRtcTopic = new WebRtcTopic(this.localPeerId, hex, this.signalUrl, encKey, this.currentRtcConfig, this, this.relayOnly, () => {
      // Forget a destroyed topic, or the next join() (the same code tried
      // again, a device linked again) gets one that never reconnects.
      if (this.topics.get(hex) === nt) this.topics.delete(hex);
    });
    this.topics.set(hex, nt);

    // A first connect that fails is not a dead topic: it has already queued its
    // own retry, and its peer listeners fire whenever the socket comes back.
    // Throwing here instead would strand the caller — the pairing session or
    // peer connection it was about to attach never gets built, so the topic
    // reconnects to nobody.
    try {
      await nt.connect();
    } catch (e) {
      console.warn(`[WebRTC] topic=${hex.slice(0, 8)} first connect failed, retrying in background:`, e);
    }
    return nt;
  }

  /**
   * Best-effort wait for every topic's peer send buffers to drain, bounded by
   * `timeoutMs`. Resolves immediately when nothing is queued. Called before
   * pause() on backgrounding so an in-flight sync round can finish sending.
   */
  async flush(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    const buffered = () => {
      let total = 0;
      for (const topic of this.topics.values()) total += topic.bufferedAmount();
      return total;
    };
    while (buffered() > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** Suspend every topic's signaling socket + peers (reversible via resume()). */
  async pause(): Promise<void> {
    for (const topic of this.topics.values()) {
      topic.suspend();
    }
  }

  /** Re-open every topic suspended by pause(). */
  async resume(): Promise<void> {
    for (const topic of this.topics.values()) {
      try {
        await topic.resume();
      } catch (e) {
        console.error("[WebRTC] topic resume failed:", e);
      }
    }
  }

  async destroy(): Promise<void> {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
    this.finishTurnRequest();
    for (const [, topic] of this.topics) {
      await topic.destroy();
    }
    this.topics.clear();
    this.topicKeys.clear();
  }
}

// =============================================================================
// Factory
// =============================================================================

export function createWebRtcNetworkDriver(
  signalUrl: string,
  options?: WebRtcDriverOptions,
): NetworkDriver {
  return new WebRtcNetworkDriver(signalUrl, options);
}
