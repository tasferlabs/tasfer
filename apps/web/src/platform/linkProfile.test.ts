/** Whose name and photo two linked devices keep, and when that is asked. */

import { describe, expect, it, vi } from "vitest";
import { settleLinkProfile } from "./linkProfile";

const theirs = { name: "Hamza", avatar: "a" };
const mine = { name: "Hamza K", avatar: "b" };

describe("settling the profile of a device link", () => {
  it("asks when the names differ and keeps the chosen name with its photo", async () => {
    expect(await settleLinkProfile(theirs, mine, async () => "mine")).toEqual(
      mine,
    );
    expect(await settleLinkProfile(theirs, mine, async () => "theirs")).toBe(
      null,
    );
  });

  it("keeps the other device's name where nobody can be asked", async () => {
    expect(await settleLinkProfile(theirs, mine, undefined)).toBe(null);
  });

  it("does not ask when the names match or only one device has one", async () => {
    const ask = vi.fn(async () => "mine" as const);
    const unnamed = { name: "", avatar: null };
    expect(await settleLinkProfile(theirs, { ...theirs }, ask)).toBe(null);
    expect(await settleLinkProfile(theirs, unnamed, ask)).toBe(null);
    // This used to wipe the name of the device entering the code.
    expect(await settleLinkProfile(unnamed, mine, ask)).toEqual(mine);
    expect(ask).not.toHaveBeenCalled();
  });

  it("keeps a photo that only one of them has", async () => {
    const plain = { name: "Hamza", avatar: null };
    expect(await settleLinkProfile(plain, theirs, undefined)).toEqual(theirs);
    expect(await settleLinkProfile(theirs, plain, undefined)).toBe(null);
    // An older app does not say whether it has a photo, so it is left alone.
    expect(await settleLinkProfile({ name: "Hamza" }, theirs, undefined)).toBe(
      null,
    );
  });
});
