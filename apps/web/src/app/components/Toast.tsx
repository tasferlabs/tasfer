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
  open: boolean;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

/** Grace period between starting the exit animation and unmounting the toast. */
const EXIT_MS = 180;

function defaultDuration(variant: ToastVariant): number | null {
  return variant === "loading" ? null : 4000;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const idSeq = useRef(0);

  const clearTimer = useCallback((id: string) => {
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  const remove = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Play the exit animation, then unmount. Timeout-based rather than tied to
  // animationend so removal stays deterministic when reduced motion disables it.
  const dismiss = useCallback(
    (id: string) => {
      clearTimer(id);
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
      if (duration != null) {
        timers.current.set(
          id,
          setTimeout(() => dismiss(id), duration),
        );
      }
    },
    [clearTimer, dismiss],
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
      {children}
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  const { inset: keyboardInset, timing: keyboardTiming } = useKeyboardMotion();
  if (toasts.length === 0) return null;
  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-[70] flex flex-col items-center gap-2 px-4 [--toast-gap:0.75rem] desktop:[--toast-gap:1.25rem]"
      style={{
        // Sit above whatever holds the bottom edge, the same way BottomToolDock
        // does: the keyboard or the home bar plus a phone page's bottom bar,
        // then the keyboard toolbar. Each is 0 when it is not on screen.
        bottom: `calc(var(--toast-gap) + max(${keyboardInset}px, var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)) + var(--editor-bottom-bar-height, 0px)) + var(--keyboard-toolbar-height, 0px))`,
        transition: keyboardTiming && `bottom ${keyboardTiming}`,
      }}
      role="region"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <ToastRow
          key={toast.id}
          toast={toast}
          onDismiss={() => onDismiss(toast.id)}
        />
      ))}
    </div>
  );
}

function ToastRow({
  toast,
  onDismiss,
}: {
  toast: ToastItem;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const isError = toast.variant === "error";
  return (
    <div
      data-state={toast.open ? "open" : "closed"}
      className={clsx(
        // A floating panel with no scrim: panel fill, hairline, soft drop.
        // Always grey; an error is told by its icon and its words.
        "surface-popup chrome-text pointer-events-auto flex min-h-(--control-h-lg) max-w-[min(92vw,26rem)] items-center gap-2.5 rounded-popup py-1.5 ps-3.5 pe-2.5 text-foreground duration-150 mobile:ps-5 mobile:pe-1.5",
        // Material: a snackbar. It runs the width of the screen 16px in from
        // the sides (the viewport's own padding), 48px tall with 4px corners,
        // the message 14/20 at the start and its buttons at the end.
        "material:min-h-12 material:w-full material:max-w-[600px] material:gap-3 material:rounded-[4px] material:py-0 material:ps-4 material:pe-1 material:text-[14px] material:leading-5 material:shadow-raised-3",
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
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            toast.action?.onClick();
            onDismiss();
          }}
          className={clsx(
            "h-(--control-h-sm) shrink-0 cursor-pointer rounded-(--radius-button-sm) px-2.5 font-semibold text-foreground transition-colors mobile:h-11 mobile:px-3.5",
            // Material: a text button.
            "material:h-12 material:px-3 material:font-medium material:text-accent-text",
            "hover:bg-hover press-fill outline-hidden focus-visible:ring-3 focus-visible:ring-ring",
          )}
        >
          {toast.action.label}
        </button>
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

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  invariant(context, "useToast must be used within a ToastProvider");
  return context;
}
