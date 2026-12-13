import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useTheme, type Theme } from "@/app/hooks/useTheme";
import { useConfirmation } from "@/app/components/ConfirmationDialog";
import { setNativeLocale } from "@/platform/bridge";
import {
  usePageSettings,
  DENSITY_STOPS,
  DEFAULT_DENSITY,
} from "@/app/contexts/PageSettingsContext";
import useMobileLayout from "@/app/hooks/useMobileLayout";
import { Section } from "../shared/Section";
import styles from "./AppearanceSettings.module.css";

// ── Display density ─────────────────────────────────────────────────────────
const formatScale = (value: number) => `${value.toFixed(1)}×`;

const nearestStopIndex = (value: number) => {
  let best = 0;
  for (let i = 1; i < DENSITY_STOPS.length; i++) {
    if (
      Math.abs(DENSITY_STOPS[i] - value) < Math.abs(DENSITY_STOPS[best] - value)
    ) {
      best = i;
    }
  }
  return best;
};

// The lines of "text" in each preview card: widths in % of the card, with a
// gap that grows from dense to spacious so the three read as tighter or looser
// at a glance. Desktop draws them as the canvas does, every line the same
// weight; the phone's outlined previews also thicken the lines.
interface DensityCard {
  zone: "dense" | "default" | "spacious";
  targetIndex: number;
  barHeight: number;
  gap: number;
  bars: number[];
}

const DENSITY_CARDS: DensityCard[] = [
  { zone: "dense", targetIndex: 0, barHeight: 5, gap: 5, bars: [100, 70, 100, 70, 100] },
  { zone: "default", targetIndex: 3, barHeight: 5, gap: 9, bars: [100, 70, 100, 70] },
  { zone: "spacious", targetIndex: 6, barHeight: 5, gap: 14, bars: [100, 70, 100] },
];

const DENSITY_CARDS_PHONE: DensityCard[] = [
  {
    zone: "dense",
    targetIndex: 0,
    barHeight: 4,
    gap: 4,
    bars: [56, 100, 94, 98, 88, 96, 62],
  },
  {
    zone: "default",
    targetIndex: 3,
    barHeight: 5,
    gap: 8,
    bars: [52, 100, 92, 60],
  },
  {
    zone: "spacious",
    targetIndex: 6,
    barHeight: 6,
    gap: 13,
    bars: [48, 100, 58],
  },
];

export function DisplayDensity() {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  const { density, setDensity } = usePageSettings();

  const activeIndex = nearestStopIndex(density);
  const zone = density < 1 ? "dense" : density > 1 ? "spacious" : "default";

  const cardLabel: Record<string, string> = {
    dense: t("settings.density.dense", "Dense"),
    default: t("common.default", "Default"),
    spacious: t("settings.density.spacious", "Spacious"),
  };

  return (
    <Section
      plain
      title={t("settings.density.title", "Display density")}
      description={t(
        "settings.density.description",
        "How tightly your words sit on the page. Rendered on your machine, tuned to your eyes.",
      )}
    >
      <div className={styles.previews}>
        {(isMobile ? DENSITY_CARDS_PHONE : DENSITY_CARDS).map((card) => (
          <button
            type="button"
            key={card.zone}
            className={styles.card}
            aria-pressed={zone === card.zone}
            onClick={() => setDensity(DENSITY_STOPS[card.targetIndex])}
          >
            <span className={styles.cardBox} style={{ gap: card.gap }}>
              {card.bars.map((width, i) => (
                <i
                  key={i}
                  className={styles.bar}
                  style={{ height: card.barHeight, width: `${width}%` }}
                />
              ))}
            </span>
            <span className={styles.cardLabel}>{cardLabel[card.zone]}</span>
          </button>
        ))}
      </div>

      {/* `data-buttons` makes Reset a text button on Material. */}
      <div className={styles.dens} data-buttons="text">
        <div className={styles.track}>
          {DENSITY_STOPS.map((stop, i) => (
            <button
              type="button"
              key={stop}
              className={styles.stop}
              onClick={() => setDensity(stop)}
              aria-pressed={i === activeIndex}
              aria-label={formatScale(stop)}
            >
              <span className={styles.stopDot} />
              <span className={styles.stopLabel} aria-hidden>
                {formatScale(stop)}
              </span>
            </button>
          ))}
        </div>
        <span className={styles.value}>
          {formatScale(DENSITY_STOPS[activeIndex])}
        </span>
        <Button
          type="button"
          variant={isMobile ? "outline" : "ghost"}
          onClick={() => setDensity(DEFAULT_DENSITY)}
        >
          {t("settings.density.reset", "Reset")}
        </Button>
      </div>
    </Section>
  );
}

// ── Language ────────────────────────────────────────────────────────────────
// Only the languages the app actually ships translations for. Language endonyms
// are shown in their own script, so they are not run through i18next.
const LANGUAGES: Array<{
  id: string;
  code: string;
  native: string;
  dir: "ltr" | "rtl";
}> = [{ id: "en", code: "EN", native: "English", dir: "ltr" }];

export function LanguageSelect() {
  const { t, i18n } = useTranslation();
  const { getConfirmation } = useConfirmation();
  const current = i18n.resolvedLanguage ?? i18n.language;

  async function selectLanguage(id: string) {
    if (id === current) return;
    const confirmed = await getConfirmation({
      title: t("common.areYouSure", "Are you sure?"),
      description: t(
        "settings.language.changingReload",
        "Changing the language will reload the page.",
      ),
    });
    if (!confirmed) return;

    document.cookie = `locale=${id};path=/;max-age=${365 * 24 * 60 * 60}`;
    // The only push site: the native store takes the choice here and startup
    // detection reads it back, so it stays the source of truth on mobile.
    setNativeLocale(id);
    i18n.changeLanguage(id);
    window.location.reload();
  }

  return (
    <Section
      plain
      title={t("settings.language.title", "Language")}
      description={t(
        "settings.language.description",
        "The interface, in your tongue. Switches instantly — the editor reflows metrics and re-renders on the spot.",
      )}
    >
      <div className={styles.langGrid}>
        {LANGUAGES.map((lang) => {
          const active = current === lang.id;
          return (
            <button
              type="button"
              key={lang.id}
              dir={lang.dir}
              aria-pressed={active}
              className={styles.langPill}
              onClick={() => selectLanguage(lang.id)}
            >
              <span className={styles.langCode}>{lang.code}</span>
              {lang.native}
            </button>
          );
        })}
      </div>
    </Section>
  );
}

// ── Theme ───────────────────────────────────────────────────────────────────
// Illustrative "paper" swatches. These depict light/dark regardless of the
// active theme, so the colors are fixed literals, not theme tokens.
const PAPER_CLASS: Record<Theme, string> = {
  light: styles.paperLight,
  dark: styles.paperDark,
  system: styles.paperSystem,
};

interface ThemePane {
  width: string;
  background: string;
  head: string;
  line: string;
  headWidth: number;
  lines: number[];
}

const LIGHT_PANE = (width: string): ThemePane => ({
  width,
  background: "#ffffff",
  head: "#18181b",
  line: "#d4d4d8",
  headWidth: 60,
  lines: [100, 90, 96],
});

const DARK_PANE = (width: string, lines = [100, 84]): ThemePane => ({
  width,
  background: "#18181b",
  head: "#e4e4e7",
  line: "#3f3f46",
  headWidth: 70,
  lines,
});

const THEME_DEFS: Array<{ id: Theme; panes: ThemePane[] }> = [
  { id: "light", panes: [LIGHT_PANE("100%")] },
  { id: "dark", panes: [DARK_PANE("100%", [100, 90, 96])] },
  { id: "system", panes: [LIGHT_PANE("50%"), DARK_PANE("50%")] },
];

/** The phone's picture of a theme: a frame around one or two panes of lines. */
function ThemeFramePhone({ panes }: { panes: ThemePane[] }) {
  return (
    <span className={styles.themeFrame}>
      <span className={styles.themePaper}>
        {panes.map((pane, i) => (
          <span
            key={i}
            className={styles.themePane}
            style={{ width: pane.width, background: pane.background }}
          >
            <span
              className={styles.themeBar}
              style={{
                height: 5,
                width: `${pane.headWidth}%`,
                background: pane.head,
              }}
            />
            {pane.lines.map((width, j) => (
              <span
                key={j}
                className={styles.themeBar}
                style={{
                  height: 4,
                  width: `${width}%`,
                  background: pane.line,
                }}
              />
            ))}
          </span>
        ))}
      </span>
    </span>
  );
}

export function ThemeSelect() {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  const { theme, setTheme } = useTheme();

  const label: Record<Theme, string> = {
    light: t("settings.theme.light", "Light"),
    dark: t("settings.theme.dark", "Dark"),
    system: t("settings.theme.system", "System"),
  };

  return (
    <Section
      plain
      title={t("settings.theme.title", "Theme")}
      description={t(
        "settings.theme.description",
        "Light, dark, or whatever your system says. The canvas is themed on its own layer — never a washed-out invert.",
      )}
    >
      <div className={styles.themeGrid}>
        {THEME_DEFS.map((def) => (
          <button
            type="button"
            key={def.id}
            className={styles.card}
            aria-pressed={theme === def.id}
            onClick={() => setTheme(def.id)}
          >
            {isMobile ? (
              <ThemeFramePhone panes={def.panes} />
            ) : (
              <span className={cn(styles.paper, PAPER_CLASS[def.id])}>
                <i />
                <i />
                <i />
              </span>
            )}
            <span className={styles.cardLabel}>{label[def.id]}</span>
          </button>
        ))}
      </div>
    </Section>
  );
}
