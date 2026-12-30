import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { createPage, getCalendarPages } from "@/app/api/pages.api";
import { useDateTimePrefs } from "@/app/contexts/DateTimePrefsContext";
import { useSpaces } from "@/app/contexts/SpaceContext";
import { useNewPageSpaceId } from "@/app/hooks/useNewPageSpaceId";
import { getHour12, getResolvedTimezone } from "@/lib/dateTimePreferences";
import { getBridge, type TasferBridge } from "@/platform/bridge";
import {
  WIDGET_HORIZON_MS,
  buildWidgetAgenda,
  parseWidgetAction,
} from "./agenda";

const HOUR_MS = 60 * 60_000;

/** The event the native shell sends when a widget was tapped. */
const WIDGET_ACTION_EVENT = "tasfer:widget-action";

/** The query flag the calendar reads to start a new event (see `useNewEventLink`). */
export const NEW_EVENT_PARAM = "new";

type WidgetBridge = NonNullable<TasferBridge["widget"]>;

/**
 * Keeps the phone's widgets in step with the calendar, and does what a tapped
 * widget asked for. Renders nothing, and does nothing on a shell that has no
 * widgets.
 */
export function WidgetSync({ onNewPage }: WidgetSyncProps) {
  const widget = getBridge()?.widget;
  return widget ? <WidgetSyncOn widget={widget} onNewPage={onNewPage} /> : null;
}

interface WidgetSyncProps {
  /**
   * Open the sheet that asks where a new page goes — the phone's new-page
   * button. Left out where there is no such sheet (a wide screen); the page
   * is then made next to the one on screen, as the command palette does.
   */
  onNewPage?: () => void;
}

function WidgetSyncOn({
  widget,
  onNewPage,
}: WidgetSyncProps & { widget: WidgetBridge }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { firstSpaceId } = useSpaces();
  const newPageSpaceId = useNewPageSpaceId();
  const dateTimePrefs = useDateTimePrefs();

  // The hour the saved list starts at. Advanced on the hour and whenever the
  // app comes back to the foreground, so what the widget holds reaches a full
  // horizon ahead of the last time the app was open.
  const [hour, setHour] = useState(() => Math.floor(Date.now() / HOUR_MS));
  useEffect(() => {
    const refresh = () => setHour(Math.floor(Date.now() / HOUR_MS));
    const timer = setInterval(refresh, HOUR_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // A day back, so an event that started yesterday and is still running is in
  // the result. Under the calendar's key, so every change that refreshes the
  // grid — local edits and peers' alike — refreshes the widgets too.
  const start = hour * HOUR_MS - 24 * HOUR_MS;
  const end = hour * HOUR_MS + WIDGET_HORIZON_MS + HOUR_MS;
  const { data: events } = useQuery({
    queryKey: ["calendar-pages", { widget: true, start, end }],
    queryFn: () => getCalendarPages(start, end),
  });

  useEffect(() => {
    if (!events) return;
    const agenda = buildWidgetAgenda(
      events,
      Date.now(),
      getResolvedTimezone(),
      getHour12(),
      t("common.untitled", "Untitled"),
    );
    void widget.setAgenda(JSON.stringify(agenda));
  }, [events, dateTimePrefs, i18n.language, t, widget]);

  // The newest handler, so the listener below is added once: the shell hands
  // over a tap that launched the app as soon as it hears `ready`, and a
  // second `ready` would be a second listener for the same tap.
  const run = useRef<(link: string) => void>(() => {});
  run.current = (link) => {
    const action = parseWidgetAction(link);
    if (!action) return;
    if (action.kind === "open") {
      navigate(action.route);
    } else if (action.kind === "newEvent") {
      navigate(`/calendar?${NEW_EVENT_PARAM}=1`);
    } else if (onNewPage) {
      onNewPage();
    } else if (newPageSpaceId) {
      void createPage({ title: "", parentId: null, spaceId: newPageSpaceId })
        .then((page) => {
          void queryClient.invalidateQueries({ queryKey: ["pages"] });
          navigate(`/page/${page.id}`);
        })
        .catch((err) => console.warn("[Widgets] could not start a page:", err));
    }
  };

  // Wait for a space before saying `ready`: a "new page" tap that launched
  // the app has nowhere to put the page until the spaces have loaded.
  const canAct = firstSpaceId !== null;
  useEffect(() => {
    if (!canAct) return;
    const onAction = (event: Event) => {
      // Tells the shell the link was taken; it keeps one nobody took.
      event.preventDefault();
      const link = (event as CustomEvent<unknown>).detail;
      if (typeof link === "string") run.current(link);
    };
    window.addEventListener(WIDGET_ACTION_EVENT, onAction);
    widget.ready();
    return () => window.removeEventListener(WIDGET_ACTION_EVENT, onAction);
  }, [canAct, widget]);

  return null;
}
