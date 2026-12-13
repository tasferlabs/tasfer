import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { restorePage } from "../api/pages.api";
import { useToast } from "../components/Toast";

/**
 * The "Page archived · Undo" toast, for a page archived without asking first.
 * Undo restores the page, and reopens it when it was the open one.
 */
export function useArchivedToast() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return useCallback(
    (id: string, { reopen }: { reopen: boolean }) => {
      async function undo() {
        try {
          await restorePage({ id });
          queryClient.invalidateQueries({ queryKey: ["pages"] });
          queryClient.invalidateQueries({ queryKey: ["pages-archived"] });
          queryClient.invalidateQueries({ queryKey: ["spaces"] });
          if (reopen) navigate(`/page/${id}`);
        } catch (error) {
          console.error("Failed to undo archive:", error);
          toast.error(t("archive.restoreFailed", "Couldn't restore the page"));
        }
      }

      toast({
        message: t("page.archived", "Page archived"),
        duration: 6000,
        action: {
          label: t("common.undo", "Undo"),
          onClick: () => void undo(),
        },
      });
    },
    [navigate, queryClient, t, toast],
  );
}
