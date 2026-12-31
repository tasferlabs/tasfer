import { showsTouchHandles } from "./node-shared";
import { afterEach, describe, expect, it, vi } from "vitest";

function device(userAgent: string, touch: boolean, finePointer: boolean) {
  vi.stubGlobal("window", {
    ...(touch ? { ontouchstart: null } : {}),
    matchMedia: () => ({ matches: finePointer }),
  });
  vi.stubGlobal("navigator", { userAgent, maxTouchPoints: touch ? 5 : 0 });
}
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)";
const LAPTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";

describe("touch handles", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("stay on a phone that also reports a mouse", () => {
    device(IPHONE, true, true);
    expect(showsTouchHandles()).toBe(true);
  });
  it("show on a touch-only device", () => {
    device("Mozilla/5.0 (iPad)", true, false);
    expect(showsTouchHandles()).toBe(true);
  });
  it("stay away on a touchscreen laptop and a plain desktop", () => {
    device(LAPTOP, true, true);
    expect(showsTouchHandles()).toBe(false);
    device(LAPTOP, false, true);
    expect(showsTouchHandles()).toBe(false);
  });
});
