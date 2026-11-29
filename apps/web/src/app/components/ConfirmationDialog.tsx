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
import { createContext, useCallback, useContext, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { invariant } from "@shared/invariant";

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
    [],
  );

  return (
    <DialogContext.Provider value={{ getConfirmation }}>
      {children}
      <AlertDialog open={isDialogOpen} onOpenChange={setDialogOpen}>
        <AlertDialogContent
          onOpenAutoFocus={(e) => {
            if (!focusConfirm) return;
            e.preventDefault();
            confirmRef.current?.focus();
          }}
        >
          <AlertDialogHeader>
            {dialogTitle && <AlertDialogTitle>{dialogTitle}</AlertDialogTitle>}
            {dialogDescription && <AlertDialogDescription>{dialogDescription}</AlertDialogDescription>}
          </AlertDialogHeader>

          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                setDialogOpen(false);
                confirm(false);
              }}
            >
              {dialogCancelText || t("common.cancel", "Cancel")}
            </AlertDialogCancel>

            <AlertDialogAction
              ref={confirmRef}
              onClick={() => {
                setDialogOpen(false);
                confirm(true);
              }}
            >
              {dialogConfirmText || t("common.confirm", "Confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DialogContext.Provider>
  );
}

export function useConfirmation() {
  const context = useContext(DialogContext);
  invariant(context, "useConfirmation must be used within a ConfirmationDialogProvider");
  return context;
}

