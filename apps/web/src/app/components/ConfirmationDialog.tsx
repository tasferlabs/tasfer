import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import usePhoneLook from "../hooks/usePhoneLook";
import { PhoneSheet, SheetButtons } from "./PageDialogShell";
import { createContext, useCallback, useContext, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { invariant } from "@shared/invariant";
import { nativeConfirm } from "@/native/nativeUi";

interface DialogContextProps {
  getConfirmation: ({
    title,
    description,
    cancelText,
    confirmText,
    focusConfirm,
  }: {
    title: string;
    description: string;
    cancelText?: string;
    confirmText?: string;
    /**
     * Start with the keyboard on the confirm button, so Enter confirms. Only
     * for actions that are easy to take back; the default starts on Cancel.
     */
    focusConfirm?: boolean;
  }) => Promise<boolean>;
}

export const DialogContext = createContext<DialogContextProps | undefined>(undefined);

export function ConfirmationDialogProvider({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  // The question is a bottom sheet on Apple and a centred dialog everywhere
  // else, Material included: there a yes/no is a dialog with text buttons.
  const asSheet = usePhoneLook() === "apple";
  const [isDialogOpen, setDialogOpen] = useState(false);
  const [dialogTitle, setDialogTitle] = useState("");
  const [dialogDescription, setDialogDescription] = useState("");
  const [dialogCancelText, setDialogCancelText] = useState("");
  const [dialogConfirmText, setDialogConfirmText] = useState("");
  const [focusConfirm, setFocusConfirm] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const [confirm, setConfirm] = useState<(value: boolean) => void>(() => {});

  const getConfirmation = useCallback(
    ({
      title,
      description,
      cancelText,
      confirmText,
      focusConfirm,
    }: {
      title: string;
      description: string;
      cancelText?: string;
      confirmText?: string;
      focusConfirm?: boolean;
    }) => {
      // In the iOS app the question is a system alert.
      const native = nativeConfirm({
        title,
        message: description,
        cancelTitle: cancelText || t("common.cancel", "Cancel"),
        confirmTitle: confirmText || t("common.confirm", "Confirm"),
      });
      if (native) return native;
      setDialogOpen(true);
      setDialogTitle(title);
      setDialogDescription(description);
      setDialogCancelText(cancelText || "");
      setDialogConfirmText(confirmText || "");
      setFocusConfirm(focusConfirm ?? false);
      return new Promise<boolean>((resolve) => {
        setConfirm(() => resolve);
      });
    },
    [t],
  );

  const cancel = () => {
    setDialogOpen(false);
    confirm(false);
  };
  const accept = () => {
    setDialogOpen(false);
    confirm(true);
  };
  // Escape or a swipe closes the question without pressing a button. That is a
  // no: the caller still has to hear it, to put back what it was about to do.
  const onOpenChange = (open: boolean) => {
    if (open) setDialogOpen(true);
    else cancel();
  };
  const cancelLabel = dialogCancelText || t("common.cancel", "Cancel");
  const confirmLabel = dialogConfirmText || t("common.confirm", "Confirm");

  return (
    <DialogContext.Provider value={{ getConfirmation }}>
      {children}
      {asSheet ? (
        // Apple: the same question as a bottom sheet, with the two answers as
        // a row of pills. Cancel comes first, so it takes the keyboard unless
        // the caller asked for the confirm button.
        <PhoneSheet
          open={isDialogOpen}
          onOpenChange={onOpenChange}
          title={dialogTitle}
          description={dialogDescription || undefined}
          hideClose
          contentProps={{
            onOpenAutoFocus: (e) => {
              if (!focusConfirm) return;
              e.preventDefault();
              confirmRef.current?.focus();
            },
          }}
        >
          <SheetButtons>
            <Button variant="secondary" size="lg" onClick={cancel}>
              {cancelLabel}
            </Button>
            <Button ref={confirmRef} size="lg" onClick={accept}>
              {confirmLabel}
            </Button>
          </SheetButtons>
        </PhoneSheet>
      ) : (
        <AlertDialog open={isDialogOpen} onOpenChange={onOpenChange}>
          <AlertDialogContent
            onOpenAutoFocus={(e) => {
              if (!focusConfirm) return;
              e.preventDefault();
              confirmRef.current?.focus();
            }}
          >
            <AlertDialogHeader>
              {dialogTitle && (
                <AlertDialogTitle>{dialogTitle}</AlertDialogTitle>
              )}
              {dialogDescription && (
                <AlertDialogDescription>
                  {dialogDescription}
                </AlertDialogDescription>
              )}
            </AlertDialogHeader>

            <AlertDialogFooter>
              <AlertDialogCancel variant="secondary" onClick={cancel}>
                {cancelLabel}
              </AlertDialogCancel>

              <AlertDialogAction ref={confirmRef} onClick={accept}>
                {confirmLabel}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </DialogContext.Provider>
  );
}

export function useConfirmation() {
  const context = useContext(DialogContext);
  invariant(context, "useConfirmation must be used within a ConfirmationDialogProvider");
  return context;
}

