import { Grid3x3, Minus, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "../components/ui/drawer";
import useMobileLayout from "../app/hooks/useMobileLayout";
import { usePreventMobileKeyboard } from "../app/hooks/usePreventMobileKeyboard";
import { cn } from "@/lib/utils";

/** Clamp bounds for the grid. A matrix stays at least 1×1 (removing it entirely
 *  is a plain text delete, not a resize). The upper cap is deliberately small:
 *  the canvas measures a math block's glyphs up to the caret on every edit
 *  (`measureTextUpToIndex`), which grows super-linearly with the block's length,
 *  so a big grid (e.g. 8×8 ≈ 64 cells) makes editing sluggish. Capping each
 *  dimension keeps a matrix comfortably inside the responsive range. A grid that
 *  is already larger (e.g. imported) can still be shrunk — only growth is
 *  blocked. */
const MIN_DIM = 1;
const MAX_DIM = 6;

interface MatrixEditorProps {
  open: boolean;
  /** Live dimensions of the grid the caret sits in (the source of truth). */
  rows: number;
  cols: number;
  /** Apply a new size to the document. The parent re-reads the grid and feeds the
   *  updated `rows`/`cols` back, so the preview always mirrors the real matrix. */
  onResize: (rows: number, cols: number) => void;
  onClose: () => void;
}

/**
 * The consolidated matrix editor: a grid-shaped preview plus row/column steppers.
 * Increasing a dimension appends empty cells; decreasing trims from the
 * bottom/right. Rendered as a modal dialog on desktop and a bottom drawer on
 * touch — the same "Edit matrix" entry point on the context menu and the mobile
 * toolbar opens it. It never shows raw LaTeX; only the abstract grid shape.
 */
export function MatrixEditor({
  open,
  rows,
  cols,
  onResize,
  onClose,
}: MatrixEditorProps) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  // The drawer covers the editor on touch; keep the soft keyboard down while it
  // is up (mirrors the link/image drawers).
  usePreventMobileKeyboard(isMobile && open);

  // Only the floor is clamped here; growth past MAX_DIM is prevented by disabling
  // the increment button, so shrinking an already-oversized grid still steps by
  // one instead of snapping down to the cap.
  const setRows = (next: number) => onResize(Math.max(MIN_DIM, next), cols);
  const setCols = (next: number) => onResize(rows, Math.max(MIN_DIM, next));

  const content = (
    <div className="flex flex-col items-center gap-5">
      <div className="flex w-full flex-col gap-3">
        <Stepper
          label={t("editor.math.matrix.rows", "Rows")}
          value={rows}
          onDecrement={() => setRows(rows - 1)}
          onIncrement={() => setRows(rows + 1)}
          decrementLabel={t("editor.math.matrix.removeRow", "Remove row")}
          incrementLabel={t("editor.math.matrix.addRow", "Add row")}
        />
        <Stepper
          label={t("editor.math.matrix.columns", "Columns")}
          value={cols}
          onDecrement={() => setCols(cols - 1)}
          onIncrement={() => setCols(cols + 1)}
          decrementLabel={t("editor.math.matrix.removeColumn", "Remove column")}
          incrementLabel={t("editor.math.matrix.addColumn", "Add column")}
        />
      </div>

      <MatrixPreview rows={rows} cols={cols} />
      <div className="chrome-text-sm tabular-nums text-muted-foreground">
        {rows} × {cols}
      </div>
    </div>
  );

  const title = t("editor.math.matrix.title", "Edit matrix");
  const description = t(
    "editor.math.matrix.description",
    "Add or remove rows and columns.",
  );

  if (isMobile) {
    return (
      <Drawer
        open={open}
        onOpenChange={(next) => !next && onClose()}
        modal
        dismissible
        shouldScaleBackground={false}
      >
        <DrawerContent>
          <div className="mx-auto w-full max-w-sm">
            <DrawerHeader>
              <DrawerTitle className="flex items-center gap-2">
                <Grid3x3
                  aria-hidden="true"
                  className="size-5 text-muted-foreground"
                />
                {title}
              </DrawerTitle>
              <DrawerDescription>{description}</DrawerDescription>
            </DrawerHeader>
            <div className="px-5 pb-6">{content}</div>
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-xs sm:max-w-xs">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Grid3x3
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {content}
      </DialogContent>
    </Dialog>
  );
}

/** A schematic of the grid's shape — one bordered box per cell. Purely the
 *  matrix's dimensions, never its LaTeX content. */
function MatrixPreview({ rows, cols }: { rows: number; cols: number }) {
  return (
    // 140px = a MAX_DIM (6) grid of size-5 (20px) cells with gap-1 (4px):
    // 6·20 + 5·4. min-* rather than fixed so an oversized imported grid can
    // still overflow instead of clipping.
    <div className="flex min-h-[140px] min-w-[140px] items-center justify-center">
      <div
        className="grid gap-1"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: rows * cols }, (_, i) => (
          <div
            key={i}
            className="size-5 rounded-[5px] bg-pressed shadow-edge"
          />
        ))}
      </div>
    </div>
  );
}

interface StepperProps {
  label: string;
  value: number;
  onDecrement: () => void;
  onIncrement: () => void;
  decrementLabel: string;
  incrementLabel: string;
}

function Stepper({
  label,
  value,
  onDecrement,
  onIncrement,
  decrementLabel,
  incrementLabel,
}: StepperProps) {
  return (
    <div className="flex items-center justify-between">
      <span className="font-medium text-foreground">{label}</span>
      <div className="flex items-center gap-1">
        <StepperButton
          aria-label={decrementLabel}
          disabled={value <= MIN_DIM}
          onClick={onDecrement}
        >
          <Minus className="size-4" />
        </StepperButton>
        <span className="w-7 text-center tabular-nums text-foreground">
          {value}
        </span>
        <StepperButton
          aria-label={incrementLabel}
          disabled={value >= MAX_DIM}
          onClick={onIncrement}
        >
          <Plus className="size-4" />
        </StepperButton>
      </div>
    </div>
  );
}

function StepperButton({
  children,
  disabled,
  onClick,
  ...rest
}: {
  children: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
  "aria-label": string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      // Keep the editor's stored selection (the matrix anchor) intact — a
      // pointer-down that stole focus would drop the caret out of the grid.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        // The grey fill of a secondary button: 28px on desktop, a 44px round
        // tap target on phone.
        "flex size-(--control-h-sm) items-center justify-center rounded-(--radius-button-sm) bg-pressed text-foreground outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring mobile:size-11",
        disabled ? "opacity-30" : "hover:bg-foreground/15 press-fill [--press-fill:color-mix(in_oklab,var(--foreground)_15%,transparent)]",
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
