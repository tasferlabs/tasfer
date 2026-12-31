import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
} from "@/components/ui/drawer";
import { RadioMark } from "@/components/ui/radio-mark";
import { cn } from "@/lib/utils";
import type {
  LinkNameChoice,
  LinkProfile,
  PairCallbacks,
  SpaceInvite,
} from "@/platform/types";
import { Check } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAssetUrl } from "../api/images.api";
import useMobileLayout from "../hooks/useMobileLayout";
import { SheetHeader } from "./PageDialogShell";

type Side = "theirs" | "mine";

/**
 * The name question of a device link, for the two screens that take a code.
 * `ask` answers `PairCallbacks.onChooseName`; `question` is what to show while
 * it waits.
 */
export function useLinkNameQuestion() {
  const [question, setQuestion] = useState<LinkNameChoice | null>(null);
  const resolveRef = useRef<((side: Side) => void) | null>(null);
  /** The answer given for a code, so a retry of it does not ask again. */
  const answerRef = useRef<{ secret: string; side: Side } | null>(null);

  /** Drop the question unanswered: the link was cancelled or failed. */
  const dismiss = useCallback(() => {
    resolveRef.current = null;
    setQuestion(null);
  }, []);

  const ask = useCallback(
    (invite: SpaceInvite): NonNullable<PairCallbacks["onChooseName"]> =>
      (choice) => {
        const given = answerRef.current;
        if (given?.secret === invite.secret) return Promise.resolve(given.side);
        return new Promise((resolve) => {
          resolveRef.current = (side) => {
            answerRef.current = { secret: invite.secret, side };
            resolveRef.current = null;
            setQuestion(null);
            resolve(side);
          };
          setQuestion(choice);
        });
      },
    [],
  );

  const answer = useCallback((side: Side) => resolveRef.current?.(side), []);

  return { question, ask, answer, dismiss };
}

function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((word) => [...word][0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

function NameRow({
  profile,
  where,
  checked,
  group,
  onSelect,
}: {
  profile: LinkProfile;
  where: string;
  checked: boolean;
  group: string;
  onSelect: () => void;
}) {
  // Null until the photo's bytes are here, which the other device's rarely are
  // before linking; its initials stand in.
  const avatarUrl = useAssetUrl(profile.avatar);
  return (
    // A real radio button, so the arrow keys move between the two names.
    <label
      data-selected={checked || undefined}
      className="list-row h-auto min-h-12 cursor-pointer has-focus-visible:ring-3 has-focus-visible:ring-ring mobile:min-h-[60px] material:min-h-[72px]"
    >
      <input
        type="radio"
        name={group}
        checked={checked}
        onChange={onSelect}
        className="sr-only"
      />
      <RadioMark checked={checked} />
      <span className="avatar-tint chrome-text-xs grid size-7 shrink-0 place-items-center overflow-hidden rounded-full mobile:size-9">
        {avatarUrl ? (
          <img src={avatarUrl} alt="" className="size-full object-cover" />
        ) : (
          <span aria-hidden>{initialsOf(profile.name)}</span>
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col text-start">
        <span className="truncate" dir="auto">
          {profile.name}
        </span>
        <span className="chrome-text-xs text-muted-foreground">{where}</span>
      </span>
      {/* Material marks the choice with the radio button instead. */}
      {checked && <Check aria-hidden className="material:hidden" />}
    </label>
  );
}

/**
 * Asks which name, and the photo with it, to keep when two devices that already
 * have different ones are linked. Shown on the device the code was entered on,
 * before anything is shared, so closing it leaves both as they were.
 */
export function LinkNameDialog({
  question,
  onAnswer,
  onCancel,
}: {
  question: LinkNameChoice;
  onAnswer: (side: Side) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  const [side, setSide] = useState<Side>("theirs");
  const group = useId();

  const title = t("device.nameTitle", "Which name do you want to keep?");
  const description = t(
    "device.nameDescription",
    "Both devices will show as one person. Your spaces and notes from both are kept.",
  );

  const names = (
    <div
      role="radiogroup"
      aria-label={title}
      className={isMobile ? "list-card" : "flex flex-col gap-0.5"}
    >
      <NameRow
        profile={question.theirs}
        where={t("device.nameOnOther", "On your other device")}
        checked={side === "theirs"}
        group={group}
        onSelect={() => setSide("theirs")}
      />
      <NameRow
        profile={question.mine}
        where={t("device.nameOnThis", "On this device")}
        checked={side === "mine"}
        group={group}
        onSelect={() => setSide("mine")}
      />
    </div>
  );
  const note = (
    <p className="chrome-text-xs text-muted-foreground mobile:px-4">
      {t("device.nameLater", "You can change it later in Settings → Profile.")}
    </p>
  );
  const confirm = (
    <Button
      size={isMobile ? "lg" : "default"}
      onClick={() => onAnswer(side)}
    >
      {t("device.linkDevices", "Link devices")}
    </Button>
  );
  const onOpenChange = (open: boolean) => {
    if (!open) onCancel();
  };

  if (isMobile) {
    return (
      <Drawer open onOpenChange={onOpenChange}>
        <DrawerContent fit>
          <SheetHeader
            title={title}
            titleClassName="whitespace-normal text-balance apple-phone:leading-tight"
            onLeading={onCancel}
          />
          <div
            className={cn(
              "flex flex-col gap-[18px] px-3 pt-1.5 pb-[30px]",
              "material:gap-4 material:px-2 material:pt-0 material:pb-4",
            )}
          >
            <DrawerDescription className="px-4 text-center material:text-start">
              {description}
            </DrawerDescription>
            {names}
            {note}
            <div className="grid material:px-4">{confirm}</div>
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {names}
        {note}
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            {t("common.cancel", "Cancel")}
          </Button>
          {confirm}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
