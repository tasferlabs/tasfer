/**
 * Doc facade tests — headless CRDT document behavior: projections,
 * convergence across delivery orders, version-vector dedup, update events,
 * and persistence round-trips. Ops are fabricated with `createSyncEngine`
 * (the same way the convergence fuzz does), so no canvas/editor is needed.
 */

import { createDoc, type DocUpdate, PERSISTED_DOC_VERSION } from "./doc";
import { loadPage } from "./serlization/loadPage";
import { serializeToMarkdown } from "./serlization/serializer";
import type { Operation } from "./state-types";
import { generateKeyBetween } from "./sync/fractional-index";
import { rebuildState } from "./sync/reducer";
import { createCRDTbinding, createSyncEngine, serializeVV } from "./sync/sync";
import { InvariantError } from "@shared/invariant";
import { describe, expect, it } from "vitest";

/**
 * Fabricate op batches from a simulated peer: one paragraph per text, each
 * batch = [block_insert, text_insert]. Batches must be delivered in order
 * per peer (the log's per-origin ordering invariant), but may interleave
 * freely across peers.
 */
function makePeerBatches(peerId: string, texts: string[]): Operation[][] {
  const binding = createCRDTbinding("page-1", peerId);
  const engine = createSyncEngine(binding);
  const batches: Operation[][] = [];
  let orderKey: string | null = null;
  for (const text of texts) {
    orderKey = generateKeyBetween(orderKey, null);
    const blockInsert = engine.createBlockInsert(orderKey, "paragraph");
    engine.emit([blockInsert]);
    const textInsert = engine.insertText(blockInsert.blockId, 0, text);
    engine.emit([textInsert]);
    batches.push([blockInsert, textInsert]);
  }
  return batches;
}

describe("createDoc", () => {
  it("projects markdown of its initial content", () => {
    const md = "# Title\n\nHello **bold** world.";
    const doc = createDoc({ markdown: md });
    expect(doc.getMarkdown()).toBe(serializeToMarkdown(loadPage(md).blocks));
    expect(doc.getMarkdown()).toContain("# Title");
  });

  it("creates an empty editable doc by default", () => {
    const doc = createDoc();
    expect(doc.getRawBlocks().length).toBeGreaterThan(0);
    expect(doc.getMarkdown().trim()).toBe("");
  });

  it("ops-only init starts truly empty (no starter paragraph)", () => {
    const doc = createDoc({ pageId: "page-1", ops: [] });
    expect(doc.getRawBlocks()).toHaveLength(0);
  });

  it("converges regardless of cross-peer delivery order, and dedupes", () => {
    const a = makePeerBatches("p-aaa", ["alpha", "beta"]);
    const b = makePeerBatches("p-bbb", ["gamma"]);

    const doc1 = createDoc({ pageId: "page-1", ops: [] });
    const doc2 = createDoc({ pageId: "page-1", ops: [] });

    for (const batch of [a[0], a[1], b[0]]) doc1.applyUpdate(batch);
    for (const batch of [b[0], a[0], a[1]]) doc2.applyUpdate(batch);

    expect(doc1.getMarkdown()).toBe(doc2.getMarkdown());
    for (const text of ["alpha", "beta", "gamma"]) {
      expect(doc1.getMarkdown()).toContain(text);
    }
    expect(doc1.getOperations()).toHaveLength(6);

    // Re-delivering a known batch changes nothing.
    const before = doc1.getMarkdown();
    doc1.applyUpdate(a[0]);
    expect(doc1.getMarkdown()).toBe(before);
    expect(doc1.getOperations()).toHaveLength(6);
  });

  it("applies an edit that arrives after newer ones from the same author", () => {
    // A live edit lost on the way and fetched again later: the doc has already
    // seen higher counters from this author, but it does not hold this edit.
    const [first, lost, later] = makePeerBatches("p-aaa", [
      "alpha",
      "beta",
      "gamma",
    ]);

    const inOrder = createDoc({ pageId: "page-1", ops: [] });
    for (const batch of [first, lost, later]) inOrder.applyUpdate(batch);

    const repaired = createDoc({ pageId: "page-1", ops: [] });
    repaired.applyUpdate(first);
    repaired.applyUpdate(later);
    expect(repaired.getMarkdown()).not.toContain("beta");
    const events: DocUpdate[] = [];
    repaired.on("update", (u) => events.push(u));

    // The repair resends the author's edits in full; only the lost ones are new.
    repaired.applyUpdate([...first, ...lost, ...later]);

    expect(events).toHaveLength(1);
    expect(events[0].ops.map((op) => op.id)).toEqual(lost.map((op) => op.id));
    expect(repaired.getMarkdown()).toBe(inOrder.getMarkdown());
    expect(repaired.getOperations()).toEqual(inOrder.getOperations());

    // And it is still only applied once.
    repaired.applyUpdate(lost);
    expect(events).toHaveLength(1);
  });

  it("emits update events with fresh ops and the given origin", () => {
    const batches = makePeerBatches("p-ccc", ["hello", "again"]);
    const doc = createDoc({ pageId: "page-1", ops: [] });
    const events: DocUpdate[] = [];
    const off = doc.on("update", (u) => events.push(u));

    doc.applyUpdate(batches[0], "provider-1");
    expect(events).toHaveLength(1);
    expect(events[0].origin).toBe("provider-1");
    expect(events[0].local).toBe(false);
    expect(events[0].ops).toHaveLength(2);

    // Fully-known batch → no event at all.
    doc.applyUpdate(batches[0], "provider-1");
    expect(events).toHaveLength(1);

    off();
    doc.applyUpdate(batches[1]);
    expect(events).toHaveLength(1);
  });

  it("notifies listeners of locally ingested ops with local origin", () => {
    const doc = createDoc({ pageId: "page-1", ops: [] });
    const [batch] = makePeerBatches("p-ddd", ["local edit"]);
    const events: DocUpdate[] = [];
    doc.on("update", (u) => events.push(u));

    const origin = { editor: true };
    doc._ingestLocal(batch, origin);

    expect(events).toHaveLength(1);
    expect(events[0].local).toBe(true);
    expect(events[0].origin).toBe(origin);
    expect(doc.getMarkdown()).toContain("local edit");
  });

  it("recovers structured content stamped before its host block", () => {
    const pageId = "page-attachment";
    const blockId = "p-attachment:1";
    const contentId = "p-attachment:2";
    const contentInit: Operation = {
      op: "content_edit",
      id: "p-attachment:3",
      clock: { counter: 1, peerId: "p-attachment" },
      pageId,
      blockId,
      contentId,
      edit: {
        kind: "document_init",
        document: {
          version: 1,
          kind: "math",
          rootId: contentId,
          nodes: {
            [contentId]: {
              id: contentId,
              type: "root",
              placement: { parentId: null, slot: "", orderKey: "" },
              attrs: {},
              textFields: {},
            },
          },
        },
      },
    };
    const blockInsert: Operation = {
      op: "block_insert",
      id: "p-attachment:4",
      clock: { counter: 2, peerId: "p-attachment" },
      pageId,
      orderKey: "a0",
      blockId,
      blockType: "paragraph",
    };
    const doc = createDoc({ pageId, ops: [] });

    // Persisted/transport batches may split at this boundary. The first edit
    // stays in the log even though its host does not exist yet.
    doc.applyUpdate([contentInit], "wire");
    doc.applyUpdate([blockInsert], "wire");

    expect(doc.getRawBlocks()[0]?.structuredContent?.[contentId]?.rootId).toBe(
      contentId,
    );
    expect(doc.getRawBlocks()).toEqual(
      rebuildState(pageId, doc.getOperations()).blocks,
    );

    const localDoc = createDoc({ pageId, ops: [] });
    localDoc._ingestLocal([contentInit, blockInsert], "editor");
    expect(
      localDoc.getRawBlocks()[0]?.structuredContent?.[contentId]?.rootId,
    ).toBe(contentId);
  });

  it("keeps a local op listed after one minted later than it", () => {
    // The shape a paste emitted: the attachment is minted before the anchor
    // text that carries it, but listed after it. The version vector is max-only
    // per peer, so judging each op against the vector the previous op advanced
    // skipped the attachment — it reached the log but never the doc's state.
    const pageId = "page-order";
    const peer = "p-order";
    const blockId = `${peer}:1`;
    const contentId = `${peer}:3`;
    const blockInsert: Operation = {
      op: "block_insert",
      id: `${peer}:2`,
      clock: { counter: 1, peerId: peer },
      pageId,
      orderKey: "a0",
      blockId,
      blockType: "paragraph",
    };
    const contentInit: Operation = {
      op: "content_edit",
      id: `${peer}:4`,
      clock: { counter: 2, peerId: peer },
      pageId,
      blockId,
      contentId,
      edit: {
        kind: "document_init",
        document: {
          version: 1,
          kind: "math",
          rootId: contentId,
          nodes: {
            [contentId]: {
              id: contentId,
              type: "root",
              placement: { parentId: null, slot: "", orderKey: "" },
              attrs: {},
              textFields: {},
            },
          },
        },
      },
    };
    const textInsert: Operation = {
      op: "text_insert",
      id: `${peer}:6`,
      clock: { counter: 3, peerId: peer },
      pageId,
      blockId,
      afterCharId: null,
      charRuns: [{ peerId: peer, startCounter: 5, text: "￼" }],
    };
    const markSet: Operation = {
      op: "mark_set",
      id: `${peer}:7`,
      clock: { counter: 4, peerId: peer },
      pageId,
      blockId,
      charIds: [`${peer}:5`],
      format: { type: "math", attrs: { contentId } },
      value: true,
    };
    const doc = createDoc({ pageId, ops: [] });
    doc._ingestLocal([blockInsert], "editor");
    doc._ingestLocal([textInsert, contentInit, markSet], "editor");

    expect(doc.getOperations()).toHaveLength(4);
    expect(doc.getRawBlocks()[0]?.structuredContent?.[contentId]).toBeDefined();
    expect(doc.getRawBlocks()).toEqual(
      rebuildState(pageId, doc.getOperations()).blocks,
    );
  });

  it("round-trips through encodeState / createDoc(bytes)", () => {
    const [batch] = makePeerBatches("p-eee", ["persisted"]);
    const original = createDoc({ pageId: "page-9", ops: [] });
    original.applyUpdate(batch);

    const restored = createDoc(original.encodeState());
    expect(restored.pageId).toBe("page-9");
    expect(restored.getMarkdown()).toBe(original.getMarkdown());
    expect(serializeVV(restored.getVersionVector())).toEqual(
      serializeVV(original.getVersionVector()),
    );
    expect(restored.getOperations()).toHaveLength(2);

    // Ops already reflected in the restored state are recognized as known.
    const events: DocUpdate[] = [];
    restored.on("update", (u) => events.push(u));
    restored.applyUpdate(batch);
    expect(events).toHaveLength(0);
  });

  it("rejects a persisted blob from a newer format version", () => {
    // Simulate bytes written by a future app version (envelope bumped to v2).
    const future = new TextEncoder().encode(
      JSON.stringify({
        v: 2,
        pageId: "p",
        clock: 0,
        vv: {},
        blocks: [],
        ops: [],
      }),
    );
    expect(() => createDoc(future)).toThrow(InvariantError);
    // The message names the offending version and the one this build reads.
    expect(() => createDoc(future)).toThrow(
      `unsupported format version 2 (this build reads v${PERSISTED_DOC_VERSION})`,
    );
    // A missing/malformed version field is reported as such, not a crash.
    const malformed = new TextEncoder().encode(JSON.stringify({ pageId: "p" }));
    expect(() => createDoc(malformed)).toThrow(InvariantError);
    expect(() => createDoc(malformed)).toThrow(
      "missing or malformed version field",
    );
  });

  it("converges on a cross-origin dependent insert delivered out of order", () => {
    // Peer A creates a block and types "AAA". Peer B (having seen A's ops)
    // appends "BBB" into the SAME block — so B's text_insert references one of
    // A's character ids as its anchor. A transport may deliver B's batch
    // before A's (cross-origin order isn't guaranteed). A naive incremental
    // fold drops B's insert (its anchor doesn't exist yet) and never recovers;
    // the doc must match the canonical rebuild from its full op log.
    const bindingA = createCRDTbinding("page-1", "p-aaaa");
    const engineA = createSyncEngine(bindingA);
    const blockInsert = engineA.createBlockInsert("a0", "paragraph");
    engineA.emit([blockInsert]);
    const insertA = engineA.insertText(blockInsert.blockId, 0, "AAA");
    engineA.emit([insertA]);
    const opsA = [blockInsert, insertA];

    const bindingB = createCRDTbinding("page-1", "p-bbbb");
    const engineB = createSyncEngine(bindingB);
    engineB.apply(opsA); // B sees A's block + chars first…
    const insertB = engineB.insertText(blockInsert.blockId, 3, "BBB"); // …then appends
    engineB.emit([insertB]);
    const opsB = [insertB];

    const doc = createDoc({ pageId: "page-1", ops: [] });
    doc.applyUpdate(opsB, "wire"); // dependent insert arrives BEFORE its anchor
    doc.applyUpdate(opsA, "wire");

    const canonical = serializeToMarkdown(
      rebuildState("page-1", doc.getOperations()).blocks,
    );
    expect(doc.getMarkdown()).toBe(canonical);
    expect(doc.getMarkdown()).toContain("AAABBB");
  });

  it("two docs cross-wired like a transport converge without echo loops", () => {
    // The pattern the docs prescribe for providers: forward updates you didn't
    // cause, tag inbound applies with yourself as origin. The origin guard
    // plus version-vector dedup must terminate (no infinite ping-pong).
    const doc1 = createDoc({ pageId: "page-1", ops: [] });
    const doc2 = createDoc({ pageId: "page-1", ops: [] });

    const wire1to2 = "wire:1→2";
    const wire2to1 = "wire:2→1";
    let forwarded = 0;
    doc1.on("update", (u) => {
      if (u.origin !== wire2to1) {
        forwarded++;
        doc2.applyUpdate(u.ops, wire1to2);
      }
    });
    doc2.on("update", (u) => {
      if (u.origin !== wire1to2) {
        forwarded++;
        doc1.applyUpdate(u.ops, wire2to1);
      }
    });

    // Each side ingests "local" edits from its own peer.
    const [fromPeerX] = makePeerBatches("p-xxx", ["from doc one"]);
    const [fromPeerY] = makePeerBatches("p-yyy", ["from doc two"]);
    doc1._ingestLocal(fromPeerX, "editor-1");
    doc2._ingestLocal(fromPeerY, "editor-2");

    expect(doc1.getMarkdown()).toBe(doc2.getMarkdown());
    expect(doc1.getMarkdown()).toContain("from doc one");
    expect(doc1.getMarkdown()).toContain("from doc two");
    // one forward per local batch, per direction — no echo amplification
    expect(forwarded).toBe(2);
  });

  it("initializes from snapshot blocks plus tail ops", () => {
    const binding = createCRDTbinding("page-1", "p-fff");
    const engine = createSyncEngine(binding);
    const blockInsert = engine.createBlockInsert("a0", "paragraph");
    engine.emit([blockInsert]);
    const textInsert = engine.insertText(blockInsert.blockId, 0, "snapshotted");
    engine.emit([textInsert]);

    const base = createDoc({
      pageId: "page-1",
      ops: [blockInsert, textInsert],
    });
    const snapshotBlocks = structuredClone(base.getRawBlocks());

    // An op produced after the snapshot was taken.
    const tail = engine.insertText(
      blockInsert.blockId,
      "snapshotted".length,
      "!",
    );
    engine.emit([tail]);

    const doc = createDoc({
      pageId: "page-1",
      blocks: snapshotBlocks,
      ops: [tail],
    });
    expect(doc.getMarkdown()).toContain("snapshotted!");
    expect(doc.getOperations()).toHaveLength(1);
  });

  it("load() registers persisted ops without emitting or changing content", () => {
    // The async "snapshot + persisted ops" shape the app uses: a doc is created
    // from persisted snapshot blocks, then the op log that produced those blocks
    // is loaded afterwards to catch the version vector / clock up to the blocks.
    const binding = createCRDTbinding("page-1", "p-load");
    const engine = createSyncEngine(binding);
    const blockInsert = engine.createBlockInsert("a0", "paragraph");
    engine.emit([blockInsert]);
    const textInsert = engine.insertText(
      blockInsert.blockId,
      0,
      "persisted body",
    );
    engine.emit([textInsert]);
    const ops = [blockInsert, textInsert];

    // Canonical fold of those ops == the "snapshot" the app would have persisted.
    const folded = createDoc({ pageId: "page-1", ops });
    const snapshotBlocks = structuredClone(folded.getRawBlocks());

    // Seed a fresh doc from the snapshot (empty log/VV), then load the ops.
    const doc = createDoc({ pageId: "page-1", blocks: snapshotBlocks });
    const events: DocUpdate[] = [];
    doc.on("update", (u) => events.push(u));

    doc.load(ops);

    // No emit — an attached editor already renders these blocks.
    expect(events).toHaveLength(0);
    // Re-folding already-applied ops is idempotent: content is unchanged.
    expect(doc.getRawBlocks()).toEqual(snapshotBlocks);
    expect(doc.getMarkdown()).toContain("persisted body");
    // The op log + version vector now reflect every loaded op …
    expect(doc.getOperations()).toHaveLength(2);
    expect(serializeVV(doc.getVersionVector())).toEqual(
      serializeVV(folded.getVersionVector()),
    );
    // … so re-delivering them from a peer is recognized as known (no-op, no emit).
    doc.applyUpdate(ops, "remote");
    expect(events).toHaveLength(0);
    expect(doc.getOperations()).toHaveLength(2);
  });

  it("load() preserves the seeded snapshot instead of rebuilding it", () => {
    const binding = createCRDTbinding("page-1", "p-snapshot");
    const engine = createSyncEngine(binding);
    const blockInsert = engine.createBlockInsert("a0", "paragraph");
    engine.emit([blockInsert]);
    const textInsert = engine.insertText(blockInsert.blockId, 0, "body");
    engine.emit([textInsert]);
    const ops = [blockInsert, textInsert];

    const folded = createDoc({ pageId: "page-1", ops });
    const snapshotBlocks = structuredClone(folded.getRawBlocks());
    const doc = createDoc({ pageId: "page-1", blocks: snapshotBlocks });
    const seededBlocks = doc.getRawBlocks();

    doc.load(ops);

    // Snapshot hydration must only populate log metadata. Keeping the exact
    // array proves no reducer replay rebuilt the materialized document.
    expect(doc.getRawBlocks()).toBe(seededBlocks);
    expect(doc.getRawBlocks()).toEqual(snapshotBlocks);
    expect(doc.getOperations()).toHaveLength(2);
  });

  it("load() advances the binding so later local ops stay causally ahead", () => {
    // After loading persisted ops, a NEW local op from the same doc must
    // out-order (HLC) and out-counter (id) everything loaded — otherwise RGA
    // ordering and the version vector break for subsequent edits.
    const binding = createCRDTbinding("page-1", "p-ahead");
    const engine = createSyncEngine(binding);
    const blockInsert = engine.createBlockInsert("a0", "paragraph");
    engine.emit([blockInsert]);
    const textInsert = engine.insertText(blockInsert.blockId, 0, "base");
    engine.emit([textInsert]);
    const ops = [blockInsert, textInsert];

    const folded = createDoc({ pageId: "page-1", ops });
    const doc = createDoc({
      pageId: "page-1",
      blocks: structuredClone(folded.getRawBlocks()),
    });
    doc.load(ops);

    // A fresh id stamped by the doc's binding must out-counter everything
    // loaded (its counter exceeds the max loaded counter).
    const afterCounter = Number(doc._binding.nextId().split(":")[1]);
    const loadedMax = Math.max(...ops.map((o) => Number(o.id.split(":")[1])));
    expect(afterCounter).toBeGreaterThan(loadedMax);
  });

  it("frontier keeps edits made before load() unique and causally ahead", () => {
    // A doc seeded from blocks alone can't see the ids spent on operations
    // (here the delete) or any clock, so without a frontier its first local
    // op would reuse an existing id and carry clock 1.
    const binding = createCRDTbinding("page-1", "p-frontier");
    const engine = createSyncEngine(binding);
    const blockInsert = engine.createBlockInsert("a0", "paragraph");
    engine.emit([blockInsert]);
    const textInsert = engine.insertText(blockInsert.blockId, 0, "hello");
    engine.emit([textInsert]);
    const textDelete = engine.deleteText(blockInsert.blockId, 3, 5);
    engine.emit([textDelete]);
    const ops = [blockInsert, textInsert, textDelete];

    const folded = createDoc({ pageId: "page-1", ops });
    const counterOf = (id: string) => Number(id.split(":")[1]);
    const maxId = Math.max(...ops.map((o) => counterOf(o.id)));
    const maxClock = Math.max(...ops.map((o) => o.clock.counter));

    const doc = createDoc({
      pageId: "page-1",
      peerId: "p-frontier",
      blocks: structuredClone(folded.getRawBlocks()),
      frontier: { clock: maxClock, idCounter: maxId },
    });

    expect(counterOf(doc._binding.nextId())).toBeGreaterThan(maxId);
    expect(doc._binding.getClock().counter).toBeGreaterThan(maxClock);
  });

  it("load() keeps every op when storage returns one origin out of id order", () => {
    // Storage sorts by clock, and clock and id counter can disagree: an edit
    // made before the persisted log loaded carries a high id but a low clock,
    // so it comes back first. The lower-id ops after it must still be logged,
    // or a later rebuild from the log loses their content.
    const binding = createCRDTbinding("page-1", "p-order");
    const engine = createSyncEngine(binding);
    const blockInsert = engine.createBlockInsert("a0", "paragraph");
    engine.emit([blockInsert]);
    const textInsert = engine.insertText(blockInsert.blockId, 0, "early");
    engine.emit([textInsert]);
    const late = engine.insertText(blockInsert.blockId, 5, " late");
    engine.emit([late]);
    const ops = [blockInsert, textInsert, late];

    const folded = createDoc({ pageId: "page-1", ops });
    const doc = createDoc({
      pageId: "page-1",
      blocks: structuredClone(folded.getRawBlocks()),
    });
    doc.load([late, blockInsert, textInsert]);

    expect(doc.getOperations().map((o) => o.id)).toEqual(
      folded.getOperations().map((o) => o.id),
    );
    expect(serializeVV(doc.getVersionVector())).toEqual(
      serializeVV(folded.getVersionVector()),
    );
  });
});
