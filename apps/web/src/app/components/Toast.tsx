import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Check, CircleAlert, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import clsx from "clsx";
import { invariant } from "@shared/invariant";
import { useKeyboardMotion } from "../hooks/useKeyboardInset";

/**
 * Platform-wide toasts. Call `useToast()` from anywhere under the provider to
 * surface transient status: `toast.error(msg)`, `toast.success(msg)`, or
 * `toast.loading(msg)` for work in progress. A `loading` toast persists until
 * its handle is dismissed or updated (e.g. into a success/error), so callers can
 * flip one toast through the lifecycle of an async action.
 */

type ToastVariant = "default" | "loading" | "success" | "error";

/** A button inside a toast, such as Undo. Pressing it also closes the toast. */
interface ToastAction {
  label: string;
  onClick: () => void;
}

interface ToastOptions {
  message: string;
  variant?: ToastVariant;
  /**
   * Milliseconds before auto-dismiss, or null to persist until dismissed.
   * Defaults: `loading` persists (null); everything else clears after 4s.
   */
  duration?: number | null;
  /** One button shown beside the message, such as Undo. */
  action?: ToastAction;
  /**
   * Ways to take what just happened further, shown before `action`. Pressing
   * one leaves the toast up, for its handler to update or dismiss.
   */
  choices?: ToastAction[];
}

/** A live toast the caller can update or remove after showing it. */
export interface ToastHandle {
  id: string;
  dismiss: () => void;
  update: (opts: Partial<ToastOptions>) => void;
}

interface ToastFn {
  (opts: ToastOptions): ToastHandle;
  error: (message: string) => ToastHandle;
  success: (message: string) => ToastHandle;
  loading: (message: string) => ToastHandle;
}

interface ToastContextValue {
  toast: ToastFn;
  dismiss: (id: string) => void;
}

interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
  action?: ToastAction;
  choices?: ToastAction[];
  open: boolean;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

/**
 * Where a round button in the phone's bottom end corner sits. Both are CSS
 * lengths measured from the screen's edge.
 */
interface CornerButton {
  /** From the bottom edge to the button's bottom, the safe area included. */
  bottom: string;
  /** From the end edge to where a toast beside the button may end. */
  reach: string;
}

type ClaimCorner = (button: CornerButton) => () => void;

const ToastCornerContext = createContext<ClaimCorner | undefined>(undefined);

/** Grace period between starting the exit animation and unmounting the toast. */
const EXIT_MS = 180;

/** The least a toast stays once the pointer or the focus leaves it. */
const RELEASE_MS = 1500;

function defaultDuration(variant: ToastVariant): number | null {
  return variant === "loading" ? null : 4000;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  // Screens that have a round button in the bottom end corner right now. The
  // newest one is the screen on top.
  const [corners, setCorners] = useState<CornerButton[]>([]);
  const claimCorner = useCallback<ClaimCorner>((button) => {
    setCorners((prev) => [...prev, button]);
    return () => setCorners((prev) => prev.filter((c) => c !== button));
  }, []);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // When each counting toast is due to close, and, for one held open under the
  // pointer or the focus, how long it has left (null: it does not close).
  const due = useRef(new Map<string, number>());
  const held = useRef(new Map<string, number | null>());
  const idSeq = useRef(0);

  const clearTimer = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  const remove = useCallback((id: string) => {
    held.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Play the exit animation, then unmount. Timeout-based rather than tied to
  // animationend so removal stays deterministic when reduced motion disables it.
  const dismiss = useCallback(
    (id: string) => {
      clearTimer(id);
      due.current.delete(id);
      held.current.delete(id);
      setToasts((prev) =>
        prev.map((t) => (t.id === id ? { ...t, open: false } : t)),
      );
      timers.current.set(
        id,
        setTimeout(() => remove(id), EXIT_MS),
      );
    },
    [clearTimer, remove],
  );

  const arm = useCallback(
    (id: string, duration: number | null) => {
      clearTimer(id);
      due.current.delete(id);
      if (held.current.has(id)) {
        held.current.set(id, duration);
      } else if (duration != null) {
        due.current.set(id, Date.now() + duration);
        timers.current.set(
          id,
          setTimeout(() => dismiss(id), duration),
        );
      }
    },
    [clearTimer, dismiss],
  );

  // A toast does not close under the pointer or the keyboard focus: its
  // countdown stops there and goes on once they leave.
  const hold = useCallback(
    (id: string) => {
      if (held.current.has(id)) return;
      const at = due.current.get(id);
      held.current.set(id, at === undefined ? null : at - Date.now());
      // Without a due time the timer, if any, is the exit's: leave it be.
      if (at !== undefined) clearTimer(id);
      due.current.delete(id);
    },
    [clearTimer],
  );
  const release = useCallback(
    (id: string) => {
      const left = held.current.get(id);
      if (left === undefined) return;
      held.current.delete(id);
      if (left !== null) arm(id, Math.max(left, RELEASE_MS));
    },
    [arm],
  );

  const update = useCallback(
    (id: string, opts: Partial<ToastOptions>) => {
      setToasts((prev) => {
        const existing = prev.find((t) => t.id === id);
        if (!existing) return prev;
        const variant = opts.variant ?? existing.variant;
        const duration =
          opts.duration !== undefined
            ? opts.duration
            : defaultDuration(variant);
        arm(id, duration);
        return prev.map((t) =>
          t.id === id
            ? {
                ...t,
                variant,
                message: opts.message ?? t.message,
                action: "action" in opts ? opts.action : t.action,
                choices: "choices" in opts ? opts.choices : t.choices,
                open: true,
              }
            : t,
        );
      });
    },
    [arm],
  );

  const show = useCallback(
    (opts: ToastOptions): ToastHandle => {
      const id = `toast-${idSeq.current++}`;
      const variant = opts.variant ?? "default";
      const duration =
        opts.duration !== undefined ? opts.duration : defaultDuration(variant);
      setToasts((prev) => [
        ...prev,
        {
          id,
          message: opts.message,
          variant,
          action: opts.action,
          choices: opts.choices,
          open: true,
        },
      ]);
      arm(id, duration);
      return {
        id,
        dismiss: () => dismiss(id),
        update: (next) => update(id, next),
      };
    },
    [arm, dismiss, update],
  );

  const toast = useMemo<ToastFn>(() => {
    const fn = ((opts: ToastOptions) => show(opts)) as ToastFn;
    fn.error = (message) => show({ message, variant: "error" });
    fn.success = (message) => show({ message, variant: "success" });
    fn.loading = (message) => show({ message, variant: "loading" });
    return fn;
  }, [show]);

  const value = useMemo<ToastContextValue>(
    () => ({ toast, dismiss }),
    [toast, dismiss],
  );

  // Snapshot the timer map for the unmount cleanup below.
  const pendingTimers = timers.current;
  useEffect(
    () => () => {
      pendingTimers.forEach(clearTimeout);
      pendingTimers.clear();
    },
    [pendingTimers],
  );

  return (
    <ToastContext.Provider value={value}>
      <ToastCornerContext.Provider value={claimCorner}>
        {children}
      </ToastCornerContext.Provider>
      <ToastViewport
        toasts={toasts}
        corner={corners.at(-1)}
        onDismiss={dismiss}
        onHold={hold}
        onRelease={release}
      />
    </ToastContext.Provider>
  );
}

function ToastViewport({
  toasts,
  corner,
  onDismiss,
  onHold,
  onRelease,
}: {
  toasts: ToastItem[];
  corner: CornerButton | undefined;
  onDismiss: (id: string) => void;
  onHold: (id: string) => void;
  onRelease: (id: string) => void;
}) {
  const { inset: keyboardInset, timing: keyboardTiming } = useKeyboardMotion();
  if (toasts.length === 0) return null;
  // A corner button sits at the screen's bottom, so the keyboard covers it:
  // while the keyboard is up there is no row to share. A toast with choices
  // needs the whole width for its buttons, so it goes above the button.
  const hasChoices = toasts.some((toast) => toast.choices?.length);
  const beside = keyboardInset === 0 && !hasChoices ? corner : undefined;
  // What holds the bottom edge while the keyboard is closed. Beside a corner
  // button the toast takes the button's own line, or clears its 48px; without
  // one it clears the home bar plus a phone page's bottom bar. Each is 0 when
  // it is not on screen.
  const resting = corner
    ? beside
      ? corner.bottom
      : `var(--toast-gap) + 48px + ${corner.bottom}`
    : "var(--toast-gap) + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)) + var(--editor-bottom-bar-height, 0px)";
  return (
    <div
      className={clsx(
        "pointer-events-none fixed inset-x-0 z-[70] flex flex-col gap-2 px-4 [--toast-gap:0.75rem] desktop:[--toast-gap:1.25rem]",
        beside ? "items-stretch" : "items-center",
      )}
      style={{
        // Sit above whatever holds the bottom edge, the same way BottomToolDock
        // does: the keyboard or the resting line, then the keyboard toolbar.
        bottom: `calc(max(${keyboardInset}px + var(--toast-gap), ${resting}) + var(--keyboard-toolbar-height, 0px))`,
        paddingInlineEnd: beside?.reach,
        transition: keyboardTiming && `bottom ${keyboardTiming}`,
      }}
      role="region"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <ToastRow
          key={toast.id}
          toast={toast}
          beside={!!beside}
          onDismiss={() => onDismiss(toast.id)}
          onHold={onHold}
          onRelease={onRelease}
        />
      ))}
    </div>
  );
}

function ToastRow({
  toast,
  beside,
  onDismiss,
  onHold,
  onRelease,
}: {
  toast: ToastItem;
  /** Shares the row of a round button in the bottom end corner. */
  beside: boolean;
  onDismiss: () => void;
  onHold: (id: string) => void;
  onRelease: (id: string) => void;
}) {
  const { t } = useTranslation();
  const isError = toast.variant === "error";
  const hasChoices = !!toast.choices?.length;

  const rowRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const isHeld = hovered || focused;
  useEffect(() => {
    if (isHeld) onHold(toast.id);
    else onRelease(toast.id);
  }, [isHeld, toast.id, onHold, onRelease]);
  // Choosing takes the choices away, and the focused button with them. Keep a
  // keyboard user in the toast, on what it offers next.
  useEffect(() => {
    const row = rowRef.current;
    if (!focused || !row || row.contains(document.activeElement)) return;
    const next = row.querySelector("button");
    if (next) next.focus();
    else setFocused(false);
  }, [focused, hasChoices, toast.action]);

  return (
    <div
      ref={rowRef}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onFocus={(e) => {
        if (e.target.matches(":focus-visible")) setFocused(true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
      data-state={toast.open ? "open" : "closed"}
      className={clsx(
        // A floating panel with no scrim: panel fill, hairline, soft drop.
        // Always grey; an error is told by its icon and its words.
        "surface-popup chrome-text pointer-events-auto flex items-center gap-2.5 rounded-popup ps-3.5 pe-2.5 text-foreground duration-150 mobile:ps-5",
        // Beside a corner button it is that button's partner: the row's width
        // and the button's 48px, the way the search capsule sits by the
        // new-page button. On its own it is as wide as its words.
        beside
          ? "min-h-12 py-0.5 mobile:pe-0.5"
          : "min-h-(--control-h-lg) py-1.5 mobile:pe-1.5",
        // Material: a snackbar. It runs the width of the screen 16px in from
        // the sides (the viewport's own padding), 48px tall with 4px corners,
        // the message 14/20 at the start and its buttons at the end.
        "material:min-h-12 material:w-full material:max-w-[600px] material:gap-3 material:rounded-[4px] material:py-0 material:ps-4 material:pe-1 material:text-[14px] material:leading-5 material:shadow-raised-3",
        hasChoices
          ? // On a phone the buttons get a line of their own under the message.
            "max-w-[92vw] mobile:w-full mobile:flex-wrap mobile:gap-x-0 mobile:gap-y-0 mobile:pb-1.5 material:gap-0"
          : !beside && "max-w-[min(92vw,26rem)]",
        "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-2",
        "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-bottom-2",
        "motion-reduce:animate-none",
      )}
    >
      {toast.variant === "loading" && (
        <span className="size-4 shrink-0 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent motion-reduce:animate-none material:size-5" />
      )}
      {toast.variant === "success" && (
        <Check className="size-4 shrink-0 text-muted-foreground material:size-5" />
      )}
      {isError && (
        <CircleAlert className="size-4 shrink-0 text-destructive material:size-5" />
      )}
      <span className="min-w-0 flex-1 py-1 material:py-3.5">
        {toast.message}
      </span>
      {hasChoices ? (
        <div className="flex shrink-0 items-center gap-0.5 mobile:order-last mobile:-ms-3.5 mobile:w-[calc(100%+0.875rem)] mobile:gap-1.5 material:ms-0 material:w-full material:flex-wrap material:justify-end material:gap-0">
          {toast.choices?.map((choice) => (
            <ToastButton key={choice.label} filled onClick={choice.onClick}>
              {choice.label}
            </ToastButton>
          ))}
          {toast.action && (
            <>
              <span
                aria-hidden
                className="mx-1 h-4 w-px bg-border mobile:hidden"
              />
              <ToastButton
                filled
                onClick={() => {
                  toast.action?.onClick();
                  onDismiss();
                }}
              >
                {toast.action.label}
              </ToastButton>
            </>
          )}
        </div>
      ) : (
        toast.action && (
          <ToastButton
            onClick={() => {
              toast.action?.onClick();
              onDismiss();
            }}
          >
            {toast.action.label}
          </ToastButton>
        )
      )}
      {toast.variant !== "loading" && (
        <button
          type="button"
          onClick={onDismiss}
          className={clsx(
            "grid size-(--control-h-sm) shrink-0 cursor-pointer place-items-center rounded-(--radius-button-sm) text-muted-foreground transition-colors mobile:size-11",
            // Material: a bare 48px icon button.
            "material:size-12",
            "hover:bg-hover hover:text-foreground press-fill outline-hidden focus-visible:ring-3 focus-visible:ring-ring",
          )}
          aria-label={t("common.dismiss", "Dismiss")}
        >
          <X className="size-4 material:size-6" />
        </button>
      )}
    </div>
  );
}

/**
 * Tells toasts that this screen has a round button in the phone's bottom end
 * corner, so they sit in its row beside it instead of stacking above it. Pass
 * null while the button is not on screen.
 */
export function useToastBesideCornerButton(
  bottom: string | null,
  reach: string,
) {
  const claim = useContext(ToastCornerContext);
  invariant(claim, "useToastBesideCornerButton needs a ToastProvider");
  useEffect(() => {
    if (bottom === null) return;
    return claim({ bottom, reach });
  }, [claim, bottom, reach]);
}

function ToastButton({
  filled = false,
  onClick,
  children,
}: {
  /** Apple phone: one of several side by side, each a pill of its own. */
  filled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        "h-(--control-h-sm) shrink-0 cursor-pointer rounded-(--radius-button-sm) px-2.5 font-semibold text-foreground transition-colors mobile:h-11 mobile:px-3.5",
        filled &&
          "whitespace-nowrap apple-phone:flex-auto apple-phone:rounded-full apple-phone:bg-hover apple-phone:px-2 apple-phone:text-[15px]",
        // Material: a text button.
        "material:h-12 material:px-3 material:font-medium material:text-accent-text",
        "hover:bg-hover press-fill outline-hidden focus-visible:ring-3 focus-visible:ring-ring",
      )}
    >
      {children}
    </button>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  invariant(context, "useToast must be used within a ToastProvider");
  return context;
}
