import { Check, Copy, Github } from "lucide-react";
import { useId, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import useMobileLayout from "@/app/hooks/useMobileLayout";
import { Button } from "@/components/ui/button";
import { RelativeDate } from "@/components/ui/relative-date";
import { Switch } from "@/components/ui/switch";
import {
  clearErrorLog,
  ERROR_LOG_RETENTION_DAYS,
  getErrorLog,
  isErrorLogEnabled,
  setErrorLogEnabled,
  subscribeErrorLog,
  type ErrorLogEntry,
} from "@/lib/errorLog";
import {
  buildErrorLogDiagnostics,
  buildErrorLogIssueUrl,
} from "@/lib/reportIssue";
import { Section, SettingsStack } from "../shared/Section";
import { SettingRow } from "../shared/SettingRow";
import styles from "./ErrorLog.module.css";

const COPIED_MS = 2000;

function ErrorLogItem({ entry }: { entry: ErrorLogEntry }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(buildErrorLogDiagnostics(entry));
      setCopied(true);
      window.setTimeout(() => setCopied(false), COPIED_MS);
    } catch {
      // Clipboard unavailable (insecure context / denied) — nothing to do.
    }
  };

  const issueUrl = buildErrorLogIssueUrl(
    entry,
    t(
      "error.boundary.issueIntro",
      "Describe what you were doing when this happened:",
    ),
  );

  return (
    <li className={styles.item}>
      <div className={styles.itemHeader}>
        {/* Error names and messages are code-side text, so they stay LTR. */}
        <span dir="ltr" className={styles.name}>
          {entry.name}
        </span>
        {entry.count > 1 && (
          <span className={styles.count}>
            {t("settings.errorLog.occurrences", {
              count: entry.count,
              defaultValue: "{{count, number}} times",
            })}
          </span>
        )}
        <RelativeDate date={new Date(entry.lastSeen)} className={styles.time} />
      </div>
      <p dir="ltr" className={styles.message}>
        {entry.message}
      </p>
      {entry.stack && (
        <details className={styles.details}>
          <summary className={styles.summary}>
            {t("settings.errorLog.stackTrace", "Stack trace")}
          </summary>
          <pre dir="ltr" className={styles.stack}>
            {entry.stack}
          </pre>
        </details>
      )}
      <div className={styles.actions}>
        <Button variant="ghost" size="xs" onClick={copy}>
          {copied ? <Check /> : <Copy />}
          {copied
            ? t("common.copied", "Copied")
            : t("error.boundary.copyDetails", "Copy details")}
        </Button>
        <Button variant="ghost" size="xs" asChild>
          <a href={issueUrl} target="_blank" rel="noreferrer noopener">
            <Github />
            {t("error.boundary.reportIssue", "Report issue")}
          </a>
        </Button>
      </div>
    </li>
  );
}

export function ErrorLog() {
  const { t } = useTranslation();
  const entries = useSyncExternalStore(subscribeErrorLog, getErrorLog);
  const enabled = useSyncExternalStore(subscribeErrorLog, isErrorLogEnabled);
  // The layout where Settings becomes a list of bottom sheets.
  const { isMobile } = useMobileLayout();
  const switchId = useId();

  return (
    <SettingsStack className={styles.container}>
      <Section
        // On a phone the sheet's header already says "Error log".
        title={isMobile ? undefined : t("settings.errorLog.title", "Error log")}
        description={t("settings.errorLog.description", {
          count: ERROR_LOG_RETENTION_DAYS,
          defaultValue:
            "Errors the app ran into on this device, kept for {{count, number}} days. They stay only here, and nothing is sent anywhere unless you report one.",
        })}
      >
        <SettingRow
          htmlFor={switchId}
          title={t("settings.errorLog.enable", "Keep an error log")}
          hint={t(
            "settings.errorLog.enableDescription",
            "Save errors the app runs into on this device. Turning this off deletes the saved ones.",
          )}
        >
          <Switch
            id={switchId}
            checked={enabled}
            onCheckedChange={setErrorLogEnabled}
            aria-label={t("settings.errorLog.enable", "Keep an error log")}
          />
        </SettingRow>

        {enabled && !isMobile && (
          <SettingRow
            title={t("settings.errorLog.clearAll", "Clear all")}
            hint={t(
              "settings.errorLog.clearAllDescription",
              "Delete every error saved on this device",
            )}
          >
            <Button
              variant="destructive"
              onClick={clearErrorLog}
              disabled={entries.length === 0}
            >
              {t("common.clear", "Clear")}
            </Button>
          </SettingRow>
        )}
      </Section>

      <Section className={styles.entries} cardClassName={styles.list}>
        {!enabled ? (
          <div className={styles.empty}>
            {t("settings.errorLog.off", "The error log is off.")}
          </div>
        ) : entries.length === 0 ? (
          <div className={styles.empty}>
            {t("settings.errorLog.empty", "No errors recorded.")}
          </div>
        ) : (
          <ul>
            {entries.map((entry) => (
              <ErrorLogItem key={entry.id} entry={entry} />
            ))}
          </ul>
        )}
      </Section>

      {/* On a phone only the list scrolls, so clearing sits in a bar below it
          that stays in view. */}
      {isMobile && enabled && entries.length > 0 && (
        <div className={styles.bottomBar}>
          <Button
            variant="destructive"
            className="w-full"
            onClick={clearErrorLog}
          >
            {t("settings.errorLog.clearAll", "Clear all")}
          </Button>
        </div>
      )}
    </SettingsStack>
  );
}
