import { describe, expect, it } from "vitest";
import { formatBytes } from "./formatBytes";

describe("formatBytes", () => {
  it("steps the unit by 1000 and never goes below kB", () => {
    expect(formatBytes(0, "en")).toBe("0 kB");
    expect(formatBytes(400, "en")).toBe("0.4 kB");
    expect(formatBytes(253_000, "en")).toBe("253 kB");
    expect(formatBytes(418_000_000, "en")).toBe("418 MB");
    expect(formatBytes(1_200_000_000, "en")).toBe("1.2 GB");
  });

  it("keeps one decimal only under ten", () => {
    expect(formatBytes(9_400_000, "en")).toBe("9.4 MB");
    expect(formatBytes(96_300_000, "en")).toBe("96 MB");
    expect(formatBytes(2_000_000, "en")).toBe("2 MB");
  });

  it("moves up a unit instead of showing 1,000 of the smaller one", () => {
    expect(formatBytes(999_600_000, "en")).toBe("1 GB");
  });
});
