import { useScrollEdgeFade } from "@/app/hooks/useScrollEdgeFade";
import { cn } from "@/lib/utils";
import { renderToSVG } from "@tasfer/math";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowLeft,
  ArrowLeftToLine,
  ArrowRight,
  ArrowRightToLine,
  ArrowUpToLine,
  Check,
  Code,
  Columns3,
  Grid3x3,
  Table,
  Trash2,
  Heading1,
  Heading2,
  Heading3,
  Image,
  IndentDecrease,
  IndentIncrease,
  Languages,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Move,
  MoveLeft,
  MoveRight,
  MoreHorizontal,
  Pilcrow,
  Quote,
  Redo2,
  Rows3,
  Sigma,
  Strikethrough,
  Type,
  Undo2,
} from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import useMobileLayout from "../hooks/useMobileLayout";
import type {
  MobileToolbarAction,
  MobileToolbarIcon,
  MobileToolbarItem,
  MobileToolbarMathRow,
  MobileToolbarModel,
} from "../mobileToolbar";

const ICONS: Record<MobileToolbarIcon, React.ReactNode> = {
  undo: <Undo2 className="size-5" />,
  redo: <Redo2 className="size-5" />,
  // Bold and italic are drawn as the letters themselves, in the weight and
  // slant they apply, not as stroked icons.
  bold: (
    <span
      aria-hidden="true"
      className="text-[17px] leading-none font-bold material:text-[18px]"
    >
      B
    </span>
  ),
  italic: (
    <span
      aria-hidden="true"
      className="font-serif text-[18px] leading-none italic"
    >
      I
    </span>
  ),
  code: <Code className="size-5" />,
  // A forward slash `/` — the character this button types to open math commands.
  // Inlined (Lucide has no slash glyph) with the exact same stroke as the iOS
  // asset (apps/ios/icons/mathcommand.svg) so both shells render an identical glyph.
  mathcommand: (
    <svg
      className="size-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m19 5-14 14" />
    </svg>
  ),
  math: <Sigma className="size-5" />,
  strikethrough: <Strikethrough className="size-5" />,
  text: <Type className="size-5" />,
  paragraph: <Pilcrow className="size-5" />,
  heading1: <Heading1 className="size-5" />,
  heading2: <Heading2 className="size-5" />,
  heading3: <Heading3 className="size-5" />,
  quote: <Quote className="size-5" />,
  list: <List className="size-5" />,
  list_ordered: <ListOrdered className="size-5" />,
  list_todo: <ListChecks className="size-5" />,
  image: <Image className="size-5" />,
  reposition: <Move className="size-5" />,
  link: <Link2 className="size-5" />,
  line: <Minus className="size-5" />,
  indent: <IndentIncrease className="size-5" />,
  outdent: <IndentDecrease className="size-5" />,
  todo_check: <Check className="size-5" />,
  more: <MoreHorizontal className="size-5" />,
  matrix: <Grid3x3 className="size-5" />,
  table: <Table className="size-5" />,
  row_select: <Rows3 className="size-5" />,
  column_select: <Columns3 className="size-5" />,
  row_above: <ArrowUpToLine className="size-5" />,
  row_below: <ArrowDownToLine className="size-5" />,
  column_before: <ArrowLeftToLine className="size-5" />,
  column_after: <ArrowRightToLine className="size-5" />,
  column_left: <MoveLeft className="size-5" />,
  column_right: <MoveRight className="size-5" />,
  trash: <Trash2 className="size-5" />,
  align_default: <AlignJustify className="size-5" />,
  align_left: <AlignLeft className="size-5" />,
  align_center: <AlignCenter className="size-5" />,
  align_right: <AlignRight className="size-5" />,
  // A keyboard with a chevron under it, as the redesign draws the dismiss
  // button. Inlined (Lucide has no such glyph), stroked like the other icons.
  keyboard_dismiss: (
    <svg
      className="size-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="4" width="18" height="11" rx="2.5" />
      <path d="M7 8h.01M11 8h.01M15 8h.01M8 11.5h8M9.5 18.5 12 21l2.5-2.5" />
    </svg>
  ),
  caret_left: <ArrowLeft className="size-5" />,
  caret_right: <ArrowRight className="size-5" />,
  code_language: <Languages className="size-5" />,
};

interface MobileKeyboardToolbarProps {
  model: MobileToolbarModel;
  onAction: (action: MobileToolbarAction) => void;
}

type MenuItem = Extract<MobileToolbarItem, { kind: "menu" }>;

// Material: a capsule becomes a plain 48px group of the docked bar, with
// no fill, shape or shadow of its own.
const CAPSULE_FLAT =
  "material:h-12 material:rounded-none material:bg-transparent material:shadow-none";

// The bar is one scroll run — the left cluster followed by the contextual
// middle — and a pinned, non-scrolling right end (overflow and dismiss), the
// same split the native iOS bar makes. The model's `layout` already partitions
// the items; this
// component only renders them and owns the transient panels (block-type / code
// language menus, and the overflow "more" drawer) that open above the bar.
export function MobileKeyboardToolbar({
  model,
  onAction,
}: MobileKeyboardToolbarProps) {
  const { t } = useTranslation();
  const { isShort } = useMobileLayout();
  const [openPanelId, setOpenPanelId] = useState<string | null>(null);
  const { layout } = model;

  // Publish the toolbar's full column height as a global CSS var while this
  // toolbar is mounted (it is only rendered when visible). Other bottom-anchored
  // chrome that lives outside the editor tree — e.g. the BottomToolDock's
  // dev-tools and word-count tags — adds it so it clears the toolbar instead of
  // hiding behind it. This measures the outer container, so it grows to include
  // any transient panel opened above the persistent bar (the "more" drawer or a
  // menu's options); the tags then ride up with the drawer rather than sitting
  // behind it. `bottomInset` is applied via `bottom:`, not height, so it stays
  // out of `offsetHeight`. The toolbar rides the keyboard, so consumers stack:
  // base + keyboard inset + this. Cleared on unmount, so it is 0 whenever the
  // toolbar is gone. Mirrors the existing `--devtool-height` /
  // `--safe-area-inset-*` host-chrome vars. Measured, not assumed: the Apple
  // bar (capsule plus the gap around it) is taller than the docked Material
  // one, and consumers follow whichever is drawn.
  const containerRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const measure = () => {
      const height = containerRef.current?.offsetHeight ?? 0;
      root.style.setProperty("--keyboard-toolbar-height", `${height}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (containerRef.current) observer.observe(containerRef.current);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--keyboard-toolbar-height");
    };
  }, []);

  const middle = layout.middle;
  const middleItems = middle.kind === "items" ? middle.items : [];
  // Whether the contextual middle has content to fence off from the left
  // cluster with a divider. Mirrors the native accessory's `zone-divider` rule
  // (see `flattenLayoutForNative`), so both shells fence identical zones — e.g.
  // undo/redo and an image block's settings button. The math row only carries
  // content (chips / "no match") while a command is being typed; the empty
  // browse state must not leave a dangling divider.
  const hasMiddle =
    middle.kind === "math" ? middle.query !== null : middleItems.length > 0;

  // Menus (block-type / code-language) live in the left cluster or the scrollable
  // middle; resolve the open one from both. The pinned right cluster holds only
  // buttons (the matrix trigger, dismiss).
  const menus = [...layout.left, ...middleItems].filter(
    (item): item is MenuItem => item.kind === "menu",
  );
  const openMenu = menus.find((menu) => menu.id === openPanelId);
  const morePanelOpen = openPanelId === "more";
  // A panel is really on screen: the open id can outlive its menu (the caret
  // left the table), and then there is nothing to dismiss.
  const panelShown = !!openMenu || (morePanelOpen && layout.more.length > 0);
  // Light up the overflow trigger when one of its hidden controls is active,
  // mirroring an active inline mark on the visible bar.
  const moreActive = layout.more.some(
    (item) => item.kind === "button" && item.active,
  );

  // Pre-render each math chip's preview SVG. Keyed by query + chip ids so a
  // selection-only state tick (same row) doesn't re-render every preview.
  const mathChips = useMemo(() => {
    if (middle.kind !== "math") return [];
    return middle.chips.map((chip) => ({
      ...chip,
      svg: renderToSVG(chip.latex, false, 17),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    middle.kind,
    middle.kind === "math" ? middle.query : null,
    middle.kind === "math" ? middle.chips.map((c) => c.id).join(",") : "",
  ]);

  const togglePanel = (id: string) =>
    setOpenPanelId((current) => (current === id ? null : id));

  const renderItem = (item: MobileToolbarItem) => {
    if (item.kind === "divider") return <Divider key={item.id} />;
    if (item.kind === "spacer") return null;
    if (item.kind === "menu") {
      const open = openPanelId === item.id;
      // A list to choose one from (block type) shows the current choice by
      // name, as drawn; a run of commands (the table's) keeps its icon.
      const current = item.sticky
        ? undefined
        : item.options.find((option) => option.id === item.selected);
      return (
        <ToolbarButton
          key={item.id}
          onPress={() => {
            togglePanel(item.id);
          }}
          active={open}
          text={!!current}
          aria-label={item.label}
        >
          {current ? current.label : ICONS[item.icon]}
        </ToolbarButton>
      );
    }
    return (
      <ToolbarButton
        key={item.id}
        onPress={() => onAction(item.action)}
        disabled={!item.enabled}
        active={item.active}
        text={!!item.text}
        aria-label={item.label}
      >
        {item.text ?? (item.icon ? ICONS[item.icon] : null)}
      </ToolbarButton>
    );
  };

  return (
    <div
      ref={containerRef}
      data-editor-overlay
      // Apple: the bar floats, two capsules with a gap around them, not a
      // strip glued to the keyboard. The padding is part of the measured
      // height, so the canvas and the bottom dock still clear the whole bar.
      // Material: no gap, the bar docks edge to edge on top of the keyboard.
      className={cn(
        "fixed bottom-0 left-0 right-0 z-50 flex flex-col px-2.5 material:p-0",
        isShort ? "pt-1 pb-1.5" : "pt-1.5 pb-2.5",
      )}
      // Sits on the keyboard, and never below the system bars: an Android
      // gesture/nav bar taller than the reported IME inset would otherwise draw
      // its buttons straight over this row. Android injects the inset as
      // `--safe-area-inset-bottom` (MainActivity) where `env()` reads 0, so
      // both sources are consulted — same formula as BottomToolDock /
      // ActionCenter.
      style={{
        bottom: `max(${model.bottomInset}px, var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))`,
      }}
      onTouchStart={(e) => e.stopPropagation()}
      // Controls preserve the editor's focus themselves, but the bar's own
      // chrome — the empty stretch of the scrollable middle, dividers, the
      // panel rows' padding — would otherwise take focus off the hidden input
      // and dismiss the keyboard on a tap that hit nothing. Guard it here on
      // mousedown rather than pointerdown so the horizontal touch-pan of the
      // scrollable zones survives (see the chip/cell handlers).
      onMouseDown={(e) => e.preventDefault()}
    >
      {/* A tap anywhere off an open panel closes it and goes no further, the
          way the native iOS bar's menus dismiss: the caret stays where it is. */}
      {panelShown && <PanelDismiss onDismiss={() => setOpenPanelId(null)} />}
      {/* Transient panel above the bar — a menu's options, or the more drawer. */}
      {openMenu && (
        <PanelRow side="start" bottomInset={model.bottomInset}>
          {openMenu.options.map((option) => (
            <PanelCell
              key={option.id}
              // A list to choose one from (block type) is drawn as plain names
              // with a tick on the current one; a run of commands (the table's)
              // keeps its icons.
              icon={openMenu.sticky ? option.icon : undefined}
              label={option.label}
              highlighted={openMenu.selected === option.id}
              onPress={() => {
                onAction(option.action);
                // A one-shot choice (block type, code language) is done once it
                // is made; a sticky menu — the table's commands — comes in runs,
                // and its options are rebuilt from the edited grid, so the panel
                // stays up for the next one.
                if (!openMenu.sticky) setOpenPanelId(null);
              }}
            />
          ))}
        </PanelRow>
      )}
      {morePanelOpen && layout.more.length > 0 && (
        <PanelRow side="end" bottomInset={model.bottomInset}>
          {layout.more.map((item) =>
            item.kind === "button" ? (
              <PanelCell
                key={item.id}
                icon={item.icon}
                label={item.label}
                highlighted={item.active}
                disabled={!item.enabled}
                onPress={() => {
                  onAction(item.action);
                  setOpenPanelId(null);
                }}
              />
            ) : null,
          )}
        </PanelRow>
      )}

      {/* Material: this row is the bar itself, one flat 48px strip with a rule
          on its top edge. The two capsules inside it lose their fill,
          shape and shadow and become plain groups of the same strip. */}
      <div className="relative flex flex-row items-center gap-2 material:gap-0 material:bg-tile material:px-0.5 material:shadow-[inset_0_1px_0_var(--hairline)]">
        <div
          className={cn(
            "surface-bar flex min-w-0 flex-1 flex-row items-stretch overflow-hidden rounded-full",
            CAPSULE_FLAT,
            // Shorter row on a landscape phone, where the bar competes with the
            // keyboard for what little document is left. Buttons are `h-full`.
            isShort ? "h-10" : "h-[46px]",
          )}
        >
          {/* One scroll run: the left cluster and the contextual middle scroll
              together, as on the native iOS bar, so a narrow phone scrolls to
              whatever does not fit instead of squeezing the middle to nothing.
              Apple spreads the tools across the capsule; Material packs them
              at the start, with the overflow button right after them. */}
          <ScrollRow className="flex min-w-0 flex-1 flex-row items-center justify-between px-1 material:flex-initial material:justify-start material:px-0 [&>*]:shrink-0">
            {layout.left.map(renderItem)}
            {/* Zone divider between the left cluster and the contextual middle —
                the in-webview counterpart to the native `zone-divider`. */}
            {hasMiddle && <Divider />}
            {middle.kind === "math" ? (
              <MathRow
                query={middle.query}
                trigger={middle.trigger}
                chips={mathChips}
                onInsert={(latex) =>
                  onAction({ type: "insert-math-command", latex })
                }
              />
            ) : (
              middleItems.map(renderItem)
            )}
          </ScrollRow>

          {/* Pinned at the capsule's end, outside the scroll run. */}
          {layout.more.length > 0 && (
            <div className="flex shrink-0 flex-row items-stretch pe-1 material:pe-0">
              <ToolbarButton
                onPress={() => togglePanel("more")}
                active={morePanelOpen || moreActive}
                aria-label={t("editor.more", "More")}
              >
                {ICONS.more}
              </ToolbarButton>
            </div>
          )}
        </div>

        {/* The pinned right end (dismiss): its own round bar button, or on
            Material the last button of the same bar. */}
        <div
          className={cn(
            "surface-bar flex shrink-0 flex-row items-stretch overflow-hidden rounded-full",
            CAPSULE_FLAT,
            "material:[&>button]:min-w-11",
            isShort
              ? "h-10 [&>button]:min-w-10"
              : "h-[46px] [&>button]:min-w-[46px]",
          )}
        >
          {layout.right.map(renderItem)}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

interface MathRowProps {
  query: string | null;
  trigger: MobileToolbarMathRow["trigger"];
  chips: Array<{ id: string; name: string; latex: string; svg: string }>;
  onInsert: (latex: string) => void;
}

// The contextual math row: while a command is being typed it shows the matching
// construct chips (rendered as glyph previews), or a clear "no match" when the
// query resolves to nothing rather than a blank gap. While just editing
// (`query === null`) it renders nothing — suggestions are one `/` tap away, and
// the caret controls take the freed space (see `buildMathRow`).
function MathRow({ query, trigger, chips, onInsert }: MathRowProps) {
  const { t } = useTranslation();
  if (query === null) return null;
  return (
    <>
      {chips.length > 0 ? (
        chips.map((chip, index) => (
            <button
              key={chip.id}
              onMouseDown={(e) => {
                // Keep the editor focused (and don't cancel Android's touch-pan
                // gesture on the horizontal scroller).
                e.preventDefault();
              }}
              onClick={(e) => {
                e.preventDefault();
                onInsert(chip.latex);
              }}
              aria-label={t("editor.math.insertConstruct", "Insert {{name}}", {
                name: chip.name,
              })}
              className={cn(
                "mx-0.5 flex h-9 min-w-[44px] shrink-0 items-center justify-center rounded-full px-3 text-foreground transition-colors press-fill",
                // Material: a 48px target whose fill is a 36px chip with 8px
                // corners. The clear border is the part of the target the
                // fill stays out of.
                "material:h-12 material:min-w-12 material:rounded-[8px_/_14px] material:border-y-[6px] material:border-transparent material:bg-clip-padding",
                "[&>svg]:h-auto [&>svg]:max-h-6 [&>svg]:w-auto [&>svg]:max-w-[72px]",
                // In the live state the leftmost chip is the top match — the
                // closest completion of the typed `\command`.
                query !== null && index === 0 && "bg-selected",
              )}
              dangerouslySetInnerHTML={{ __html: chip.svg }}
            />
          ))
      ) : (
        <span className="chrome-text-sm shrink-0 whitespace-nowrap px-3 text-muted-foreground">
          {/* Name what was searched: element names after `/`, LaTeX after `\`. */}
          {trigger === "\\"
            ? t("editor.math.noLatexCommands", "No matching LaTeX commands")
            : t("editor.math.noConstructs", "No matching math elements")}
        </span>
      )}
    </>
  );
}

/**
 * A horizontally scrolling run of controls. The edge with more controls past
 * it fades out, so a row that looks full still reads as scrollable.
 */
function ScrollRow({
  className,
  children,
}: {
  className: string;
  children: React.ReactNode;
}) {
  const fade = useScrollEdgeFade<HTMLDivElement>();
  return (
    <div
      ref={fade.ref}
      style={fade.style}
      className={cn(
        "touch-pan-x overflow-x-auto overscroll-x-contain no-scrollbar",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * An invisible layer over the whole screen, under the bar and its open panel.
 * It takes the tap that dismisses the panel, so the document below does not
 * also act on it. It closes on the finished tap, not the touch-down: closing
 * earlier would unmount it mid-tap and let the rest of that tap land on the
 * document. A swipe produces no click, so it closes when the finger lifts.
 */
function PanelDismiss({ onDismiss }: { onDismiss: () => void }) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 touch-none"
      onPointerDown={(e) => {
        start.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerUp={(e) => {
        const from = start.current;
        start.current = null;
        if (e.pointerType !== "touch" || !from) return;
        const moved = Math.hypot(e.clientX - from.x, e.clientY - from.y);
        if (moved > 10) onDismiss();
      }}
      onClick={onDismiss}
    />
  );
}

/**
 * The transient panel above the bar, at the side of the control that opened
 * it: a floating menu growing out of the bar, or on Material a plain menu that
 * opens upwards from it. It floats over the document instead of adding to the
 * bar's height, so opening it does not resize the canvas.
 */
function PanelRow({
  side,
  bottomInset,
  children,
}: {
  side: "start" | "end";
  bottomInset: number;
  children: React.ReactNode;
}) {
  return (
    <div
      role="menu"
      className={cn(
        "surface-bar absolute bottom-full z-10 mb-0.5 flex w-[220px] max-w-[calc(100%-20px)] flex-col overflow-y-auto overscroll-contain rounded-menu touch-pan-y no-scrollbar",
        // Material: the menu surface (the shared class already makes it
        // opaque), lifted one step more, 4px above the bar, 8px of padding
        // above and below the rows.
        "material:mb-1 material:py-2 material:shadow-raised-2",
        // Room for nine rows as drawn (eight 48px ones on Material), less
        // when the keyboard leaves no space for them above the bar; then the
        // menu scrolls.
        "max-h-[max(126px,min(384px,var(--panel-room)))] material:max-h-[max(160px,min(400px,var(--panel-room)))]",
        // The start menu hangs over the block-type button, which sits after
        // undo and redo, as drawn; the overflow menu hugs the end.
        side === "start"
          ? "start-[min(60px,calc(100%-230px))] material:start-[min(52px,calc(100%-228px))]"
          : "end-2.5 material:end-2",
      )}
      style={
        {
          "--panel-room": `calc(100dvh - ${bottomInset}px - 190px)`,
        } as React.CSSProperties
      }
    >
      {children}
    </div>
  );
}

interface PanelCellProps {
  icon?: MobileToolbarIcon;
  label: string;
  highlighted?: boolean;
  disabled?: boolean;
  onPress: () => void;
}

function PanelCell({
  icon,
  label,
  highlighted = false,
  disabled = false,
  onPress,
}: PanelCellProps) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={highlighted}
      onMouseDown={(e) => {
        // Preserve editor focus without cancelling the menu's touch-pan scroll.
        e.preventDefault();
      }}
      onClick={(e) => {
        e.preventDefault();
        if (!disabled) onPress();
      }}
      disabled={disabled}
      className={cn(
        "chrome-text flex h-[42px] w-full shrink-0 items-center gap-3 px-4 text-start text-foreground transition-colors press-fill",
        "material:h-12 material:px-3",
        "[&>svg]:size-5 [&>svg]:shrink-0",
        disabled && "opacity-30 material:opacity-[0.38]",
      )}
    >
      {icon && (
        // Green, like every icon in the phone's small menus and list rows; on
        // Material grey and 24px, and a chosen row shows the tick instead.
        <span
          className={cn(
            "shrink-0 text-primary material:size-6 material:place-items-center material:text-muted-foreground [&>svg]:size-5 material:[&>svg]:size-6",
            highlighted ? "material:hidden" : "material:grid",
          )}
        >
          {ICONS[icon]}
        </span>
      )}
      {/* Material marks the chosen row with a tick at the start. A row with
          neither a tick nor an icon keeps the slot blank, so labels line up. */}
      {(highlighted || !icon) && (
        <span
          aria-hidden="true"
          className="hidden size-6 shrink-0 material:block"
        >
          {highlighted && <Check className="size-6" />}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {/* Apple ticks the chosen row at the end, in green. */}
      {highlighted && (
        <Check aria-hidden="true" className="text-primary material:hidden" />
      )}
    </button>
  );
}

interface ToolbarButtonProps {
  onPress: () => void;
  disabled?: boolean;
  active?: boolean;
  /** A short text label instead of an icon: drawn as a small pill. */
  text?: boolean;
  "aria-label"?: string;
  children: React.ReactNode;
}

function ToolbarButton({
  onPress,
  disabled = false,
  active = false,
  text = false,
  children,
  ...rest
}: ToolbarButtonProps) {
  return (
    <button
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        // Keep toolbar controls from becoming the active element. Formatting
        // actions preserve the editor focus, while dismiss explicitly blurs the
        // hidden input without causing the viewport to jump to this button.
        e.preventDefault();
      }}
      // Act on the tap, not the touch-down: the buttons sit in a scroll run,
      // and a swipe that starts on one must scroll the bar, not press it. A
      // swipe cancels the pointer, so no click follows.
      onClick={() => {
        if (!disabled) onPress();
      }}
      disabled={disabled}
      className={cn(
        "flex items-center justify-center rounded-full transition-colors",
        // Material: every control is a 48px-tall target. The clear border is
        // the part of the target the pressed and chosen fills stay out of, so
        // they draw 40px high inside it and never run into a neighbour.
        "material:h-12 material:border-y-4 material:border-transparent material:bg-clip-padding",
        text
          ? cn(
              "chrome-text-sm mx-0.5 h-9 max-w-[9.5rem] px-[13px] font-semibold text-foreground",
              // Material: a text button with a drop-down arrow, as drawn. It
              // shows no fill while its menu is open.
              "material:mx-0 material:gap-0.5 material:ps-2.5 material:pe-1 material:font-medium",
              active && "bg-selected material:bg-transparent",
            )
          : cn(
              "h-full w-10 [&>svg]:size-[22px]",
              // Material: a bare 24px icon in a 44px-wide target; a control
              // that is on gets the grey round fill instead of a green icon.
              "material:w-11 material:border-x-2 material:[&>svg]:size-6",
              active
                ? "text-primary material:bg-selected material:text-foreground"
                : "text-foreground",
            ),
        disabled && "opacity-30 material:opacity-[0.38]",
        !disabled && "press-fill",
      )}
      {...rest}
    >
      {text ? (
        <>
          <span className="truncate">{children}</span>
          {/* Material's filled drop-down arrow (Lucide has no filled one). */}
          <svg
            aria-hidden="true"
            className="hidden size-5 shrink-0 material:block"
            viewBox="0 0 24 24"
            fill="currentColor"
          >
            <path d="M7 10l5 5 5-5z" />
          </svg>
        </>
      ) : (
        children
      )}
    </button>
  );
}

function Divider() {
  return (
    <div className="mx-1 h-[22px] w-px shrink-0 bg-hairline material:h-6" />
  );
}
