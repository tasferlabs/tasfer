import * as React from "react";
import { readMenu, unfoldMenu } from "./menuFromDom";
import { getNativeUi, type NativeAnchor } from "./nativeUi";

/**
 * Lets the system draw a menu in place of the web one.
 *
 * Used by the shared menu components (`components/ui/dropdown-menu.tsx`,
 * `context-menu.tsx`) on their content element. Where the shell has no system
 * menu — browsers, desktop, Android today — `hidden` is always false and
 * nothing else happens.
 *
 * Where it has one, the web menu mounts hidden, its rows are read
 * (`menuFromDom.ts`) and handed to the shell, and the picked row is clicked
 * for real, so every handler runs exactly as it does on the web. A menu the
 * system cannot draw is simply shown.
 *
 * @param getAnchor where the menu hangs from, given the content element
 * @param close     closes the web menu; called after a pick or a dismissal
 */
export function useNativeMenu(
  getAnchor: (content: HTMLElement) => NativeAnchor | null,
  close: (content: HTMLElement) => void,
): { ref: React.RefCallback<HTMLElement>; hidden: boolean } {
  const show = getNativeUi()?.showMenu;
  const [hidden, setHidden] = React.useState(!!show);
  const [content, setContent] = React.useState<HTMLElement | null>(null);

  const latest = React.useRef({ getAnchor, close });
  React.useEffect(() => {
    latest.current = { getAnchor, close };
  });

  React.useEffect(() => {
    if (!show || !content) return;
    let cancelled = false;
    void (async () => {
      // Wait a frame: a mount that is thrown away at once (React's strict
      // mode) must not touch the menu or ask the shell for anything.
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      if (cancelled) return;
      await unfoldMenu(content);
      if (cancelled) return;
      const menu = readMenu(content);
      const anchor = latest.current.getAnchor(content);
      if (!menu || !anchor) {
        setHidden(false);
        return;
      }
      const id = await show({ model: menu.model, anchor });
      if (cancelled) return;
      if (id) menu.targets.get(id)?.click();
      // Most rows close the menu themselves. Give that a frame, then close
      // what is still open (a dismissal, or a row that only flips a setting).
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      if (!cancelled && content.isConnected) latest.current.close(content);
    })();
    return () => {
      cancelled = true;
    };
  }, [show, content]);

  return { ref: setContent, hidden };
}

/** Rectangle of an element, as the shell wants it. */
export function anchorOf(el: Element): NativeAnchor {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

/** Use two refs on one element. */
export function mergeRefs<T>(
  ...refs: (React.Ref<T> | undefined)[]
): React.RefCallback<T> {
  return (value) => {
    for (const ref of refs) {
      if (typeof ref === "function") ref(value);
      else if (ref) (ref as React.RefObject<T | null>).current = value;
    }
  };
}
