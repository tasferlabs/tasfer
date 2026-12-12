"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

const icon = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

/**
 * A "Copy" button for a code block or a shell command. `text` is exactly what
 * lands on the clipboard, so pass the command without its `$` prompt.
 * `className` picks the look: the docs style by default. `label` is what a
 * screen reader hears, for when the text is not code.
 */
export function CopyBtn({
  text,
  className = "dx-copy",
  label,
}: {
  text: string;
  className?: string;
  label?: string;
}) {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  function copy() {
    const write =
      navigator.clipboard && navigator.clipboard.writeText
        ? navigator.clipboard.writeText(text)
        : Promise.reject(new Error("no clipboard"));
    write.catch(() => {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch {
        /* ignore */
      }
      document.body.removeChild(ta);
    });
    setDone(true);
    setTimeout(() => setDone(false), 1600);
  }
  return (
    <button
      type="button"
      className={className + (done ? " is-copied" : "")}
      onClick={copy}
      aria-label={label ?? t("docs.copy.a11y", "Copy code")}
    >
      {done ? (
        <svg {...icon} strokeWidth="2">
          <path d="M4 12l5 5L20 6" />
        </svg>
      ) : (
        <svg {...icon} strokeWidth="1.6">
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15V5a2 2 0 0 1 2-2h10" />
        </svg>
      )}
      {done ? t("docs.copy.copied", "Copied") : t("docs.copy.copy", "Copy")}
    </button>
  );
}
