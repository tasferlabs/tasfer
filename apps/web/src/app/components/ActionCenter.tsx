import { isApplePlatform } from "@tasfer/editor";
import { ShortcutKeys } from "./ShortcutKeys";
import { Command } from "cmdk";
import { AnimatePresence, motion } from "framer-motion";
import {
  Archive,
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpFromLine,
  Calendar,
  CalendarCheck,
  Folder,
  FoldHorizontal,
  History,
  LetterText,
  MonitorSmartphone,
  Moon,
  PanelLeft,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Share,
  SpellCheck,
  SquarePen,
  Sun,
  SunMoon,
  TextSearch,
  Type,
  UnfoldHorizontal,
  UserPlus,
  X,
} from "lucide-react";
import { TimelineIcon } from "./TimelineIcon";
import { AddSpaceIcon } from "./AddSpaceIcon";
import { useExportDialog } from "./ExportDialogProvider";
import { useImportDialog } from "./ImportDialogProvider";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useCreatePage, useSearchPages, type ISearchPage } from "../api/pages.api";
import { TitlePreview } from "../TitlePreview";
import { NEW_PAGE_IN_PREFIX } from "../appMenu/model";
import { useAppMenu } from "../appMenu/useAppMenu";
import { useActionCenter } from "../contexts/ActionCenterContext";
import { usePageSettings } from "../contexts/PageSettingsContext";
import { useSpaces } from "../contexts/SpaceContext";
import {
  useNewPageSpaceId,
  useOpenPageSpaceId,
} from "../hooks/useNewPageSpaceId";
import { useVersion } from "../contexts/VersionContext";
import { useToast } from "./Toast";
import { useTheme } from "../hooks/useTheme";
import { useQueryClient } from "@tanstack/react-query";
import useMobileLayout from "../hooks/useMobileLayout";
import usePhoneLook from "../hooks/usePhoneLook";
import { useKeyboardMotion } from "../hooks/useKeyboardInset";
import { frecencyBoost, frecencyValue, scoreMatch } from "@/lib/actionRanking";
import {
  PALETTE_USAGE_PREF_PREFIX,
  readPaletteUsage,
  recordPaletteUse,
} from "@/lib/paletteUsage";
import { usePrefEntries } from "@/lib/usePrefEntries";
import { useOwnPrefsStore } from "../contexts/OwnPrefsContext";
import { SPELL_PREF_KEYS } from "@/spell/personalDictionary";
import { useSpellService, useSpellSetting } from "@/spell/SpellProvider";
import { Button } from "@/components/ui/button";
import { fullscreenChromeBarStyle } from "@/lib/fullscreenChrome";
import { detectAdapter } from "@/platform";

/** Desktop group: a small quiet label over plain rows. */
const groupClass =
  "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[length:var(--chrome-size-xs)] [&_[cmdk-group-heading]]:leading-(--chrome-leading-xs) [&_[cmdk-group-heading]]:text-muted-foreground";

/** Material: the rows are tiles 2px apart with no card behind them, under a
    small grey label that lines up with the tiles' text. */
const materialCardClass =
  "material:[&_[cmdk-group-items]]:gap-0.5 material:[&_[cmdk-group-items]]:bg-transparent material:[&_[cmdk-group-items]]:shadow-none material:[&_[cmdk-group-heading]]:px-4 material:[&_[cmdk-group-heading]]:text-[length:var(--chrome-size-sm)] material:[&_[cmdk-group-heading]]:leading-(--chrome-leading-sm) material:[&_[cmdk-group-heading]]:font-medium material:[&_[cmdk-group-heading]]:text-muted-foreground";

/** What every phone group shares: its rows sit in one curved card. */
const mobileCardClass = `[&_[cmdk-group-items]]:flex [&_[cmdk-group-items]]:flex-col [&_[cmdk-group-items]]:overflow-hidden [&_[cmdk-group-items]]:rounded-card [&_[cmdk-group-items]]:bg-panel [&_[cmdk-group-items]]:shadow-edge ${materialCardClass}`;

/** Phone group: a bold section title over the card. On Material the label is
    a 48px band and the groups follow each other with no extra gap. */
const mobileGroupClass = `${mobileCardClass} [&+[cmdk-group]]:mt-[22px] [&_[cmdk-group-heading]]:px-1 [&_[cmdk-group-heading]]:pb-2 [&_[cmdk-group-heading]]:text-[20px] [&_[cmdk-group-heading]]:leading-[25px] [&_[cmdk-group-heading]]:font-bold material:[&+[cmdk-group]]:mt-0 material:[&_[cmdk-group-heading]]:pt-[18px] material:[&_[cmdk-group-heading]]:pb-[10px]`;

/** Phone group on a short (landscape) viewport: the small grey section label. */
const compactMobileGroupClass = `${mobileCardClass} [&+[cmdk-group]]:mt-3 [&_[cmdk-group-heading]]:px-4 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[13px] [&_[cmdk-group-heading]]:leading-[18px] [&_[cmdk-group-heading]]:text-muted-foreground`;

/** A result row. cmdk marks the active one with `data-selected`, which the
    shared `list-row` already paints as the selected fill. */
const itemClass = "list-row cursor-pointer select-none";

/** Phone, nothing typed yet: the lists are drawn with no row picked out, so
    the keyboard's current row keeps the plain look until it is pressed. On
    Material the plain look is the tile's own fill. */
const mobileIdleItemClass = `${itemClass} mobile:data-[selected=true]:not-active:bg-transparent material:data-[selected=true]:not-active:bg-tile mobile:data-[selected=true]:font-normal`;

/** Mobile rows on a short (landscape) viewport, where the keyboard eats the list. */
const compactMobileItemClass = `${itemClass} mobile:min-h-11 mobile:py-1.5 material:min-h-12`;

/** Top offset of the desktop dialog — 20% of the viewport, bounded on both ends. */
const DIALOG_TOP = "clamp(1rem, 20dvh, 10rem)";
const DIALOG_TOP_CLASS = "top-[clamp(1rem,20dvh,10rem)]";

/** Most recent pages to surface when the palette opens with no query. */
const RECENT_LIMIT = 7;

/** A quick-action row, defined as data so it can be ranked alongside pages. */
interface ActionItem {
  /** Stable id, also used as the cmdk value and frecency key. */
  id: string;
  label: string;
  keywords: string[];
  icon: ReactNode;
  run: () => void;
  /**
   * The action shows something over the screen it was asked from (a sheet),
   * so the phone's sidebar stays where it is underneath.
   */
  keepSidebar?: boolean;
  /** Set on an action that works on the open page; it is listed under
      "This Page" instead of with the app-wide actions. */
  onPage?: boolean;
}

/** A page or action with its computed relevance score for the current query. */
type ScoredPage = { page: ISearchPage; id: string; score: number };
type ScoredAction = { action: ActionItem; id: string; score: number };

/**
 * Best text-match score for a page across its title and breadcrumb path, with a
 * body-match fallback. A page the engine returned always scores above zero so a
 * body-only hit is never silently dropped from the list.
 */
function scorePage(page: ISearchPage, query: string): number {
  let score = scoreMatch(page.title ?? "", query);
  if (page.path) {
    for (const seg of page.path) {
      score = Math.max(score, scoreMatch(seg.title, query) * 0.6);
    }
  }
  if (page.snippet) score = Math.max(score, 0.4);
  // The engine only returns pages that matched something; keep them visible.
  return Math.max(score, 0.15);
}

/** Best text-match score for an action across its label and keywords. */
function scoreAction(action: ActionItem, query: string): number {
  let score = scoreMatch(action.label, query);
  for (const kw of action.keywords) {
    score = Math.max(score, scoreMatch(kw, query) * 0.9);
  }
  return score;
}

/**
 * A body-match preview: the excerpt from the engine with each occurrence of the
 * query highlighted. Matching is case-insensitive and mirrors the engine's own
 * substring search, so the highlighted spans always line up with why the page
 * was returned.
 */
function MatchSnippet({ snippet, query }: { snippet: string; query: string }) {
  const q = query.trim();
  const parts: ReactNode[] = [];
  if (q) {
    const lower = snippet.toLowerCase();
    const lq = q.toLowerCase();
    let i = 0;
    let key = 0;
    while (i < snippet.length) {
      const idx = lower.indexOf(lq, i);
      if (idx < 0) {
        parts.push(snippet.slice(i));
        break;
      }
      if (idx > i) parts.push(snippet.slice(i, idx));
      parts.push(
        <mark
          key={key++}
          className="rounded-[2px] bg-primary/20 px-0.5 font-medium text-foreground"
        >
          {snippet.slice(idx, idx + q.length)}
        </mark>,
      );
      i = idx + q.length;
    }
  } else {
    parts.push(snippet);
  }
  return (
    <div className="chrome-text-sm truncate text-muted-foreground">{parts}</div>
  );
}

export function ActionCenter({
  onRun,
  onOpenSettings,
  onNewPage,
  onNewSpace,
  onLinkDevice,
  onInviteMembers,
  sidebar,
}: {
  /** Called when a page or action is picked, before it runs. */
  onRun?: () => void;
  /** Where Settings is not a page (a phone), how to show it instead. */
  onOpenSettings?: () => void;
  /**
   * Where a new page first asks where it goes (a phone), how to ask. Without
   * it the page is made right away, next to the one on screen.
   */
  onNewPage?: () => void;
  /** Opens the dialog that makes a space. */
  onNewSpace?: () => void;
  /** Opens the dialog that links another of the person's devices. */
  onLinkDevice?: () => void;
  /** Opens the invite dialog for a shared space. */
  onInviteMembers?: (spaceId: string) => void;
  /** The sidebar and how to flip it. Left out where there is none to hide. */
  sidebar?: { open: boolean; toggle: () => void };
}) {
  const { open, setOpen, pageCommands } = useActionCenter();
  const {
    fontStyle,
    setFontStyle,
    editorWidth,
    setEditorWidth,
    showWordCount,
    setShowWordCount,
  } = usePageSettings();
  const [search, setSearch] = useState("");
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { spaces } = useSpaces();
  const newPageSpaceId = useNewPageSpaceId();
  const { theme, setTheme, effectiveTheme } = useTheme();
  const { openImport } = useImportDialog();
  const { openExportAll } = useExportDialog();
  const queryClient = useQueryClient();
  const { isMobile, isShort } = useMobileLayout();
  // Material docks the field to the top as the app bar; Apple floats it at
  // the bottom. The rest of the difference is CSS.
  const material = usePhoneLook() === "material";
  const { inset: keyboardInset, timing: keyboardTiming } = useKeyboardMotion();
  const { checkForUpdate } = useVersion();
  const { toast } = useToast();

  // Spelling is the same synced setting the Settings page writes, so the
  // switch there and this row always agree — on every device. The service is
  // null where spelling has no prefs store to write to, and then there is no
  // toggle to offer.
  const spellService = useSpellService();
  const spellEnabled = useSpellSetting<boolean>(SPELL_PREF_KEYS.enabled, true);

  // Desktop-only action: the web build updates through the service worker and
  // the mobile builds through their app stores, neither of which the user can
  // ask for from here.
  const isDesktop = detectAdapter() === "electron";

  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Per-item usage stats, added up across the person's devices and updated on
  // each selection; drives the frecency component of the ranking so
  // frequently-used items float up.
  const ownPrefs = useOwnPrefsStore();
  const usageEntries = usePrefEntries(ownPrefs, PALETTE_USAGE_PREF_PREFIX);
  const frecency = useMemo(
    () => readPaletteUsage(ownPrefs),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `usageEntries` is the trigger
    [ownPrefs, usageEntries],
  );

  // The palette searches every space, not just the one new pages land in —
  // the sidebar lists all spaces at once, so a page the user can see there
  // must be reachable from here.
  const { data: pages } = useSearchPages(search, { enabled: open });

  // Name the owning space in the breadcrumb only when there is more than one;
  // with a single space it would repeat on every row and say nothing.
  const spaceNames = useMemo(() => {
    if (spaces.length < 2) return null;
    return new Map(spaces.map((s) => [s.id, s.name]));
  }, [spaces]);

  const createPage = useCreatePage({
    onSuccess: (page) => {
      queryClient.invalidateQueries({ queryKey: ["pages"] });
      navigate(`/page/${page.id}`);
    },
  });

  // With no space there is nowhere to ask about.
  const askWhereNewPageGoes = !!onNewPage && spaces.length > 0;
  // Where nothing asks, the page is made next to the one on screen. With
  // several spaces and no page open it has no obvious home, so the action is
  // left out and each space's own add button in the sidebar does it.
  const openPageSpaceId = useOpenPageSpaceId();
  const canMakeNewPage =
    askWhereNewPageGoes || spaces.length === 1 || !!openPageSpaceId;

  const bumpFrecency = useCallback(
    (id: string) => recordPaletteUse(ownPrefs, id),
    [ownPrefs],
  );

  const runAction = useCallback(
    (id: string, fn: () => void, keepSidebar = false) => {
      bumpFrecency(id);
      setOpen(false);
      if (!keepSidebar) onRun?.();
      fn();
    },
    [bumpFrecency, onRun],
  );

  // One toast carries the whole check: it opens as "checking" and is updated in
  // place with the outcome. The "up to date" case is the reason this reports at
  // all — it produces no banner and would otherwise look like nothing happened.
  const runUpdateCheck = useCallback(async () => {
    const handle = toast.loading(
      t("update.checking", "Checking for updates…"),
    );
    const outcome = await checkForUpdate();
    switch (outcome.status) {
      case "available":
        handle.update({
          variant: "success",
          message: outcome.version
            ? t(
                "update.checkFoundVersion",
                "Version {{version}} is downloading in the background",
                { version: outcome.version },
              )
            : t(
                "update.checkFound",
                "A new version is downloading in the background",
              ),
        });
        break;
      case "downloaded":
        handle.update({
          variant: "success",
          message: outcome.version
            ? t("update.readyDescVersion", "Restart to install {{version}}", {
                version: outcome.version,
              })
            : t("update.readyDesc", "Restart to finish installing."),
        });
        break;
      case "up-to-date":
        handle.update({
          variant: "success",
          message: t("update.upToDate", "You're on the latest version"),
        });
        break;
      case "unsupported":
        handle.update({
          variant: "default",
          message: t(
            "update.checkUnsupported",
            "This installation doesn't update itself",
          ),
        });
        break;
      case "error":
        handle.update({
          variant: "error",
          message: t("update.checkFailed", "Couldn't check for updates"),
        });
        break;
    }
  }, [toast, t, checkForUpdate]);

  const actions = useMemo<ActionItem[]>(() => {
    const newPage: ActionItem = {
      id: "new-page",
      label: t("page.newPageTitle", "New Page"),
      keywords: [
        "create",
        t("common.createKw", "create"),
        "new",
        t("common.newKw", "new"),
        "page",
        t("common.pageKw", "page"),
        "add",
        t("common.add", "add"),
      ],
      // Phone draws the compose glyph (Material's is the pencil); desktop
      // keeps the plus.
      icon: material ? (
        <Pencil size={16} />
      ) : isMobile ? (
        <SquarePen size={16} />
      ) : (
        <Plus size={16} />
      ),
      // On a phone the same sheet as the sidebar's new-page button, over
      // whatever the palette was opened from.
      keepSidebar: askWhereNewPageGoes,
      run: () => {
        if (askWhereNewPageGoes) onNewPage();
        else if (newPageSpaceId)
          createPage.mutate({
            title: "",
            parentId: null,
            spaceId: newPageSpaceId,
          });
      },
    };
    const items: ActionItem[] = [
      ...(canMakeNewPage ? [newPage] : []),
      {
        id: "calendar",
        label: t("nav.goToCalendar", "Go to Calendar"),
        keywords: [
          "calendar",
          t("calendar.calendarKw", "calendar"),
          "schedule",
          t("calendar.scheduleKw", "schedule"),
          "events",
          t("calendar.eventsKw", "events"),
        ],
        icon: <Calendar size={16} />,
        run: () => navigate("/calendar"),
      },
      {
        id: "calendar-today",
        label: t("palette.goToToday", "Go to Today"),
        keywords: [
          "today",
          t("palette.todayKw", "today"),
          "calendar",
          t("calendar.calendarKw", "calendar"),
          "now",
        ],
        icon: <CalendarCheck size={16} />,
        // The calendar reads the request and moves to today, also when it is
        // already open on another day.
        run: () => navigate("/calendar", { state: { today: Date.now() } }),
      },
      {
        id: "timeline",
        label: t("nav.goToTimeline", "Go to Timeline"),
        keywords: [
          "timeline",
          t("timeline.timelineKw", "timeline"),
          "history",
          t("timeline.historyKw", "history"),
          "archive",
          "trash",
          t("common.trashKw", "trash"),
          t("common.archiveKw", "archive"),
          "deleted",
          t("common.deletedKw", "deleted"),
        ],
        icon: <TimelineIcon size={16} />,
        run: () => navigate("/timeline"),
      },
      {
        id: "settings",
        label: t("nav.goToSettings", "Go to Settings"),
        keywords: [
          "settings",
          t("settings.settingsKw", "settings"),
          "preferences",
          t("settings.preferencesKw", "preferences"),
          "account",
          t("common.account", "account"),
          "spelling",
          t("settings.spelling.spellingKw", "spelling"),
          "spellcheck",
          t("settings.spelling.spellcheckKw", "spellcheck"),
          "dictionary",
          t("settings.spelling.dictionaryKw", "dictionary"),
          "typo",
          t("settings.spelling.typoKw", "typo"),
        ],
        icon: <Settings size={16} />,
        run: () =>
          onOpenSettings ? onOpenSettings() : navigate("/settings"),
      },
      {
        id: "toggle-theme",
        label:
          effectiveTheme === "dark"
            ? t("settings.theme.switchToLight", "Switch to Light Mode")
            : t("settings.theme.switchToDark", "Switch to Dark Mode"),
        keywords: [
          "theme",
          t("settings.theme.themeKw", "theme"),
          "dark",
          t("settings.theme.darkKw", "dark"),
          "light",
          t("settings.theme.lightKw", "light"),
          "mode",
          t("settings.theme.modeKw", "mode"),
          "appearance",
          t("settings.appearanceKw", "appearance"),
        ],
        icon: effectiveTheme === "dark" ? <Sun size={16} /> : <Moon size={16} />,
        run: () => setTheme(effectiveTheme === "dark" ? "light" : "dark"),
      },
    ];

    if (theme !== "system") {
      items.push({
        id: "system-theme",
        label: t("palette.useSystemTheme", "Use System Theme"),
        keywords: [
          "theme",
          t("settings.theme.themeKw", "theme"),
          "system",
          t("palette.systemKw", "system"),
          "auto",
          "automatic",
          t("palette.automaticKw", "automatic"),
          "appearance",
          t("settings.appearanceKw", "appearance"),
        ],
        icon: <SunMoon size={16} />,
        run: () => setTheme("system"),
      });
    }

    if (spellService) {
      items.push({
        id: "toggle-spellcheck",
        label: spellEnabled.value
          ? t("settings.spelling.turnOff", "Turn Off Spell Check")
          : t("settings.spelling.turnOn", "Turn On Spell Check"),
        keywords: [
          "spelling",
          t("settings.spelling.spellingKw", "spelling"),
          "spellcheck",
          t("settings.spelling.spellcheckKw", "spellcheck"),
          "typo",
          t("settings.spelling.typoKw", "typo"),
          "enable",
          t("common.enableKw", "enable"),
          "disable",
          t("common.disableKw", "disable"),
          "toggle",
          t("common.toggleKw", "toggle"),
        ],
        icon: <SpellCheck size={16} />,
        // Through the service, not the pref: switching it back on also has to
        // wake the worker, which `setEnabled` does and a bare write does not.
        run: () => spellService.setEnabled(!spellEnabled.value),
      });
    }

    if (isDesktop) {
      items.push({
        id: "check-updates",
        label: t("update.checkForUpdates", "Check for Updates"),
        keywords: [
          "update",
          t("update.updateKw", "update"),
          "upgrade",
          t("update.upgradeKw", "upgrade"),
          "version",
          t("update.versionKw", "version"),
          "check",
          t("update.checkKw", "check"),
          "release",
        ],
        icon: <RefreshCw size={16} />,
        run: () => void runUpdateCheck(),
      });
    }

    if (sidebar) {
      items.push({
        id: "toggle-sidebar",
        label: sidebar.open
          ? t("palette.hideSidebar", "Hide Sidebar")
          : t("palette.showSidebar", "Show Sidebar"),
        keywords: [
          "sidebar",
          t("palette.sidebarKw", "sidebar"),
          "panel",
          "show",
          t("palette.showKw", "show"),
          "hide",
          t("palette.hideKw", "hide"),
          "toggle",
          t("common.toggleKw", "toggle"),
        ],
        icon: <PanelLeft size={16} className="rtl:-scale-x-100" />,
        run: sidebar.toggle,
      });
    }

    // These open a dialog over whatever is on screen, so a phone's sidebar
    // stays where it is underneath.
    if (onNewSpace) {
      items.push({
        id: "new-space",
        keepSidebar: true,
        label: t("palette.newSpace", "New Space"),
        keywords: [
          "space",
          t("common.spaceKw", "space"),
          "workspace",
          "create",
          t("common.createKw", "create"),
          "new",
          t("common.newKw", "new"),
          "add",
          t("common.add", "add"),
        ],
        icon: <AddSpaceIcon size={16} />,
        run: onNewSpace,
      });
    }
    if (onLinkDevice) {
      items.push({
        id: "link-device",
        keepSidebar: true,
        label: t("palette.linkDevice", "Link a Device"),
        keywords: [
          "device",
          t("palette.deviceKw", "device"),
          "link",
          t("palette.linkKw", "link"),
          "sync",
          t("palette.syncKw", "sync"),
          "pair",
          "phone",
          "connect",
        ],
        icon: <MonitorSmartphone size={16} />,
        run: onLinkDevice,
      });
    }
    if (onInviteMembers) {
      // Only a shared space has members to invite. With several, each gets
      // its own row, named, so searching a space's name finds it.
      const shared = spaces.filter((space) => !space.personal);
      for (const space of shared) {
        items.push({
          id: `invite-members:${space.id}`,
          keepSidebar: true,
          label:
            shared.length === 1
              ? t("palette.inviteMembers", "Invite Members")
              : t("palette.inviteMembersTo", "Invite Members to {{space}}", {
                  space: space.name || t("common.untitled", "Untitled"),
                  // React escapes the label; escaping it here too would show
                  // a name's "&" as "&amp;".
                  interpolation: { escapeValue: false },
                }),
          keywords: [
            "invite",
            t("palette.inviteKw", "invite"),
            "members",
            t("palette.membersKw", "members"),
            "share",
            t("palette.shareKw", "share"),
            "people",
            "collaborate",
          ],
          icon: <UserPlus size={16} />,
          run: () => onInviteMembers(space.id),
        });
      }
    }
    items.push({
      id: "import",
      keepSidebar: true,
      label: t("palette.importPages", "Import Pages"),
      keywords: [
        "import",
        t("palette.importKw", "import"),
        "upload",
        t("blocks.uploadKw", "upload"),
        "markdown",
        "zip",
        "files",
      ],
      icon: <ArrowDownToLine size={16} />,
      // No space is picked for them: the dialog asks where the pages go.
      run: () => openImport(),
    });
    items.push({
      id: "export-all",
      keepSidebar: true,
      label: t("palette.exportAllPages", "Export All Pages"),
      keywords: [
        "export",
        t("palette.exportKw", "export"),
        "download",
        t("palette.downloadKw", "download"),
        "backup",
        t("palette.backupKw", "backup"),
        "zip",
        "all",
      ],
      icon: <ArrowUpFromLine size={16} />,
      run: openExportAll,
    });

    // The open page's own actions: the same ones its menu has, so they run
    // the menu's dialogs and follow its rules. A view-only page hands over
    // fewer of them.
    if (pageCommands) {
      const { find, move, exportPage, rename, versionHistory, archive } =
        pageCommands;
      const pageKw = ["page", t("common.pageKw", "page")];
      if (find) {
        items.push({
          id: "this-page:find",
          onPage: true,
          label: t("palette.findInPage", "Find in Page"),
          keywords: [
            ...pageKw,
            "find",
            t("palette.findKw", "find"),
            "search",
            t("palette.searchKw", "search"),
          ],
          icon: <TextSearch size={16} />,
          run: find,
        });
      }
      if (move) {
        items.push({
          id: "this-page:move",
          onPage: true,
          label: t("palette.movePage", "Move Page"),
          keywords: [...pageKw, "move", t("palette.moveKw", "move")],
          icon: <Folder size={16} />,
          run: move,
        });
      }
      items.push({
        id: "this-page:export",
        onPage: true,
        label: t("palette.exportPage", "Export Page"),
        keywords: [
          ...pageKw,
          "export",
          t("palette.exportKw", "export"),
          "download",
          t("palette.downloadKw", "download"),
          "pdf",
          "markdown",
        ],
        icon: <Share size={16} />,
        run: exportPage,
      });
      if (rename) {
        items.push({
          id: "this-page:rename",
          onPage: true,
          label: t("palette.renamePage", "Rename Page"),
          keywords: [
            ...pageKw,
            "rename",
            t("palette.renameKw", "rename"),
            "title",
            t("palette.titleKw", "title"),
          ],
          icon: <Pencil size={16} />,
          run: rename,
        });
      }
      items.push({
        id: "this-page:version-history",
        onPage: true,
        label: t("palette.versionHistory", "Version History"),
        keywords: [
          ...pageKw,
          "version",
          t("update.versionKw", "version"),
          "history",
          t("timeline.historyKw", "history"),
          "restore",
          t("palette.restoreKw", "restore"),
        ],
        icon: <History size={16} />,
        run: versionHistory,
      });
      // A phone's page already fills the screen, so it has no width to pick.
      if (!isMobile) {
        const wide = editorWidth === "wide";
        items.push({
          id: "this-page:toggle-width",
          onPage: true,
          label: wide
            ? t("palette.switchToNarrowWidth", "Switch to Narrow Width")
            : t("palette.switchToFullWidth", "Switch to Full Width"),
          keywords: [
            ...pageKw,
            "width",
            t("palette.widthKw", "width"),
            "wide",
            t("palette.wideKw", "wide"),
            "full",
            "narrow",
            t("palette.narrowKw", "narrow"),
          ],
          icon: wide ? (
            <FoldHorizontal size={16} />
          ) : (
            <UnfoldHorizontal size={16} />
          ),
          run: () => setEditorWidth(wide ? "narrow" : "wide"),
        });
      }
      const serif = fontStyle === "serif";
      items.push({
        id: "this-page:toggle-font",
        onPage: true,
        label: serif
          ? t("palette.switchToDefaultFont", "Switch to Default Font")
          : t("palette.switchToSerifFont", "Switch to Serif Font"),
        keywords: [
          ...pageKw,
          "font",
          t("palette.fontKw", "font"),
          "serif",
          t("palette.serifKw", "serif"),
          "sans",
        ],
        icon: <Type size={16} />,
        run: () => setFontStyle(serif ? "default" : "serif"),
      });
      items.push({
        id: "this-page:toggle-word-count",
        onPage: true,
        label: showWordCount
          ? t("palette.hideWordCount", "Hide Word Count")
          : t("palette.showWordCount", "Show Word Count"),
        keywords: [
          ...pageKw,
          "words",
          t("palette.wordsKw", "words"),
          "count",
          t("palette.countKw", "count"),
          "show",
          t("palette.showKw", "show"),
          "hide",
          t("palette.hideKw", "hide"),
        ],
        icon: <LetterText size={16} />,
        run: () => setShowWordCount(!showWordCount),
      });
      if (archive) {
        items.push({
          id: "this-page:archive",
          onPage: true,
          label: t("page.archivePage", "Archive Page"),
          keywords: [
            ...pageKw,
            "archive",
            t("common.archiveKw", "archive"),
            "delete",
            "trash",
            t("common.trashKw", "trash"),
          ],
          icon: <Archive size={16} />,
          run: archive,
        });
      }
    }

    return items;
  }, [
    t,
    effectiveTheme,
    newPageSpaceId,
    askWhereNewPageGoes,
    canMakeNewPage,
    onNewPage,
    createPage,
    navigate,
    setTheme,
    isDesktop,
    runUpdateCheck,
    spellService,
    spellEnabled,
    isMobile,
    material,
    pageCommands,
    theme,
    sidebar,
    onNewSpace,
    onLinkDevice,
    onInviteMembers,
    spaces,
    openImport,
    openExportAll,
    editorWidth,
    setEditorWidth,
    fontStyle,
    setFontStyle,
    showWordCount,
    setShowWordCount,
  ]);

  // On a Mac the menu bar offers the same actions, plus a new page in each
  // space. The palette leaves those out: they would crowd its list.
  const menuActions = useMemo(
    () => [
      ...actions,
      ...spaces.map((space) => ({
        id: NEW_PAGE_IN_PREFIX + space.id,
        label: t("palette.newPageIn", "New Page in {{space}}", {
          space: space.name || t("common.untitled", "Untitled"),
          interpolation: { escapeValue: false },
        }),
        keepSidebar: false,
        run: () =>
          createPage.mutate({ title: "", parentId: null, spaceId: space.id }),
      })),
    ],
    [actions, spaces, createPage, t],
  );
  useAppMenu({
    actions: menuActions,
    runAction: (id) => {
      const action = menuActions.find((a) => a.id === id);
      if (!action) return;
      if (!action.keepSidebar) onRun?.();
      action.run();
    },
    openSearch: () => setOpen(true),
  });

  // Rank pages and actions for the current query. With a query, every item is
  // scored by text match plus a frecency boost and merged into one ordered
  // list. With no query we split into "recent" pages, the open page's actions
  // and the app-wide actions, each ordered by frecency so the palette opens on
  // what the user reaches for most.
  const { unified, recentPages, pageActions, recentActions } = useMemo(() => {
    const q = search.trim();
    const hasQuery = q.length > 0;
    const now = Date.now();
    const boost = (id: string) => {
      const entry = frecency[id];
      return entry ? frecencyBoost(frecencyValue(entry, now)) : 0;
    };

    const scoredPages: ScoredPage[] = [];
    for (const page of pages ?? []) {
      const id = `page-${page.id}`;
      const base = scorePage(page, q);
      if (hasQuery && base <= 0) continue;
      scoredPages.push({ page, id, score: base + boost(id) });
    }

    const scoredActions: ScoredAction[] = [];
    for (const action of actions) {
      const base = scoreAction(action, q);
      if (hasQuery && base <= 0) continue;
      scoredActions.push({ action, id: action.id, score: base + boost(action.id) });
    }

    if (hasQuery) {
      const merged = [
        ...scoredPages.map((p) => ({ kind: "page" as const, ...p })),
        ...scoredActions.map((a) => ({ kind: "action" as const, ...a })),
      ].sort((a, b) => b.score - a.score);
      return {
        unified: merged,
        recentPages: [],
        pageActions: [],
        recentActions: [],
      };
    }

    // Empty query: pages arrive in recency order from the engine; a stable sort
    // by frecency keeps that order as the tiebreaker.
    scoredPages.sort((a, b) => b.score - a.score);
    scoredActions.sort((a, b) => b.score - a.score);
    return {
      unified: [],
      recentPages: scoredPages.slice(0, RECENT_LIMIT),
      pageActions: scoredActions.filter((a) => a.action.onPage),
      recentActions: scoredActions.filter((a) => !a.action.onPage),
    };
  }, [search, pages, actions, frecency]);

  // Global keyboard shortcut. Matched on the command modifier the platform
  // actually uses (⌘ on Apple, Ctrl elsewhere) and on `code`, so it survives a
  // non-Latin layout — `e.key` is "لا" for this key on an Arabic keyboard.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isCmd = isApplePlatform() ? e.metaKey : e.ctrlKey;
      if (isCmd && e.code === "KeyK") {
        e.preventDefault();
        e.stopPropagation();
        setOpen((prev) => !prev);
      }
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, []);

  // Reset search when closing
  useEffect(() => {
    if (!open) setSearch("");
  }, [open]);

  // Reset scroll when search changes
  useEffect(() => {
    listRef.current?.scrollTo(0, 0);
  }, [search]);

  // Auto-focus input on mobile when opened
  useEffect(() => {
    if (open && isMobile) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open, isMobile]);

  const renderPageItem = (page: ISearchPage, cls: string) => {
    // The body snippet only earns its space when it explains the match. If the
    // title already contains the query, the title is the visible reason and the
    // excerpt is redundant, so show the snippet for body-only matches.
    const q = search.trim().toLowerCase();
    const titleMatched =
      q.length > 0 && (page.title ?? "").toLowerCase().includes(q);
    const spaceName = page.spaceId
      ? spaceNames?.get(page.spaceId)
      : undefined;
    const hasPath = Boolean(spaceName || (page.path && page.path.length > 0));
    const hasSnippet = Boolean(page.snippet && !titleMatched);
    // Material's two-line tile is 72px; a title on its own keeps the 56px one.
    const twoLineClass =
      (hasPath || hasSnippet) && !isShort ? "material:min-h-[72px]" : "";
    return (
    <Command.Item
      key={`page-${page.id}`}
      value={`page-${page.id}`}
      onSelect={() =>
        runAction(`page-${page.id}`, () => navigate(`/page/${page.id}`))
      }
      // Two-line rows: the dot lines up with the title, and on phone the
      // divider starts after the dot. The divider belongs to the row after
      // it, so the inset is set only on a row that follows another.
      // Material centres the dot in the tile, in the 24px slot an icon takes,
      // and has no divider: the inset above would bring it back, so hide it.
      className={`${cls} desktop:py-1 mobile:items-start mobile:py-3 mobile:ps-[18px] mobile:[[cmdk-item]+&]:before:start-[40px] material:items-center material:py-2 material:ps-4 material:[[cmdk-item]+&]:before:hidden ${twoLineClass}`}
    >
      <span
        className="mt-1 inline-block size-2.5 shrink-0 rounded-full mobile:mt-[7px] material:mx-[7px] material:mt-0"
        style={{
          backgroundColor: (() => {
            const c =
              page.color ??
              (page.path &&
                [...page.path].reverse().find((p) => p.color)?.color);
            return c || "var(--page-color-default)";
          })(),
          opacity:
            page.color || (page.path && page.path.some((p) => p.color))
              ? 1
              : 0.3,
        }}
      />
      <div className="flex-1 min-w-0 mobile:flex mobile:flex-col mobile:gap-px material:gap-0">
        <div className="truncate mobile:font-semibold material:font-normal">
          <TitlePreview title={page.title} titleMd={page.titleMd} />
        </div>
        {hasPath && (
          <div className="chrome-text-sm truncate font-normal text-muted-foreground">
            {spaceName}
            {page.path?.map((p, i) => (
              <Fragment key={p.id}>
                {(i > 0 || spaceName) && (isMobile ? " · " : " / ")}
                <TitlePreview
                  title={p.title}
                  titleMd={p.titleMd}
                  mathFontSize={12}
                />
              </Fragment>
            ))}
          </div>
        )}
        {hasSnippet && page.snippet && (
          <MatchSnippet snippet={page.snippet} query={search} />
        )}
      </div>
    </Command.Item>
    );
  };

  const renderActionItem = (action: ActionItem, cls: string) => (
    <Command.Item
      key={action.id}
      value={action.id}
      keywords={action.keywords}
      onSelect={() => runAction(action.id, action.run, action.keepSidebar)}
      className={cls}
      data-icon=""
    >
      {action.icon}
      <span className="min-w-0 flex-1 truncate">{action.label}</span>
    </Command.Item>
  );

  const hasQuery = search.trim().length > 0;

  const renderList = (cls: string, groupCls: string) => {
    if (hasQuery) {
      return (
        <Command.Group
          heading={t("common.results", "Results")}
          className={groupCls}
        >
          {unified.map((item) =>
            item.kind === "page"
              ? renderPageItem(item.page, cls)
              : renderActionItem(item.action, cls),
          )}
        </Command.Group>
      );
    }
    return (
      <>
        {recentPages.length > 0 && (
          <Command.Group
            heading={t("common.recent", "Recent")}
            className={groupCls}
          >
            {recentPages.map((p) => renderPageItem(p.page, cls))}
          </Command.Group>
        )}
        {pageActions.length > 0 && (
          <Command.Group
            heading={t("palette.thisPage", "This Page")}
            className={groupCls}
          >
            {pageActions.map((a) => renderActionItem(a.action, cls))}
          </Command.Group>
        )}
        <Command.Group
          heading={t("common.actions", "Actions")}
          className={groupCls}
        >
          {recentActions.map((a) => renderActionItem(a.action, cls))}
        </Command.Group>
      </>
    );
  };

  if (isMobile) {
    return (
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            // The desktop palette gets its dialog semantics from
            // `Command.Dialog`; this hand-rolled full-screen overlay has to
            // declare them itself. Beyond a11y, it is what tells the editor
            // behind it to stand down — the editor's ⌘F shortcut listens on
            // `document` and skips while a dialog is open, so without this an
            // attached keyboard would open the find bar under the palette.
            role="dialog"
            aria-modal="true"
            aria-label={t("editor.actionCenter", "Action Center")}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8, pointerEvents: "none" }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="fixed inset-0 z-50 bg-background flex flex-col"
            style={{
              paddingTop:
                "var(--safe-area-inset-top, env(safe-area-inset-top, 0px))",
              // Landscape puts the notch on a side edge, so the horizontal
              // insets matter here as much as the vertical ones.
              paddingLeft:
                "var(--safe-area-inset-left, env(safe-area-inset-left, 0px))",
              paddingRight:
                "var(--safe-area-inset-right, env(safe-area-inset-right, 0px))",
              // A `fixed` overlay does not follow the visual viewport, so the
              // keyboard would cover the bottom of the list — reserve its height
              // instead, never less than the home-indicator inset.
              paddingBottom: `max(${keyboardInset}px, var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))`,
              transition:
                keyboardTiming && `padding-bottom ${keyboardTiming}`,
            }}
          >
            {/* A narrow desktop window takes this touch layout, and going
                full-screen escapes the shell's own chrome inset — on macOS the
                traffic lights are drawn over the top of the list, so this
                strip keeps it clear of them. No height off Electron. */}
            <div className="shrink-0" style={fullscreenChromeBarStyle()} />
            <Command
              shouldFilter={false}
              className="relative flex flex-col flex-1 min-h-0"
            >
              {/* Apple: the search field floats at the bottom, riding above
                  the keyboard, with the results scrolling under it. Material:
                  the same field is the top app bar, in the flow above the
                  results, with the back arrow before it. It stays first in the
                  markup so it is first in the focus order. */}
              <div className="absolute inset-x-2.5 bottom-2 z-10 flex items-center gap-2 material:static material:h-16 material:shrink-0 material:gap-0 material:border-b material:border-hairline material:bg-background material:px-1">
                <label className="surface-bar flex h-[46px] min-w-0 flex-1 items-center gap-2 rounded-full ps-4 pe-1 text-muted-foreground material:h-12 material:gap-0 material:rounded-none material:bg-transparent material:ps-1 material:pe-0 material:shadow-none">
                  <Search
                    className="size-5 shrink-0 material:hidden"
                    aria-hidden="true"
                  />
                  <Command.Input
                    ref={inputRef}
                    value={search}
                    onValueChange={setSearch}
                    placeholder={t(
                      "editor.searchPagesActions",
                      "Search pages, actions...",
                    )}
                    // Material has no button for it: the keyboard's own enter
                    // key is drawn as search.
                    enterKeyHint={material ? "search" : undefined}
                    className="h-full min-w-0 flex-1 bg-transparent text-foreground caret-primary outline-none placeholder:text-muted-foreground"
                  />
                  {material ? (
                    search ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSearch("");
                          // The keyboard stays up for the next search.
                          inputRef.current?.focus();
                        }}
                        aria-label={t("common.clear", "Clear")}
                        className="bar-button"
                      >
                        <X aria-hidden="true" />
                      </button>
                    ) : null
                  ) : search ? (
                    <Button
                      variant="unstyled"
                      size="unstyled"
                      onClick={() => setSearch("")}
                      className="chrome-text-sm h-11 shrink-0 rounded-full px-3 font-normal text-muted-foreground active:text-foreground"
                    >
                      {t("common.cancel", "Cancel")}
                    </Button>
                  ) : (
                    <span className="w-3 shrink-0" />
                  )}
                </label>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label={
                    material
                      ? t("common.back", "Back")
                      : t("common.close", "Close")
                  }
                  className="bar-button size-[46px] rounded-full material:order-first material:size-12"
                >
                  {material ? (
                    <ArrowLeft aria-hidden="true" className="rtl:-scale-x-100" />
                  ) : (
                    <X aria-hidden="true" />
                  )}
                </button>
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 z-[5] h-24 material:hidden"
                style={{
                  background:
                    "linear-gradient(transparent, var(--background) 70%)",
                }}
              />
              <Command.List
                ref={listRef}
                className={`flex-1 overflow-y-auto scroll-pb-24 px-4 pb-24 material:scroll-pb-4 material:pt-2 material:pb-4 ${isShort ? "pt-2" : "pt-2.5"}`}
              >
                <Command.Empty
                  className={`text-center text-muted-foreground ${isShort ? "py-6" : "py-12"}`}
                >
                  {t("common.noResultsFound", "No results found")}
                </Command.Empty>
                {isShort
                  ? renderList(compactMobileItemClass, compactMobileGroupClass)
                  : renderList(
                      hasQuery ? itemClass : mobileIdleItemClass,
                      mobileGroupClass,
                    )}
              </Command.List>
            </Command>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }

  return (
    <Command.Dialog
      open={open}
      onOpenChange={setOpen}
      label={t("editor.actionCenter", "Action Center")}
      overlayClassName="fixed inset-0 z-50 bg-scrim"
      contentClassName={`fixed ${DIALOG_TOP_CLASS} left-1/2 z-50 w-full max-w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 surface-float chrome-text text-foreground rounded-dialog overflow-hidden outline-none`}
      shouldFilter={false}
    >
      <label className="flex h-11 items-center gap-2 border-b border-hairline px-4 text-muted-foreground">
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <Command.Input
          value={search}
          onValueChange={setSearch}
          placeholder={t("editor.searchPagesActions", "Search pages, actions...")}
          className="h-full min-w-0 flex-1 bg-transparent text-foreground caret-primary outline-none placeholder:text-muted-foreground"
        />
      </label>
      <Command.List
        ref={listRef}
        className="overflow-y-auto px-2 pb-2"
        // Height follows the viewport rather than a fixed 340px: on a short
        // window — or a tablet whose on-screen keyboard covers the bottom — the
        // list shrinks instead of running off-screen. 8rem covers the input row
        // and the shortcut footer.
        style={{
          maxHeight: `max(6rem, min(340px, calc(100dvh - ${DIALOG_TOP} - 8rem - ${keyboardInset}px)))`,
        }}
      >
        <Command.Empty className="py-8 text-center text-muted-foreground">
          {t("common.noResultsFound", "No results found")}
        </Command.Empty>
        {renderList(itemClass, groupClass)}
      </Command.List>

      {/* Footer */}
      <div className="chrome-text-xs flex h-9 items-center gap-4 border-t border-hairline px-4 text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <ShortcutKeys keys={["↑", "↓"]} />
          {t("page.navigateKw", "navigate")}
        </span>
        <span className="flex items-center gap-1.5">
          <ShortcutKeys keys={["↵"]} />
          {t("common.selectKw", "select")}
        </span>
        <span className="flex items-center gap-1.5">
          <ShortcutKeys keys={["esc"]} />
          {t("common.closeKw", "close")}
        </span>
      </div>
    </Command.Dialog>
  );
}

