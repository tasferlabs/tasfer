import { describe, expect, it, vi } from "vitest";

let sent: unknown[] = [];
vi.mock("@capacitor/core", () => ({
  registerPlugin: () => ({
    open: async () => {},
    mutate: async ({ values }: { values: unknown[] }) => {
      sent = values;
      return { changes: { changes: 1 } };
    },
    query: async () => ({ values: [{ data: sent[0] }] }),
  }),
}));

import { createCapacitorDriver } from "./capacitor";

describe("CapacitorDbDriver", () => {
  it("saves and reads back a very large edit unchanged", async () => {
    const { db } = createCapacitorDriver("wss://example.invalid");
    const data = Uint8Array.from({ length: 1_000_003 }, (_, i) => i % 256);

    await db.mutate("INSERT INTO t VALUES (?)", [data]);
    const [row] = await db.query<{ data: Uint8Array }>("SELECT data FROM t");

    expect(row.data.length).toBe(data.length);
    expect(Buffer.from(row.data).equals(Buffer.from(data))).toBe(true);
  });
});
