/**
 * DevPressTuning — the DevToolbar "Press" tab.
 *
 * Live sliders for how controls answer a finger: how far a button dims, how
 * long the fade back takes, how much a glass button grows, how long the held
 * look waits inside a scrolling list. Each slider writes one `--press-*`
 * variable on `<html>`, which styles.css and `components/ui/press.ts` read in
 * place of their built-in numbers, so a change is felt on the very next tap.
 *
 * Rendered by {@link DevToolbar}, so it exists only while developer tools are
 * enabled. Nothing here runs otherwise, and the shipped numbers stay the ones
 * written in styles.css and press.ts. The chosen values are kept in
 * `localStorage` on this device so they survive a reload while tuning; Reset
 * clears them.
 */

import { useCallback, useEffect, useState } from "react";
import type { TFunction } from "i18next";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { SCROLL_HOLD_DELAY } from "@/components/ui/press";

const STORAGE_KEY = "tasfer:dev-press-tuning";

interface Knob {
  /** The variable on `<html>`; also the name read back to the team. */
  name: string;
  unit: "" | "ms" | "%";
  /** The shipped number: keep in step with styles.css and press.ts. */
  initial: number;
  min: number;
  max: number;
  step: number;
  label: (t: TFunction) => string;
}

const KNOBS: Knob[] = [
  {
    name: "--press-ios-dim",
    unit: "",
    initial: 0.6,
    min: 0.2,
    max: 1,
    step: 0.05,
    label: (t) => t("devInspector.press.iosDim", "iOS: dim, filled buttons"),
  },
  {
    name: "--press-ios-dim-bare",
    unit: "",
    initial: 0.4,
    min: 0.1,
    max: 1,
    step: 0.05,
    label: (t) =>
      t("devInspector.press.iosDimBare", "iOS: dim, text and icon buttons"),
  },
  {
    name: "--press-ios-fade",
    unit: "ms",
    initial: 300,
    min: 0,
    max: 800,
    step: 10,
    label: (t) => t("devInspector.press.iosFade", "iOS: fade back"),
  },
  {
    name: "--press-glass-scale",
    unit: "",
    initial: 1.1,
    min: 1,
    max: 1.4,
    step: 0.01,
    label: (t) => t("devInspector.press.glassScale", "iOS: glass button grow"),
  },
  {
    name: "--press-glass-spring",
    unit: "ms",
    initial: 400,
    min: 0,
    max: 1000,
    step: 10,
    label: (t) =>
      t("devInspector.press.glassSpring", "iOS: glass button spring back"),
  },
  {
    name: "--press-ios-delay",
    unit: "ms",
    initial: SCROLL_HOLD_DELAY.ios,
    min: 0,
    max: 400,
    step: 10,
    label: (t) => t("devInspector.press.iosDelay", "iOS: wait in scroll areas"),
  },
  {
    name: "--press-android-tint",
    unit: "%",
    initial: 10,
    min: 0,
    max: 30,
    step: 1,
    label: (t) => t("devInspector.press.androidTint", "Android: held tint"),
  },
  {
    name: "--press-android-delay",
    unit: "ms",
    initial: SCROLL_HOLD_DELAY.android,
    min: 0,
    max: 400,
    step: 10,
    label: (t) =>
      t("devInspector.press.androidDelay", "Android: wait in scroll areas"),
  },
];

type Values = Record<string, number>;

function readStored(): Values {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object") return {};
    const values: Values = {};
    for (const knob of KNOBS) {
      const value = (parsed as Record<string, unknown>)[knob.name];
      if (typeof value === "number" && Number.isFinite(value)) {
        values[knob.name] = Math.min(knob.max, Math.max(knob.min, value));
      }
    }
    return values;
  } catch {
    return {};
  }
}

function writeStored(values: Values) {
  try {
    if (Object.keys(values).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(values));
  } catch {
    // Storage unavailable: the values still apply until the next reload.
  }
}

/** Put the changed values on `<html>` and take the unchanged ones off. */
function applyValues(values: Values) {
  const root = document.documentElement;
  for (const knob of KNOBS) {
    const value = values[knob.name];
    if (value === undefined) root.style.removeProperty(knob.name);
    else root.style.setProperty(knob.name, `${value}${knob.unit}`);
  }
}

function format(knob: Knob, value: number): string {
  const digits = knob.step < 1 ? 2 : 0;
  return `${value.toFixed(digits)}${knob.unit}`;
}

/**
 * Apply this device's saved tuning for as long as the developer tools are
 * mounted, whether or not the Press tab is showing.
 */
export function useSavedPressTuning() {
  useEffect(() => {
    applyValues(readStored());
    return () => applyValues({});
  }, []);
}

export function DevPressTuning() {
  const { t } = useTranslation();
  const [values, setValues] = useState<Values>(readStored);
  const [copied, setCopied] = useState(false);

  const update = useCallback((next: Values) => {
    setValues(next);
    applyValues(next);
    writeStored(next);
  }, []);

  // One line that reads well aloud and pastes well into a message.
  const summary = KNOBS.map((knob) => {
    const value = values[knob.name] ?? knob.initial;
    return `${knob.name.replace("--press-", "")} ${format(knob, value)}`;
  }).join(", ");

  const copy = () => {
    void navigator.clipboard?.writeText(summary).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col text-[11px]">
      {/* Outside the scroll area on purpose: these answer with no wait. */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border/60 px-3 py-2.5">
        <span className="w-full text-[10px] text-muted-foreground">
          {t("devInspector.press.tryNoScroll", "Try here (no scroll wait)")}
        </span>
        <Button>{t("devInspector.press.sampleFilled", "Filled")}</Button>
        <Button variant="secondary">
          {t("devInspector.press.sampleGrey", "Grey")}
        </Button>
        <Button variant="ghost">
          {t("devInspector.press.sampleText", "Text")}
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label="+">
          <Plus />
        </Button>
        <button
          type="button"
          className="glass-button"
          aria-label={t("devInspector.press.sampleGlass", "Glass")}
        >
          <Plus />
        </button>
        <Switch aria-label={t("devInspector.press.sampleSwitch", "Switch")} />
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 px-3 py-2.5">
          {KNOBS.map((knob) => {
            const value = values[knob.name] ?? knob.initial;
            const changed = values[knob.name] !== undefined;
            return (
              <label key={knob.name} className="flex flex-col gap-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span>{knob.label(t)}</span>
                  <span
                    className={
                      changed
                        ? "font-mono text-[13px] font-semibold tabular-nums text-primary"
                        : "font-mono text-[13px] tabular-nums text-muted-foreground"
                    }
                  >
                    {format(knob, value)}
                  </span>
                </span>
                <input
                  type="range"
                  className="h-7 w-full accent-(--primary)"
                  min={knob.min}
                  max={knob.max}
                  step={knob.step}
                  value={value}
                  onChange={(event) =>
                    update({
                      ...values,
                      [knob.name]: Number(event.currentTarget.value),
                    })
                  }
                />
              </label>
            );
          })}

          <div className="list-card">
            <button type="button" className="list-row">
              {t(
                "devInspector.press.sampleRow",
                "A row inside a scroll area (waits before it lights)",
              )}
            </button>
            <button type="button" className="list-row">
              {t("devInspector.press.sampleRowTwo", "Another row")}
            </button>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm">
              {t("devInspector.press.sampleInScroll", "Button in scroll area")}
            </Button>
          </div>

          <p className="select-text break-words rounded bg-muted/50 p-2 font-mono text-[12px] leading-5">
            {summary}
          </p>
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={copy}>
              {copied
                ? t("devInspector.copied", "Copied!")
                : t("devInspector.copy", "Copy")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={Object.keys(values).length === 0}
              onClick={() => update({})}
            >
              {t("devInspector.press.reset", "Reset to shipped values")}
            </Button>
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}
