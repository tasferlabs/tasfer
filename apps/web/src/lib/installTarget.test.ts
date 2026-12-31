import { describe, expect, it } from "vitest";
import { safariShareSteps } from "./installTarget";

const safari = (version: string, os = "18_7") =>
  `Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Mobile/15E148 Safari/604.1`;

describe("safariShareSteps", () => {
  it("finds Share in the page menu on iPhone since Safari 27", () => {
    expect(safariShareSteps(safari("27.3"), true)).toEqual({
      menu: "page",
      viewMore: true,
    });
  });

  it("finds Share behind the three dots on iPhone in Safari 26", () => {
    expect(safariShareSteps(safari("26.5"), true)).toEqual({
      menu: "more",
      viewMore: true,
    });
  });

  it("finds Share in the toolbar in Safari 18 and earlier", () => {
    expect(safariShareSteps(safari("18.5", "18_5"), true)).toEqual({
      menu: null,
      viewMore: false,
    });
  });

  it("finds Share in the toolbar on iPad", () => {
    expect(safariShareSteps(safari("27.3"), false)).toEqual({
      menu: null,
      viewMore: true,
    });
  });

  it("keeps the plain steps in other iOS browsers", () => {
    const chrome =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1";
    expect(safariShareSteps(chrome, true)).toEqual({
      menu: null,
      viewMore: false,
    });
  });
});
