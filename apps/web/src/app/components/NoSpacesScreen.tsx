import { Plus } from "lucide-react";
import { TimelineIcon } from "./TimelineIcon";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import EmptyStateIllustration from "./illustrations/empty-state";

/**
 * Content-area state for someone who archived every space.
 *
 * The setup flow deliberately does not run again here: this person already has
 * an identity and a profile, and archiving is reversible, so what they need is
 * the two ways back in — not the keypair explainer a first-run user gets.
 * Layout renders this in place of the routed page, so the editor never mounts
 * without a space and never flashes a skeleton it cannot resolve.
 */
export function NoSpacesScreen({
  onCreateSpace,
}: {
  onCreateSpace: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    // Centred and quiet: a faint drawing, a title, one grey line, and one main
    // button with a quieter one beside it. On the Material look the title is
    // regular weight; the shared Button draws the main one as the filled pill
    // and the quieter one as tonal. Only the 18px icons are set here.
    <div className="chrome-text mx-auto flex h-full w-full max-w-[440px] flex-col items-center justify-center gap-2 p-6 text-center">
      <EmptyStateIllustration
        aria-hidden="true"
        className="mb-3 w-full max-w-[150px] text-muted-foreground/40"
      />
      <h2 className="text-[20px] leading-[26px] font-semibold text-balance mobile:text-[22px] mobile:leading-[28px] material:font-normal">
        {t("space.noSpacesOpen", "No spaces open")}
      </h2>
      <p className="text-pretty text-muted-foreground">
        {t(
          "space.noSpacesOpenHint",
          "Everything you archived is still there. Restoring a space brings its pages back with it.",
        )}
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2 mobile:w-full mobile:max-w-[320px] mobile:flex-col mobile:items-stretch mobile:gap-2.5 material:gap-3">
        <Button
          onClick={onCreateSpace}
          className="mobile:h-(--control-h-lg)"
        >
          <Plus className="size-4 material:size-[18px]" />
          {t("space.createSpace", "Create space")}
        </Button>
        <Button
          variant="secondary"
          onClick={() => navigate("/timeline")}
          className="mobile:h-(--control-h-lg)"
        >
          <TimelineIcon className="size-4 material:size-[18px]" />
          {t("timeline.title", "Timeline")}
        </Button>
      </div>
    </div>
  );
}
