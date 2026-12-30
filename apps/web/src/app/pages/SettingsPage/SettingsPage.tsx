import useMobileLayout from "@/app/hooks/useMobileLayout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { remindersSupported } from "@/reminders/delivery";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { TopActionBarPortal } from "../../layout/TopActionBarSlot";
import { Data } from "./DataTab/Data";
import { DateTime } from "./DateTimeTab/DateTime";
import { ErrorLog } from "./ErrorLogTab/ErrorLog";
import { Information } from "./InformationTab/Information";
import { Notifications } from "./NotificationsTab/Notifications";
import { Preferences } from "./PreferencesTab/Preferences";
import { Profile } from "./ProfileTab/Profile";
import { Spelling } from "./SpellingTab/Spelling";
import { Storage } from "./StorageTab/Storage";
import style from "./SettingsPage.module.css";

const TABS = [
  "profile",
  "preferences",
  "spelling",
  "dateTime",
  "notifications",
  "data",
  "storage",
  "errorLog",
  "information",
] as const;
const DEFAULT_TAB = "profile";

export default function SettingsPage() {
  const [t] = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { isMobile } = useMobileLayout();
  const tabParam = searchParams.get("tab") || "";
  const canRemind = remindersSupported();
  const activeTab =
    (TABS as readonly string[]).includes(tabParam) &&
    (canRemind || tabParam !== "notifications")
      ? tabParam
      : DEFAULT_TAB;

  function handleTabChange(value: string) {
    setSearchParams(value === DEFAULT_TAB ? {} : { tab: value }, {
      replace: true,
    });
  }

  // A phone has no Settings page: it is a screen in the drawer (SettingsPhone),
  // and Layout sends this route there.
  if (isMobile) return null;

  return (
    <div className={style.scrollHost}>
      <div className={style.container}>
        <TopActionBarPortal>
          <span className={style.heading} data-window-drag>
            {t("settings.title", "Settings")}
          </span>
        </TopActionBarPortal>

        <Tabs
          value={activeTab}
          onValueChange={handleTabChange}
          className={style.tabs}
        >
          <TabsList className={style.tabsList}>
            <TabsTrigger value="profile" className={style.tab}>
              {t("settings.profile", "Profile")}
            </TabsTrigger>
            <TabsTrigger value="preferences" className={style.tab}>
              {t("settings.preferences", "Preferences")}
            </TabsTrigger>
            <TabsTrigger value="spelling" className={style.tab}>
              {t("settings.spelling.title", "Spelling")}
            </TabsTrigger>
            <TabsTrigger value="dateTime" className={style.tab}>
              {t("settings.dateTime.title", "Date & Time")}
            </TabsTrigger>
            {canRemind && (
              <TabsTrigger value="notifications" className={style.tab}>
                {t("reminders.settings.title", "Notifications")}
              </TabsTrigger>
            )}
            <TabsTrigger value="data" className={style.tab}>
              {t("export.title", "Export")}
            </TabsTrigger>
            <TabsTrigger value="storage" className={style.tab}>
              {t("storage.title", "Storage")}
            </TabsTrigger>
            <TabsTrigger value="errorLog" className={style.tab}>
              {t("settings.errorLog.title", "Error log")}
            </TabsTrigger>
            <TabsTrigger value="information" className={style.tab}>
              {t("settings.information.title", "About")}
            </TabsTrigger>
          </TabsList>
          <TabsContent value={"profile"}>
            <Profile />
          </TabsContent>
          <TabsContent value={"preferences"}>
            <Preferences />
          </TabsContent>
          <TabsContent value={"spelling"}>
            <Spelling />
          </TabsContent>
          <TabsContent value={"dateTime"}>
            <DateTime />
          </TabsContent>
          {canRemind && (
            <TabsContent value={"notifications"}>
              <Notifications />
            </TabsContent>
          )}
          <TabsContent value={"data"}>
            <Data />
          </TabsContent>
          <TabsContent value={"storage"}>
            <Storage />
          </TabsContent>
          <TabsContent value={"errorLog"}>
            <ErrorLog />
          </TabsContent>
          <TabsContent value={"information"}>
            <Information />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
