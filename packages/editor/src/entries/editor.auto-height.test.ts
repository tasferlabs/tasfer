import { loadPage } from "../serlization/loadPage";
import type { ViewportState } from "../state-types";
import { createInitialState } from "../state-utils";
import { Editor } from "./editor";
import type { CanvasLayers } from "./layers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const viewport: ViewportState = {
  scrollY: 0,
  width: 800,
  height: 1,
  documentHeight: 0,
};

/** Canvases that only count the text drawn on them since they were last wiped. */
function canvasLayers() {
  const drawn = { text: 0 };
  const listeners = new Map<string, (event: Event) => void>();
  const context = new Proxy(
    {
      globalAlpha: 1,
      measureText: (text: string) => ({
        width: text.length * 8,
        fontBoundingBoxAscent: 12,
        fontBoundingBoxDescent: 4,
      }),
      createLinearGradient: () => ({ addColorStop() {} }),
      fillText: () => {
        drawn.text++;
      },
    } as unknown as CanvasRenderingContext2D,
    {
      get(target, key, receiver) {
        if (Reflect.has(target, key)) return Reflect.get(target, key, receiver);
        return () => {};
      },
      set(target, key, value, receiver) {
        return Reflect.set(target, key, value, receiver);
      },
    },
  );
  const canvas = {
    style: {},
    addEventListener(type: string, listener: (event: Event) => void) {
      if (!listeners.has(type)) listeners.set(type, listener);
    },
    removeEventListener() {},
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      right: viewport.width,
      bottom: viewport.height,
      width: viewport.width,
      height: viewport.height,
      x: 0,
      y: 0,
      toJSON() {},
    }),
  } as unknown as HTMLCanvasElement;
  const layers: CanvasLayers = {
    content: { canvas, ctx: context },
    cursor: { canvas, ctx: context },
  };
  return { layers, drawn, listeners };
}

describe("auto-height", () => {
  let nextFrame: (() => void) | null = null;

  beforeEach(() => {
    nextFrame = null;
    vi.stubGlobal("requestAnimationFrame", (frame: () => void) => {
      nextFrame = frame;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    // The tests run without a DOM; the event handler only asks "is this a key?".
    vi.stubGlobal("KeyboardEvent", class {});
    Object.assign(window, { removeEventListener() {} });
  });

  afterEach(() => vi.unstubAllGlobals());

  /** An editor whose host wipes the canvases on every height change, as
   *  resizing a real canvas does. */
  function mount(markdown: string, autoHeight = true) {
    const { layers, drawn, listeners } = canvasLayers();
    const heights: number[] = [];
    const editor = new Editor(
      layers,
      createInitialState(loadPage(markdown)),
      viewport,
      undefined,
      {
        autoHeight,
        onContentHeightChange: (height) => {
          heights.push(height);
          drawn.text = 0;
        },
      },
    );
    /** Turn the wheel over the editor; says whether the page was held still. */
    const wheel = (delta: { deltaX?: number; deltaY?: number }) => {
      const event = {
        type: "wheel",
        deltaX: 0,
        deltaY: 0,
        deltaMode: 0,
        shiftKey: false,
        clientX: 10,
        clientY: 0,
        x: 10,
        y: 0,
        preventDefault: vi.fn(),
        ...delta,
      };
      listeners.get("wheel")?.(event as unknown as Event);
      return event.preventDefault.mock.calls.length > 0;
    };
    return { editor, drawn, heights, wheel };
  }

  it("repaints in the same frame after the host resizes the canvas", () => {
    const { drawn, heights } = mount("One line of text.");

    expect(heights).toHaveLength(1);
    expect(drawn.text).toBeGreaterThan(0);
  });

  it("repaints in the same frame when a remote line makes the note taller", () => {
    const { editor, drawn, heights } = mount("One line of text.");

    editor.updatePageFromSync(loadPage("One line of text.\n\nAnd a second."));
    nextFrame?.();

    expect(heights).toHaveLength(2);
    expect(heights[1]).toBeGreaterThan(heights[0]);
    expect(drawn.text).toBeGreaterThan(0);
  });

  it("leaves the wheel to the page, since it has nothing to scroll", () => {
    const { wheel } = mount("One line of text.");

    expect(wheel({ deltaY: 40 })).toBe(false);
    expect(wheel({ deltaX: 40 })).toBe(false);
  });

  it("keeps the wheel when the editor scrolls its own content", () => {
    const { wheel } = mount("One line of text.", false);

    expect(wheel({ deltaY: 40 })).toBe(true);
  });
});
