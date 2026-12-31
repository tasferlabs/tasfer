import { describe, expect, it } from "vitest";
import { paddingAroundFold } from "./PageSettingsContext";

// An open iPhone Duo held sideways: 951 wide, folding in the middle.
const fold = { left: 465, right: 486 };

describe("paddingAroundFold", () => {
  it("leaves the padding alone without a fold", () => {
    expect(
      paddingAroundFold(40, "narrow", { left: 0, right: 951 }, null),
    ).toEqual({ left: 40, right: 40 });
  });

  it("keeps the text on the roomier side of the fold", () => {
    const page = { left: 10, right: 857 };
    const left = paddingAroundFold(40, "narrow", page, fold);
    expect(left.left).toBe(40);
    expect(page.right - left.right).toBeLessThan(fold.left);

    // Mirrored: the room is on the right.
    const mirrored = { left: 94, right: 941 };
    const right = paddingAroundFold(40, "narrow", mirrored, fold);
    expect(mirrored.left + right.left).toBeGreaterThan(fold.right);
    expect(right.right).toBe(40);
  });

  it("uses the phone gutter when the page fills one half", () => {
    expect(
      paddingAroundFold(40, "narrow", { left: 486, right: 857 }, fold),
    ).toEqual({ left: 20, right: 20 });
    // It starts at the crease itself, so the text still steps past the strip.
    expect(
      paddingAroundFold(
        40,
        "narrow",
        { left: 485, right: 857 },
        { left: 445, right: 515 },
      ),
    ).toEqual({ left: 30, right: 20 });
  });

  it("spans the fold when the page is set to full width", () => {
    expect(
      paddingAroundFold(40, "wide", { left: 10, right: 857 }, fold),
    ).toEqual({ left: 40, right: 40 });
  });
});
