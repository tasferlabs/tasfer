/**
 * Whether a dialog, sheet or menu currently makes the app behind it inert.
 *
 * Modal floating surfaces do that through the app's shared layered-surface
 * contract (the body stops taking pointer events), which covers dialogs,
 * drawers, sheets and menus without naming any of them. `aria-modal` is the
 * fallback for custom surfaces outside Radix.
 */
export function isModalSurfaceOpen(): boolean {
  return (
    document.body.style.pointerEvents === "none" ||
    document.querySelector('[aria-modal="true"]') !== null
  );
}
