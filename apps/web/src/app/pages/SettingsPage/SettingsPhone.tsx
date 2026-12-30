import { useOwnDevices } from "@/app/api/devices.api";
import { useAssetUrl } from "@/app/api/images.api";
import { useAuth } from "@/app/contexts/AuthContext";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { cn } from "@/lib/utils";
import { remindersSupported } from "@/reminders/delivery";
import { APP_VERSION } from "@/version";
import { getDisplayName } from "@tasfer/provider-core/cursors";
import {
  Bell,
  ChevronRight,
  Clock,
  Database,
  FileText,
  Info,
  Settings2,
  Share,
  SpellCheck,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Data } from "./DataTab/Data";
import { DateTime } from "./DateTimeTab/DateTime";
import { ErrorLog } from "./ErrorLogTab/ErrorLog";
import { Information } from "./InformationTab/Information";
import { Notifications } from "./NotificationsTab/Notifications";
import { Preferences } from "./PreferencesTab/Preferences";
import { Profile } from "./ProfileTab/Profile";
import { Spelling } from "./SpellingTab/Spelling";
import { Storage } from "./StorageTab/Storage";
import rows from "./shared/rows.module.css";
import style from "./SettingsPage.module.css";

type Tab =
  | "profile"
  | "preferences"
  | "spelling"
  | "dateTime"
  | "notifications"
  | "data"
  | "storage"
  | "errorLog"
  | "information";

const TAB_ICONS: Record<Exclude<Tab, "profile">, React.ElementType> = {
  preferences: Settings2,
  spelling: SpellCheck,
  dateTime: Clock,
  notifications: Bell,
  data: Share,
  storage: Database,
  errorLog: FileText,
  information: Info,
};

// How the list groups the tabs into cards. The profile sits alone on top as
// its own row, drawn with the avatar.
const GROUPS: Exclude<Tab, "profile">[][] = [
  ["preferences", "spelling", "dateTime", "notifications"],
  ["data", "storage", "errorLog", "information"],
];

const CONTENT: Record<Tab, React.FC> = {
  profile: Profile,
  preferences: Preferences,
  spelling: Spelling,
  dateTime: DateTime,
  notifications: Notifications,
  data: Data,
  storage: Storage,
  errorLog: ErrorLog,
  information: Information,
};

/**
 * Settings on a phone: the tabs as grouped cards, each opening a sheet. It is
 * one of the drawer's screens, next to the spaces and a space's pages, so it
 * brings only its cards; the drawer draws the title and the back button.
 *
 * One tree for both phone looks. The stylesheets redraw it for Material:
 * tonal tiles with grey icons and no chevrons here, and plain rows inside a
 * tab's sheet (see the Material blocks in `shared/rows.module.css` and
 * `shared/Section.module.css`).
 */
export default function SettingsPhone() {
  const [t] = useTranslation();
  const { user } = useAuth();
  const avatarUrl = useAssetUrl(user?.avatar ?? null);
  const [openTab, setOpenTab] = useState<Tab | null>(null);
  // The devices this one still syncs with, itself included: the same count the
  // Profile tab's "Manage devices" row carries.
  const linkedDevices = useOwnDevices().filter(
    (device) => !device.syncPaused,
  ).length;

  const tabLabels: Record<Tab, string> = {
    profile: t("settings.profile", "Profile"),
    preferences: t("settings.preferences", "Preferences"),
    spelling: t("settings.spelling.title", "Spelling"),
    dateTime: t("settings.dateTime.title", "Date & Time"),
    notifications: t("reminders.settings.title", "Notifications"),
    data: t("export.title", "Export"),
    storage: t("storage.title", "Storage"),
    errorLog: t("settings.errorLog.title", "Error log"),
    information: t("settings.information.title", "About"),
  };

  const SheetContent = openTab ? CONTENT[openTab] : null;
  const displayName = getDisplayName(
    { name: user?.name },
    t("collaboration.anonymous", "Anonymous"),
  );

  return (
    <>
      <div className={style.home}>
        <div className="list-card">
          <button
            type="button"
            className={cn(rows.nav, style.profileRow)}
            onClick={() => setOpenTab("profile")}
          >
            {avatarUrl ? (
              <img src={avatarUrl} alt="" className={style.avatar} />
            ) : (
              <span className={style.avatar} aria-hidden>
                {displayName.charAt(0).toUpperCase()}
              </span>
            )}
            <span className={style.who}>
              <b dir="auto">{displayName}</b>
              <span>
                {linkedDevices > 1
                  ? t("settings.profileDevices", {
                      count: linkedDevices,
                      defaultValue_one:
                        "Profile · {{count, number}} device linked",
                      defaultValue_other:
                        "Profile · {{count, number}} devices linked",
                    })
                  : tabLabels.profile}
              </span>
            </span>
            <ChevronRight className={rows.chevron} aria-hidden />
          </button>
        </div>

        {GROUPS.map((group) => (
          <div key={group[0]} className="list-card">
            {group.map((tab) => {
              if (tab === "notifications" && !remindersSupported()) return null;
              const Icon = TAB_ICONS[tab];
              return (
                <button
                  key={tab}
                  type="button"
                  className={rows.nav}
                  data-icon=""
                  onClick={() => setOpenTab(tab)}
                >
                  <Icon className={rows.navIcon} aria-hidden />
                  <span className={rows.navLabel}>{tabLabels[tab]}</span>
                  {tab === "information" && (
                    <span className={rows.navValue}>{APP_VERSION}</span>
                  )}
                  <ChevronRight className={rows.chevron} aria-hidden />
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <Drawer
        open={openTab !== null}
        onOpenChange={(open) => {
          if (!open) setOpenTab(null);
        }}
        direction="bottom"
      >
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>{openTab ? tabLabels[openTab] : ""}</DrawerTitle>
          </DrawerHeader>
          <div className={style.drawerBody}>
            {SheetContent && <SheetContent />}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
