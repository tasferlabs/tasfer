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
import { nativeAlert } from "@/native/nativeUi";

interface UnsavedChangesDialogContextProps {
  showUnsavedChangesDialog: () => Promise<boolean>;
}

export const UnsavedChangesDialogContext = createContext<
  UnsavedChangesDialogContextProps | undefined
>(undefined);

export function UnsavedChangesDialogProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  // The question is a bottom sheet on glass and a centred dialog everywhere
  // else, Material included: there a yes/no is a dialog with text buttons.
  const asSheet = usePhoneLook() === "glass";
  const [isOpen, setIsOpen] = useState(false);
  const resolveRef = useRef<((value: boolean) => void) | null>(null);

  const showUnsavedChangesDialog = useCallback(() => {
    // In the iOS app the question is a system alert; waiting is the safe
    // answer, so it is the Cancel button.
    const native = nativeAlert({
      title: t("editor.unsavedChanges", "Unsaved Changes"),
      message: t(
        "editor.changesBeingSaved",
        "Your changes are still being saved. Are you sure you want to leave?",
      ),
      buttons: [
        { id: "leave", title: t("space.leaveAnyway", "Leave Anyway") },
        {
          id: "wait",
          title: t("common.wait", "Wait"),
          role: "cancel",
          preferred: true,
        },
      ],
    });
    if (native) return native.then((id) => id === "leave");
    return new Promise<boolean>((resolve) => {
      resolveRef.current = resolve;
      setIsOpen(true);
    });
  }, [t]);

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open);
    // If dialog is closing without explicit action (e.g., Escape key), treat as "Wait"
    if (!open && resolveRef.current) {
      resolveRef.current(false);
      resolveRef.current = null;
    }
  };

  const handleWait = () => {
    if (resolveRef.current) {
      resolveRef.current(false);
      resolveRef.current = null;
    }
  };

  const handleLeave = () => {
    if (resolveRef.current) {
      resolveRef.current(true);
      resolveRef.current = null;
    }
  };

  const title = t("editor.unsavedChanges", "Unsaved Changes");
  const description = t(
    "editor.changesBeingSaved",
    "Your changes are still being saved. Are you sure you want to leave?",
  );
  const leaveLabel = t("space.leaveAnyway", "Leave Anyway");
  const waitLabel = t("common.wait", "Wait");

  return (
    <UnsavedChangesDialogContext.Provider value={{ showUnsavedChangesDialog }}>
      {children}
      {asSheet ? (
        // Glass: the same question as a bottom sheet. Waiting is the safe
        // answer, so it is the green one; swiping the sheet away also waits.
        <PhoneSheet
          open={isOpen}
          onOpenChange={handleOpenChange}
          title={title}
          description={description}
          hideClose
        >
          <SheetButtons>
            <Button
              variant="secondary"
              size="lg"
              onClick={() => {
                handleLeave();
                setIsOpen(false);
              }}
            >
              {leaveLabel}
            </Button>
            <Button
              size="lg"
              onClick={() => {
                handleWait();
                setIsOpen(false);
              }}
            >
              {waitLabel}
            </Button>
          </SheetButtons>
        </PhoneSheet>
      ) : (
        <AlertDialog open={isOpen} onOpenChange={handleOpenChange}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{title}</AlertDialogTitle>
              <AlertDialogDescription>{description}</AlertDialogDescription>
            </AlertDialogHeader>

            <AlertDialogFooter>
              <AlertDialogAction variant="secondary" onClick={handleLeave}>
                {leaveLabel}
              </AlertDialogAction>
              <AlertDialogCancel variant="default" onClick={handleWait}>
                {waitLabel}
              </AlertDialogCancel>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </UnsavedChangesDialogContext.Provider>
  );
}

export function useUnsavedChangesDialog() {
  const context = useContext(UnsavedChangesDialogContext);
  invariant(
    context,
    "useUnsavedChangesDialog must be used within a UnsavedChangesDialogProvider"
  );
  return context;
}
