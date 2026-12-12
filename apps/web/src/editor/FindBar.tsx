import { Search, ChevronUp, ChevronDown, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useKeyboardMotion } from "../app/hooks/useKeyboardInset";
import useMobileLayout from "../app/hooks/useMobileLayout";
import usePhoneLook from "../app/hooks/usePhoneLook";
import { cn } from "../lib/utils";

// Phone, glass: the capsule's height and the gap it floats above the keyboard
// (or the home bar). Together they are what the bar takes from the bottom of
// the page.
const PHONE_BAR_HEIGHT = 46;
const PHONE_BAR_GAP = 8;
// Phone, Material: the bar is docked edge to edge on the keyboard (or the
// screen edge), so its own height is all it takes.
const MATERIAL_BAR_HEIGHT = 56;

const SAFE_AREA_BOTTOM =
  "var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))";

// The bar's icon buttons: 24px squares on desktop; on phone they fill the
// capsule's height, as the buttons in the keyboard's format bar do. Material:
// bare 48px icon buttons.
const ICON_BUTTON =
  "flex size-6 shrink-0 items-center justify-center rounded-(--radius-button-xs) text-muted-foreground outline-none transition-colors hover:bg-hover hover:text-foreground press-fill focus-visible:ring-3 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30 mobile:h-[46px] mobile:w-10 mobile:text-foreground material:size-12 material:rounded-full [&>svg]:size-4 mobile:[&>svg]:size-[22px] material:[&>svg]:size-6";

interface FindBarProps {
  searchText: string;
  onSearchChange: (text: string) => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
  currentMatch: number;
  totalMatches: number;
  /**
   * Phone only: the keyboard inset under the bar while it is docked at the
   * bottom of the page, and null once it is not. The host keeps the page clear
   * of it, so a match never lands behind the bar or the keyboard.
   */
  onDockedInsetChange?: (inset: number | null) => void;
}

export function FindBar({
  searchText,
  onSearchChange,
  onNext,
  onPrevious,
  onClose,
  currentMatch,
  totalMatches,
  onDockedInsetChange,
}: FindBarProps) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  // Material docks the bar; glass floats it as a capsule.
  const docked = usePhoneLook() === "material";
  const { inset: keyboardInset, timing: keyboardTiming } = useKeyboardMotion();
  const inputRef = useRef<HTMLInputElement>(null);

  // Phone: the bar rides the keyboard instead of sitting on the first lines of
  // the page, where it used to cover a match in the title. It publishes its
  // height the way the keyboard toolbar does, so the page and the bottom dock
  // clear it.
  useLayoutEffect(() => {
    if (!isMobile) return;
    const root = document.documentElement;
    root.style.setProperty(
      "--keyboard-toolbar-height",
      `${docked ? MATERIAL_BAR_HEIGHT : PHONE_BAR_HEIGHT + PHONE_BAR_GAP}px`,
    );
    return () => {
      root.style.removeProperty("--keyboard-toolbar-height");
    };
  }, [isMobile, docked]);
  useLayoutEffect(() => {
    if (!isMobile) return;
    onDockedInsetChange?.(keyboardInset);
  }, [isMobile, keyboardInset, onDockedInsetChange]);
  useLayoutEffect(() => {
    if (!isMobile) return;
    return () => onDockedInsetChange?.(null);
  }, [isMobile, onDockedInsetChange]);

  useEffect(() => {
    // Focus the input when the find bar opens
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (e.shiftKey) {
          onPrevious();
        } else {
          onNext();
        }
      }
    },
    [onNext, onPrevious]
  );

  return (
    <div
      role="search"
      className={cn(
        "z-[1001] flex items-center",
        isMobile
          ? // Phone: one glass capsule floating above the keyboard. Material:
            // an opaque bar docked edge to edge, with a hairline on top, like
            // the keyboard's format bar.
            "surface-glass fixed inset-x-3 h-[46px] rounded-full ps-4 pe-1 material:inset-x-0 material:box-content material:h-14 material:rounded-none material:bg-tile material:shadow-[inset_0_1px_0_var(--hairline)]"
          : "surface-popup absolute top-3 end-3 h-9 gap-1 rounded-control ps-2.5 pe-1.5",
      )}
      style={{
        pointerEvents: "auto",
        ...(isMobile &&
          (docked
            ? {
                // The bar reaches the screen edge and keeps its controls
                // clear of the keyboard, or of the home bar once it closes.
                bottom: 0,
                paddingBottom: `max(${keyboardInset}px, ${SAFE_AREA_BOTTOM})`,
                transition: keyboardTiming && `padding-bottom ${keyboardTiming}`,
              }
            : {
                bottom: `calc(${PHONE_BAR_GAP}px + max(${keyboardInset}px, ${SAFE_AREA_BOTTOM}))`,
                // Ride the keyboard on its own timing where the platform
                // reports it.
                transition: keyboardTiming && `bottom ${keyboardTiming}`,
              })),
      }}
    >
      <Search
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground mobile:size-5 material:size-6"
      />
      <input
        ref={inputRef}
        type="text"
        value={searchText}
        onChange={(e) => onSearchChange(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={t("editor.find", "Find...")}
        aria-label={t("editor.find", "Find...")}
        className="chrome-text ms-1 w-48 min-w-0 bg-transparent outline-none placeholder:text-muted-foreground mobile:ms-2 mobile:w-auto mobile:flex-1 material:ms-4"
      />
      {searchText && (
        <span className="chrome-text-sm mx-1 shrink-0 text-muted-foreground tabular-nums">
          {totalMatches > 0
            ? `${currentMatch + 1}/${totalMatches}`
            : t("common.noResults", "No results")}
        </span>
      )}
      <button
        type="button"
        onClick={onPrevious}
        disabled={totalMatches === 0}
        className={ICON_BUTTON}
        title={t("editor.previous", "Previous (Shift+Enter)")}
        aria-label={t("editor.previous", "Previous (Shift+Enter)")}
      >
        <ChevronUp aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onNext}
        disabled={totalMatches === 0}
        className={ICON_BUTTON}
        title={t("editor.next", "Next (Enter)")}
        aria-label={t("editor.next", "Next (Enter)")}
      >
        <ChevronDown aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onClose}
        className={ICON_BUTTON}
        title={t("editor.closeEscape", "Close (Escape)")}
        aria-label={t("editor.closeEscape", "Close (Escape)")}
      >
        <X aria-hidden="true" />
      </button>
    </div>
  );
}
