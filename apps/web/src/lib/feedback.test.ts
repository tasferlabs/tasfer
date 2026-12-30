import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFeedbackChoice, saveFeedbackChoice } from "./feedback";

describe("feedback choice", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => void kept.set(key, value),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("vibrates where it can, and chimes elsewhere, until one is picked", () => {
    expect(readFeedbackChoice(true)).toBe("vibration");
    expect(readFeedbackChoice(false)).toBe("chime");
  });

  it("keeps the picked choice", () => {
    saveFeedbackChoice("knock");
    expect(readFeedbackChoice(true)).toBe("knock");
    saveFeedbackChoice("none");
    expect(readFeedbackChoice(true)).toBe("none");
  });

  it("plays a sound where a stored vibration is not possible", () => {
    saveFeedbackChoice("vibration");
    expect(readFeedbackChoice(false)).toBe("chime");
  });

  it("ignores a stored value it does not know", () => {
    window.localStorage.setItem("tasfer:feedback", "gong");
    expect(readFeedbackChoice(false)).toBe("chime");
  });

  it("still answers when storage is blocked", () => {
    vi.stubGlobal("window", {
      get localStorage(): never {
        throw new Error("blocked");
      },
    });
    expect(readFeedbackChoice(false)).toBe("chime");
    expect(() => saveFeedbackChoice("pop")).not.toThrow();
  });
});
