import { useDndContext, useDndMonitor } from "@dnd-kit/core";
import clsx from "clsx";
import { useReducedMotion } from "framer-motion";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { getClientPlatform, type ClientPlatform } from "@/platform";
import { triggerHaptic } from "@/platform/bridge";
import { settleMotion, type SettleMotion } from "@/platform/motion";
import style from "./PagesLinks.module.css";

/*
 * How a row behaves once a phone's long press has picked it up. The curves and
 * durations come from platform/motion; the few numbers that helper has no name
 * for yet live here, in one place.
 */

/** How much a lifted row grows. iOS swells a little; Material only raises it. */
const LIFT_SCALE: Record<ClientPlatform, number> = {
  ios: 1.03,
  android: 1,
  electron: 1,
  web: 1.03,
};
/** A stand-in distance, so the lift gets the curve a short move would. */
const LIFT_TRAVEL_PX = 24;
/** A row that went into something (a page, another space) fades where it is. */
const ABSORB_MS = 180;
/** Below this a hold was never a drag; PageLink opens the row's menu instead. */
const MOVED_PX = 8;
/** How long a drop waits for the list to redraw before the rows slide home. */
const REDRAW_WAIT_MS = 120;
/** Longer than any slide home; after it a row gets its own transitions back. */
const TRAIL_MS = 1100;
/** What a browser without `linear()` easing gets instead of the spring. */
const PLAIN_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";

function supported(motion: SettleMotion): SettleMotion {
  if (
    motion.easing.startsWith("linear(") &&
    !CSS.supports("animation-timing-function", motion.easing)
  ) {
    return { ...motion, easing: PLAIN_EASING };
  }
  return motion;
}

/**
 * The CSS variables a lifted row reads: how far it swells off the list, and
 * how long and along which curve things around it move, for this platform.
 * The dragged copy and the options menu share them, so a row that is held and
 * then shows its menu does not change pace halfway.
 */
export function liftMotionVars(platform: ClientPlatform): CSSProperties {
  const lift = supported(
    settleMotion(platform, { distancePx: LIFT_TRAVEL_PX, opening: true }),
  );
  return {
    "--lift-scale": LIFT_SCALE[platform],
    "--lift-ms": `${lift.durationMs}ms`,
    "--lift-ease": lift.easing,
  } as CSSProperties;
}

/**
 * The lifted copy of a row that follows the finger while it is dragged on a
 * phone. Children are the row's contents.
 */
export function DragLift({
  children,
  listRow = false,
}: {
  children: ReactNode;
  /** The row is one of the shared `list-row`s, not a page row. */
  listRow?: boolean;
}) {
  const { over } = useDndContext();
  const target = over?.data.current as
    | { type?: string; position?: string }
    | undefined;
  // About to go into a page rather than between two: the copy draws back so
  // the page under it shows its highlight.
  const into = target?.type === "drop-zone" && target.position === "inside";
  const platform = getClientPlatform();
  return (
    <div className={style.dragLift}>
      <div
        data-drag-lift
        data-into={into || undefined}
        data-icon={listRow || undefined}
        className={clsx(
          style.liftRow,
          style.dragLiftBody,
          listRow && "list-row",
        )}
        style={liftMotionVars(platform)}
      >
        {children}
      </div>
    </div>
  );
}

interface Settling {
  id: string | number;
  preview: ReactNode;
  /** Where the finger let go of the lifted copy, in viewport pixels. */
  from: { left: number; top: number; width: number; height: number };
  /** The row went into a page or another space, so it has no place to fly to. */
  absorbed: boolean;
}

/**
 * Carries a dropped row from where the finger let go to where it now sits in
 * the list, then hands over to the real row. Stands in for dnd-kit's own drop
 * animation, which always flies back to where the row was picked up.
 *
 * Renders nothing until a drag ends, and nothing at all unless `enabled`.
 * Must sit inside the `DndContext`, next to the `DragOverlay`.
 *
 * @param preview What the overlay is showing right now; the same thing lands.
 */
export function DropSettle({
  enabled,
  preview,
}: {
  enabled: boolean;
  preview: ReactNode;
}) {
  const { draggableNodes } = useDndContext();
  const reduceMotion = useReducedMotion();
  const [settling, setSettling] = useState<Settling | null>(null);
  const ghostRef = useRef<HTMLDivElement>(null);

  useDndMonitor({
    onDragStart() {
      setSettling(null);
    },
    onDragEnd({ active, over, delta }) {
      if (!enabled || !preview) return;
      // Held and let go: the row never left, there is nothing to settle.
      if (Math.hypot(delta.x, delta.y) <= MOVED_PX) return;
      const from = active.rect.current.translated;
      if (!from) return;
      if (over) triggerHaptic("light");
      if (reduceMotion) return;

      // Only a move within the row's own list leaves it somewhere to land.
      // Into a page, another list or another space, it is gone from view (or
      // about to be), so the copy fades where it was dropped.
      const target = over?.data.current as
        | {
            type?: string;
            position?: string;
            spaceId?: string;
            parentId?: string | null;
          }
        | undefined;
      const dragged = active.data.current as
        | { type?: string; spaceId?: string; parentId?: string | null }
        | undefined;
      const sameList =
        !!target &&
        (target.type === "pages-area" ||
          (target.type === "drop-zone" && target.position !== "inside")) &&
        target.spaceId === dragged?.spaceId &&
        (target.parentId ?? null) === (dragged?.parentId ?? null);
      const absorbed = !!target && dragged?.type !== "spaceLink" && !sameList;
      setSettling({
        id: active.id,
        preview,
        from: {
          left: from.left,
          top: from.top,
          width: from.width,
          height: from.height,
        },
        absorbed,
      });
    },
  });

  useLayoutEffect(() => {
    const ghost = ghostRef.current;
    if (!settling || !ghost) return;

    // The real row stays out of sight until the copy has landed on it.
    const hidden = new Set<HTMLElement>();
    const hide = (node: HTMLElement | null | undefined) => {
      if (!node || hidden.has(node)) return;
      node.style.visibility = "hidden";
      hidden.add(node);
    };
    const row = () => draggableNodes.get(settling.id)?.node.current;
    hide(row());

    const animations: Animation[] = [];
    const done = () => setSettling(null);

    const run = () => {
      const node = row();
      hide(node);
      const body = ghost.querySelector<HTMLElement>("[data-drag-lift]");
      const to =
        !settling.absorbed && node?.isConnected
          ? node.getBoundingClientRect()
          : null;

      if (!to) {
        animations.push(
          ghost.animate([{ opacity: 0, transform: "scale(0.96)" }], {
            duration: ABSORB_MS,
            easing: "ease-out",
            fill: "forwards",
          }),
        );
      } else {
        const dx = to.left - settling.from.left;
        const dy = to.top - settling.from.top;
        const motion = supported(
          settleMotion(getClientPlatform(), {
            distancePx: Math.max(Math.hypot(dx, dy), LIFT_TRAVEL_PX),
            opening: true,
          }),
        );
        const timing: KeyframeAnimationOptions = {
          duration: motion.durationMs,
          easing: motion.easing,
          fill: "forwards",
        };
        animations.push(
          ghost.animate(
            [{ transform: `translate3d(${dx}px, ${dy}px, 0)` }],
            timing,
          ),
        );
        // Back down onto the list: full size, and no shadow left to pop.
        if (body) {
          animations.push(
            body.animate(
              [
                {
                  transform: "scale(1)",
                  boxShadow:
                    "inset 0 0 0 1px transparent, 0 10px 30px transparent",
                },
              ],
              timing,
            ),
          );
        }
      }
      void animations[0].finished.then(done, () => {});
    };

    // Two frames: the list redraws with the row in its new place first.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(run);
    });

    return () => {
      cancelAnimationFrame(frame);
      for (const animation of animations) animation.cancel();
      for (const node of hidden) node.style.visibility = "";
    };
  }, [settling, draggableNodes]);

  if (!settling) return null;
  return (
    <div
      ref={ghostRef}
      aria-hidden
      className={style.dropSettle}
      style={settling.from}
    >
      {settling.preview}
    </div>
  );
}

/** Where an element sits in the layout, whatever slide it is in the middle of. */
function restingBox(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  const dy = new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;
  return { top: rect.top - dy, bottom: rect.bottom - dy };
}

/**
 * Makes room while a row is dragged on a phone: the row leaves its place, and
 * the rows between that place and where it would land slide over by its
 * height, so the gap is always where a drop puts it. Stands in for the
 * insertion line, which the lifted copy covers.
 *
 * Only moves rows on screen (a transform on each); what a drop saves is still
 * decided by the drop zones. Renders nothing. Must sit inside the `DndContext`.
 */
export function SlideApart({ enabled }: { enabled: boolean }) {
  const { active, over, draggableNodes, droppableContainers } = useDndContext();
  const reduceMotion = useReducedMotion();
  // Everything a drag has touched, so it can all be put back.
  const state = useRef({
    shifts: new Map<HTMLElement, number>(),
    block: null as HTMLElement | null,
    root: null as HTMLElement | null,
    observer: null as MutationObserver | null,
    released: false,
    timers: [] as ReturnType<typeof setTimeout>[],
    /** Rows sliding home that still carry the transition we gave them. */
    trailing: new Set<HTMLElement>(),
  });

  const activeId = active?.id ?? null;
  const overId = over?.id ?? null;

  useLayoutEffect(() => {
    const s = state.current;

    const clear = (animate: boolean) => {
      s.observer?.disconnect();
      s.observer = null;
      s.released = false;
      for (const timer of s.timers) clearTimeout(timer);
      s.timers = [];
      for (const node of s.trailing) node.style.transition = "";
      s.trailing.clear();
      if (s.block) s.block.style.opacity = "";
      s.block = null;
      if (s.root) delete s.root.dataset.dragSlide;
      s.root = null;
      for (const [node, dy] of s.shifts) {
        node.style.transform = "";
        // A row sliding home keeps the transition until it gets there.
        if (animate && dy !== 0 && node.style.transition) s.trailing.add(node);
        else node.style.transition = "";
      }
      s.shifts.clear();
      if (s.trailing.size > 0) {
        s.timers.push(
          setTimeout(() => {
            for (const node of s.trailing) node.style.transition = "";
            s.trailing.clear();
          }, TRAIL_MS),
        );
      }
    };

    if (!enabled || activeId === null || !active) {
      if (!s.root) return;
      if (!enabled) {
        clear(false);
        return;
      }
      // Dropped. If the list redraws with the row in its new place, the rows
      // are already where the slide put them: let go at once. If it does not
      // (nothing moved, or the move is slow), slide them home.
      s.released = true;
      s.timers.push(setTimeout(() => clear(true), REDRAW_WAIT_MS));
      return;
    }

    const source = draggableNodes.get(activeId)?.node.current;
    if (!source) return;
    const kind = (active.data.current as { type?: string } | undefined)?.type;
    const isSpace = kind === "spaceLink";
    const root = source.closest<HTMLElement>("[data-page-tree]");
    if (!root) return;
    const wrapperOf = (el: HTMLElement) =>
      el.closest<HTMLElement>(`.${style.pageWrapper}`);
    const block = isSpace ? source : (wrapperOf(source) ?? source);

    if (s.root !== root) {
      // A new drag: drop whatever the last one left behind.
      clear(false);
      s.root = root;
      root.dataset.dragSlide = "";
      s.observer = new MutationObserver(() => {
        if (s.released) clear(false);
      });
      s.observer.observe(root, { childList: true, subtree: true });
    } else if (s.released) {
      // Picked up again before the last drop finished settling.
      clear(false);
      s.root = root;
      root.dataset.dragSlide = "";
    }

    // The other rows of the same kind, each with where it rests.
    const rows: { node: HTMLElement; top: number; bottom: number }[] = [];
    for (const entry of draggableNodes.values()) {
      const node = entry?.node.current;
      const type = (entry?.data.current as { type?: string } | undefined)?.type;
      if (!node || !node.isConnected || type !== kind) continue;
      if (block.contains(node) || !root.contains(node)) continue;
      rows.push({ node, ...restingBox(node) });
    }

    // The line the dragged row would land on, if it is over one.
    let seam: number | null = null;
    const target = over?.data.current as
      | { type?: string; position?: string; beforeSpaceId?: string | null }
      | undefined;
    const zone =
      overId === null ? null : droppableContainers.get(overId)?.node.current;
    if (target && zone) {
      if (isSpace) {
        if (target.type === "space-drop-zone") {
          if (target.beforeSpaceId) {
            const rect = zone.getBoundingClientRect();
            seam = (rect.top + rect.bottom) / 2;
          } else {
            // The end of the list, wherever the catch-all below it sits.
            seam = Math.max(
              block.getBoundingClientRect().bottom,
              ...rows.map((row) => row.bottom),
            );
          }
        }
      } else if (target.type === "drop-zone") {
        // After a page means after everything open under it.
        const rect = (wrapperOf(zone) ?? zone).getBoundingClientRect();
        const origin = block.getBoundingClientRect();
        if (target.position === "before") seam = rect.top;
        else if (target.position === "after") seam = rect.bottom;
        // Going into a page: keep the gap on the side the row came from, so
        // the page itself stays put under its highlight.
        else if (rect.top >= origin.bottom - 1) seam = rect.top;
        else if (rect.bottom <= origin.top + 1) seam = rect.bottom;
      } else if (target.type === "pages-area") {
        // The end of a list: under its last page.
        const list = zone.classList.contains(style.pagesList)
          ? zone
          : Array.from(
              root.querySelectorAll<HTMLElement>(`.${style.pagesListRoot}`),
            ).at(-1);
        const last = list?.querySelector<HTMLElement>(
          `:scope > .${style.pageWrapper}:last-of-type`,
        );
        if (last) seam = last.getBoundingClientRect().bottom;
      }
    }

    const home = block.getBoundingClientRect();
    const height = home.height;
    const motion = supported(
      settleMotion(getClientPlatform(), { distancePx: height, opening: true }),
    );
    const transition = reduceMotion
      ? ""
      : `transform ${motion.durationMs}ms ${motion.easing}`;

    for (const { node, top, bottom } of rows) {
      const middle = (top + bottom) / 2;
      let dy = 0;
      if (seam !== null) {
        if (seam >= home.bottom - 1 && middle > home.bottom && middle < seam) {
          dy = -height;
        } else if (seam <= home.top + 1 && middle > seam && middle < home.top) {
          dy = height;
        }
      }
      if ((s.shifts.get(node) ?? 0) === dy) continue;
      node.style.transition = transition;
      node.style.transform = dy ? `translate3d(0, ${dy}px, 0)` : "";
      s.shifts.set(node, dy);
    }

    // Over a gap the row has left the list; anywhere else it waits, dimmed,
    // where it was.
    if (s.block && s.block !== block) s.block.style.opacity = "";
    s.block = block;
    block.style.opacity = seam === null ? "" : "0";
    // Deliberately not on `active`/`over` themselves: they are new objects on
    // every move, and only a change of row or target changes the answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, activeId, overId, reduceMotion]);

  // Leaving the screen mid-drag must not leave rows pushed aside.
  useEffect(() => {
    const s = state.current;
    return () => {
      s.observer?.disconnect();
      for (const timer of s.timers) clearTimeout(timer);
      if (s.block) s.block.style.opacity = "";
      if (s.root) delete s.root.dataset.dragSlide;
      for (const node of [...s.shifts.keys(), ...s.trailing]) {
        node.style.transform = "";
        node.style.transition = "";
      }
    };
  }, []);

  return null;
}
