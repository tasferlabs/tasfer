import { Check, ChevronRight, Image as ImageIcon, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useAssetUrl } from "@/app/api/images.api";
import { useBrowserStorage, useStorageUsage } from "@/app/api/storage.api";
import useMobileLayout from "@/app/hooks/useMobileLayout";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatBytes } from "@/lib/formatBytes";
import { cn } from "@/lib/utils";
import { detectAdapter } from "@/platform";
import type {
  StorageUsage,
  StorageUsageImage,
  StorageUsagePage,
} from "@/platform/storage-usage";
import { Section, SettingsStack } from "../shared/Section";
import { SettingRow } from "../shared/SettingRow";
import rows from "../shared/rows.module.css";
import styles from "./Storage.module.css";

/** The browser limit counts as nearly reached from this share on. */
const ALMOST_FULL = 0.85;

/** The fills of the bar's parts, in order: two greens, then greys. */
const TONES = [styles.tone0, styles.tone1, styles.tone2, styles.tone3, styles.tone4];

interface Part {
  id: string;
  name: string;
  hint?: string;
  bytes: number;
  tone: string;
}

/**
 * Settings › Storage: how much room this device's data takes, what takes it,
 * and the largest pages and images. It only shows; nothing here deletes or
 * clears anything.
 */
export function Storage() {
  const { t, i18n } = useTranslation();
  const { isMobile } = useMobileLayout();
  const usage = useStorageUsage();
  const browser = useBrowserStorage();
  const [split, setSplit] = useState<"kind" | "space">("kind");
  const [largest, setLargest] = useState<"pages" | "images">("pages");
  const size = (bytes: number) => formatBytes(bytes, i18n.language);
  const onWeb = detectAdapter() === "web";

  const data = usage.data;
  const parts = data
    ? split === "kind"
      ? kindParts(data, t)
      : spaceParts(data, t)
    : [];
  const estimate = browser?.estimate ?? null;
  const share = estimate ? estimate.usage / estimate.quota : 0;
  const almostFull = estimate !== null && share >= ALMOST_FULL;

  const pagesList = data && (
    <LargestList empty={data.largestPages.length === 0}>
      {data.largestPages.map((page) => (
        <PageRow key={page.id} page={page} size={size(page.bytes)} link={!isMobile} />
      ))}
    </LargestList>
  );
  const imagesList = data && (
    <LargestList empty={data.largestImages.length === 0}>
      {data.largestImages.map((image) => (
        <ImageRow key={image.hash} image={image} size={size(image.bytes)} link={!isMobile} />
      ))}
    </LargestList>
  );

  return (
    <SettingsStack>
      {almostFull && estimate && (
        <div className={styles.warning} role="status">
          <TriangleAlert aria-hidden />
          <div className={styles.partText}>
            <span className={styles.partName}>
              {t("storage.almostFullTitle", "Almost out of room in this browser")}
            </span>
            <span className={styles.partHint}>
              {t("storage.almostFullDesc", {
                left: size(Math.max(0, estimate.quota - estimate.usage)),
                defaultValue:
                  "About {{left}} is left. The desktop app has no browser limit.",
              })}
            </span>
          </div>
        </div>
      )}

      <Tabs value={split} onValueChange={(value) => setSplit(value as typeof split)}>
        <Section
          // On a phone the sheet's own header already says "Storage".
          title={isMobile ? undefined : t("storage.title", "Storage")}
          description={t(
            "storage.description",
            "Everything you write is kept on this device. This is what takes the room.",
          )}
          action={
            <TabsList
              className={styles.toggle}
              aria-label={t("storage.splitLabel", "Break down by")}
            >
              <TabsTrigger value="kind">{t("storage.byKind", "By kind")}</TabsTrigger>
              <TabsTrigger value="space">{t("storage.bySpace", "By space")}</TabsTrigger>
            </TabsList>
          }
          cardClassName={styles.usage}
        >
          {usage.isPending ? (
            <p className={styles.status}>{t("storage.measuring", "Measuring…")}</p>
          ) : !data ? (
            <div className={styles.status}>
              <span>{t("storage.measureFailed", "Couldn't measure the storage.")}</span>
              <Button variant="outline" onClick={() => usage.refetch()}>
                {t("common.tryAgain", "Try again")}
              </Button>
            </div>
          ) : (
            <TabsContent value={split}>
              <p className={styles.total}>
                <b>{size(data.total)}</b>
                <span>
                  {onWeb
                    ? t("storage.usedInBrowser", "used in this browser")
                    : t("storage.usedOnDevice", "used on this device")}
                </span>
              </p>
              {data.total > 0 && (
                <div className={styles.bar} aria-hidden>
                  {parts
                    .filter((part) => part.bytes > 0)
                    .map((part) => (
                      <i
                        key={part.id}
                        className={part.tone}
                        style={{ flexGrow: part.bytes }}
                      />
                    ))}
                </div>
              )}
              <ul className={styles.parts}>
                {parts.map((part) => (
                  <li key={part.id} className={styles.part}>
                    <i className={cn(styles.key, part.tone)} aria-hidden />
                    <span className={styles.partText}>
                      <span className={styles.partName} dir="auto">
                        {part.name}
                      </span>
                      {part.hint && <span className={styles.partHint}>{part.hint}</span>}
                    </span>
                    <span className={styles.size}>{size(part.bytes)}</span>
                  </li>
                ))}
              </ul>
            </TabsContent>
          )}
        </Section>
      </Tabs>

      {browser && browser.status !== "native" && (
        <Section title={t("storage.browserTitle", "This browser")}>
          <SettingRow
            title={t("storage.browserLimit", "Browser limit")}
            hint={
              estimate
                ? t("storage.browserLimitHint", {
                    used: size(estimate.usage),
                    limit: size(estimate.quota),
                    left: size(Math.max(0, estimate.quota - estimate.usage)),
                    defaultValue: "About {{used}} of {{limit}} used. {{left}} left.",
                  })
                : t(
                    "storage.browserLimitUnknown",
                    "This browser doesn't say how much room it allows.",
                  )
            }
            link={
              estimate && (
                <span
                  className={cn(styles.meter, almostFull && styles.hot)}
                  role="img"
                  aria-label={t("storage.browserLimitShare", {
                    share: percent(share, i18n.language),
                    defaultValue: "{{share}} of the browser limit used",
                  })}
                >
                  <i style={{ width: `${Math.min(100, share * 100)}%` }} />
                </span>
              )
            }
          >
            {/* Under one percent the line above already says it all. */}
            {estimate && share >= 0.01 && (
              <span className={styles.size}>{percent(share, i18n.language)}</span>
            )}
          </SettingRow>
          <SettingRow
            title={t("storage.protectionTitle", "Storage protection")}
            hint={
              browser.status === "protected"
                ? t(
                    "storage.protectionOnDesc",
                    "Your browser will keep Tasfer's local data safe from automatic cleanup.",
                  )
                : browser.status === "unprotected"
                  ? t(
                      "storage.protectionOffShort",
                      "Your browser may delete Tasfer's local data when disk space runs low.",
                    )
                  : t(
                      "storage.protectionUnsupportedDesc",
                      "This browser can't guarantee local data won't be cleaned up automatically. Export backups regularly.",
                    )
            }
          >
            <span className={styles.state}>
              {browser.status === "protected" && <Check aria-hidden />}
              {browser.status === "protected"
                ? t("storage.protected", "Protected")
                : t("storage.notProtected", "Not protected")}
            </span>
          </SettingRow>
        </Section>
      )}

      {data &&
        (isMobile ? (
          <Tabs value={largest} onValueChange={(value) => setLargest(value as typeof largest)}>
            <TabsList className={cn("w-full", styles.toggle)}>
              <TabsTrigger value="pages">
                {t("storage.largestPages", "Largest pages")}
              </TabsTrigger>
              <TabsTrigger value="images">
                {t("storage.largestImages", "Largest images")}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="pages">
              <Section>{pagesList}</Section>
            </TabsContent>
            <TabsContent value="images">
              <Section>{imagesList}</Section>
            </TabsContent>
          </Tabs>
        ) : (
          <div className={styles.columns}>
            <Section title={t("storage.largestPages", "Largest pages")}>{pagesList}</Section>
            <Section title={t("storage.largestImages", "Largest images")}>
              {imagesList}
            </Section>
          </div>
        ))}

      {data && (
        <p className={styles.fine}>
          {t(
            "storage.estimateNote",
            "Sizes are estimates, and the app takes a little more room than this. A page counts its text, its history and the images on it now.",
          )}
        </p>
      )}
    </SettingsStack>
  );
}

type T = ReturnType<typeof useTranslation>["t"];

function percent(share: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 0,
  }).format(share);
}

function pageCount(t: T, count: number): string {
  return t("storage.pageCount", {
    count,
    defaultValue_one: "{{count, number}} page",
    defaultValue_other: "{{count, number}} pages",
  });
}

function imageCount(t: T, count: number): string {
  return t("storage.imageCount", {
    count,
    defaultValue_one: "{{count, number}} image",
    defaultValue_other: "{{count, number}} images",
  });
}

/** The split by what the bytes are. Empty kinds are left out. */
function kindParts(data: StorageUsage, t: T): Part[] {
  const { kinds, counts } = data;
  const parts: Part[] = [
    {
      id: "images",
      name: t("storage.kindImages", "Images"),
      hint: imageCount(t, counts.images),
      bytes: kinds.images,
      tone: TONES[0],
    },
    {
      id: "pages",
      name: t("storage.kindPages", "Pages and their history"),
      hint: pageCount(t, counts.pages),
      bytes: kinds.pages,
      tone: TONES[1],
    },
  ];
  if (kinds.trash > 0) {
    parts.push({
      id: "archived",
      name: t("storage.kindArchived", "Archived"),
      hint: t(
        "storage.kindArchivedHint",
        "Pages and spaces you archived, with the images only they use",
      ),
      bytes: kinds.trash,
      tone: TONES[2],
    });
  }
  if (kinds.dictionaries > 0) {
    parts.push({
      id: "dictionaries",
      name: t("storage.kindDictionaries", "Spelling dictionaries"),
      hint: t("storage.kindDictionariesHint", "The ones you added"),
      bytes: kinds.dictionaries,
      tone: TONES[3],
    });
  }
  if (kinds.cache > 0) {
    parts.push({
      id: "cache",
      name: t("storage.kindCache", "Cache"),
      hint: t("storage.kindCacheHint", "Rebuilt when needed"),
      bytes: kinds.cache,
      tone: TONES[4],
    });
  }
  if (kinds.other > 0) {
    parts.push({
      id: "other",
      name: t("storage.kindOther", "Other files"),
      bytes: kinds.other,
      tone: TONES[4],
    });
  }
  return parts;
}

/** The split by space, largest first, then what belongs to no space. */
function spaceParts(data: StorageUsage, t: T): Part[] {
  const parts: Part[] = data.spaces
    .filter((space) => space.bytes > 0)
    .map((space, index) => ({
      id: space.id,
      name:
        space.name ||
        (space.personal
          ? t("common.personal", "Personal")
          : t("space.untitled", "Untitled space")),
      hint: [
        space.archived ? t("storage.spaceArchived", "Archived space") : null,
        pageCount(t, space.pages),
        imageCount(t, space.images),
      ]
        .filter(Boolean)
        .join(" · "),
      bytes: space.bytes,
      // Two greens, then one grey for every space after them.
      tone: TONES[Math.min(index, 2)],
    }));
  if (data.unassigned > 0) {
    parts.push({
      id: "unassigned",
      name: t("storage.notInSpace", "Not in a space"),
      hint: t(
        "storage.notInSpaceHint",
        "Spelling dictionaries, the cache, profile pictures and other files",
      ),
      bytes: data.unassigned,
      tone: TONES[3],
    });
  }
  return parts;
}

function LargestList({ empty, children }: { empty: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  if (empty) {
    return <p className={styles.status}>{t("storage.nothingYet", "Nothing here yet.")}</p>;
  }
  return <>{children}</>;
}

/** A row of a "largest" list: a link to its page when there is one to open. */
function LargestRow({
  to,
  lead,
  title,
  hint,
  size,
}: {
  to: string | null;
  lead: ReactNode;
  title: string;
  hint: string;
  size: string;
}) {
  const content = (
    <>
      {lead}
      <span className={rows.text}>
        <span className={cn(rows.title, styles.clip)} dir="auto">
          {title}
        </span>
        <span className={cn(rows.hint, styles.clip)}>{hint}</span>
      </span>
      <span className={rows.navValue}>{size}</span>
      {to && <ChevronRight className={rows.chevron} aria-hidden />}
    </>
  );
  return to ? (
    <Link to={to} className={cn(rows.nav, styles.item)}>
      {content}
    </Link>
  ) : (
    <div className={cn(rows.nav, styles.item, styles.still)}>{content}</div>
  );
}

function PageRow({
  page,
  size,
  link,
}: {
  page: StorageUsagePage;
  size: string;
  link: boolean;
}) {
  const { t } = useTranslation();
  const where = page.archived ? t("storage.archived", "Archived") : page.spaceName;
  return (
    <LargestRow
      to={link && !page.archived ? `/page/${page.id}` : null}
      lead={
        <i
          className={styles.dot}
          style={{ backgroundColor: page.color || "var(--page-color-default)" }}
          aria-hidden
        />
      }
      title={page.title || t("common.untitled", "Untitled")}
      hint={[where, page.images > 0 ? imageCount(t, page.images) : null]
        .filter(Boolean)
        .join(" · ")}
      size={size}
    />
  );
}

function ImageRow({
  image,
  size,
  link,
}: {
  image: StorageUsageImage;
  size: string;
  link: boolean;
}) {
  const { t } = useTranslation();
  const url = useAssetUrl(image.hash);
  const [pixels, setPixels] = useState<string | null>(null);
  const title =
    image.place === "profile"
      ? t("storage.imageProfile", "Profile picture")
      : image.place === "unknown"
        ? t("storage.imageNoPage", "Not linked to a page")
        : image.pageTitle || t("common.untitled", "Untitled");
  return (
    <LargestRow
      to={link && image.pageId && !image.archived ? `/page/${image.pageId}` : null}
      lead={
        <span className={styles.thumb}>
          {url ? (
            <img
              src={url}
              alt=""
              onLoad={(event) => {
                const { naturalWidth, naturalHeight } = event.currentTarget;
                if (naturalWidth && naturalHeight) {
                  setPixels(`${naturalWidth} × ${naturalHeight}`);
                }
              }}
            />
          ) : (
            <ImageIcon aria-hidden />
          )}
        </span>
      }
      title={title}
      hint={[
        image.archived ? t("storage.archived", "Archived") : null,
        image.place === "history"
          ? t("storage.imageInHistory", "Only in the page's history")
          : null,
        image.ext.toUpperCase(),
        pixels,
      ]
        .filter(Boolean)
        .join(" · ")}
      size={size}
    />
  );
}
