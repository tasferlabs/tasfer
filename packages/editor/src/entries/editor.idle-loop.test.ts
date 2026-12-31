/**
 * The frame loop runs while something happens and rests when nothing does.
 * Asking for frames forever kept a processor core busy for an open note.
 */
import type { InteractionSession } from "../events/interaction-session";
import { loadPage } from "../serlization/loadPage";
import type { EditorState, ViewportState } from "../state-types";
import { createInitialState } from "../state-utils";
import { Editor } from "./editor";
import type { CanvasLayers } from "./layers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const viewport: ViewportState = {
  width: 600,
  height: 400,
  scrollY: 0,
  documentHeight: 0,
};

const FRAME_MS = 16;

function canvasLayers() {
  const listeners = new Map<string, (event: Event) => void>();
  const context = new Proxy({} as Record<string, unknown>, {
    get: (target, key: string) =>
      key === "measureText"
        ? (text: string) => ({ width: text.length * 8 })
        : key in target
          ? target[key]
          : () => {},
    set: (target, key: string, value) => {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  const canvas = {
    style: {},
    addEventListener(type: string, listener: (event: Event) => void) {
      if (!listeners.has(type)) listeners.set(type, listener);
    },
    removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  } as unknown as HTMLCanvasElement;
  const layers: CanvasLayers = {
    content: { canvas, ctx: context },
    cursor: { canvas, ctx: context },
  };
  return { layers, listeners };
}

describe("frame loop at rest", () => {
  let frames = 0;

  beforeEach(() => {
    vi.useFakeTimers();
    frames = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) =>
      setTimeout(() => {
        frames++;
        callback();
      }, FRAME_MS),
    );
    vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
    vi.stubGlobal("KeyboardEvent", class {});
    Object.assign(window, { removeEventListener() {} });
    // The scrollbar measures the phone's safe area with a throwaway element.
    vi.stubGlobal("getComputedStyle", () => ({
      paddingBottom: "0px",
      getPropertyValue: () => "0px",
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function mount(markdown = "One line of text.\n\n".repeat(60)) {
    const { layers, listeners } = canvasLayers();
    const editor = new Editor(
      layers,
      createInitialState(loadPage(markdown)),
      viewport,
    );
    const internals = editor as unknown as {
      _state: EditorState;
      viewport: ViewportState;
      session: InteractionSession;
    };
    return { editor, internals, listeners };
  }

  /** How many frames the loop runs in the next `ms`. */
  const framesIn = (ms: number) => {
    const before = frames;
    vi.advanceTimersByTime(ms);
    return frames - before;
  };

  it("runs every frame at first, then only for the caret's blink", () => {
    mount();
    expect(framesIn(500)).toBeGreaterThan(25);
    vi.advanceTimersByTime(3000);
    expect(framesIn(10_000)).toBeLessThan(25);
  });

  it("answers a new state on the very next frame", () => {
    const { internals } = mount();
    vi.advanceTimersByTime(5000);
    internals._state = { ...internals._state };
    expect(framesIn(FRAME_MS)).toBe(1);
    expect(framesIn(500)).toBeGreaterThan(25);
  });

  it("answers a wheel turn on the very next frame", () => {
    const { internals, listeners } = mount();
    vi.advanceTimersByTime(5000);
    listeners.get("wheel")?.({
      type: "wheel",
      deltaX: 0,
      deltaY: 50,
      deltaMode: 0,
      shiftKey: false,
      clientX: 10,
      clientY: 10,
      x: 10,
      y: 10,
      preventDefault() {},
    } as unknown as Event);
    vi.advanceTimersByTime(FRAME_MS);
    expect(internals.viewport.scrollY).toBeGreaterThan(0);
  });

  it("keeps running while a finger rests on the page", () => {
    const { internals } = mount();
    internals.session.touch = {
      startTime: Date.now(),
      hasMoved: true,
    } as InteractionSession["touch"];
    vi.advanceTimersByTime(5000);
    expect(framesIn(1000)).toBeGreaterThan(50);
  });

  it("does not spin when the theme's caret never blinks", () => {
    const { editor } = mount();
    editor.setTheme({ styles: { cursor: { blinkInterval: Infinity } } });
    vi.advanceTimersByTime(5000);
    expect(framesIn(10_000)).toBeLessThan(15);
  });

  it("stops for good once destroyed", () => {
    const { editor } = mount();
    vi.advanceTimersByTime(5000);
    editor.destroy();
    expect(framesIn(5000)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
