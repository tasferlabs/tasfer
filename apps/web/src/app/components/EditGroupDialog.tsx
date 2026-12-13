import type React from "react";
import { useEffect, useId, useMemo, useState } from "react";
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Lock,
  MoreVertical,
  Pause,
  Play,
  UserPlus,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Form,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  useUpdateSpace,
  useGetSpace,
  useGetSpaceMembers,
  useCanMakeSpacePersonal,
  useMakeSpacePersonal,
  useArchiveSpace,
  type ISpace,
} from "../api/spaces.api";
import { useConfirmation } from "./ConfirmationDialog";
import { useToast } from "./Toast";
import { useAssetUrl } from "../api/images.api";
import { useAuth } from "../contexts/AuthContext";
import { AvatarPreviewDialog } from "./AvatarPreviewDialog";
import { RelativeDate } from "@/components/ui/relative-date";
import { getDisplayName } from "@tasfer/provider-core/cursors";
import { cn } from "@/lib/utils";
import { DeviceCountBadge } from "./DeviceCountBadge";
import type { ISpaceMember, ISpacePerson } from "../api/spaces.api";
import { getMemberSyncStatus, useSetMemberSyncPaused } from "../api/spaces.api";
import useMobileLayout from "../hooks/useMobileLayout";
import usePhoneLook from "../hooks/usePhoneLook";
import { SheetHeader } from "./PageDialogShell";

/**
 * Material draws the small grey label over a list as a section label: 14/20
 * medium in a 48px row. Added to a label's own classes; it does nothing on
 * Apple or desktop.
 */
const MATERIAL_LABEL =
  "material:flex material:h-12 material:items-center material:pt-2 material:pb-0 material:text-[14px] material:leading-5 material:font-medium";

/** Material: the second line of a two-line tile is 14/20. */
const MATERIAL_SECOND_LINE = "material:text-[14px] material:leading-5";

interface EditGroupDialogProps {
  spaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  openInviteMembers: (spaceId: string) => void;
}

export function EditGroupDialog({
  spaceId,
  open,
  onOpenChange,
  openInviteMembers,
}: EditGroupDialogProps) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  // Material swaps the bottom sheet for a full-screen dialog, so this reads
  // the look. Everything else is in the classes.
  const full = usePhoneLook() === "material";
  // An edited-but-unsaved name, reported up from the tab that owns the field so
  // the drawer can refuse to be swiped away over it. The footer's Close button
  // stays the deliberate way out.
  const [nameEdited, setNameEdited] = useState(false);

  // Phone: the header's Done button saves a changed name on its way out, so
  // it submits the General tab's form by id and shows its progress.
  const nameFormId = useId();
  const [nameSaving, setNameSaving] = useState(false);

  const [tab, setTab] = useState("general");
  const close = () => onOpenChange(false);

  // Phone: the General tab ends in a red "Archive space" row, as drawn. Desktop
  // keeps it in the space's menu. Same question and same call as that menu.
  const { getConfirmation } = useConfirmation();
  const { mutate: archiveSpace, isPending: isArchiving } = useArchiveSpace();
  async function handleArchive() {
    const confirmed = await getConfirmation({
      title: t("space.archiveSpace", "Archive space"),
      description: t(
        "space.confirmArchiveSpace",
        "Archiving deletes nothing. It hides this space on all your devices and stops syncing it — your copy and every member's stay put. Restore it anytime.",
      ),
      confirmText: t("common.archive", "Archive"),
      cancelText: t("common.cancel", "Cancel"),
    });
    if (!confirmed) return;
    archiveSpace(spaceId);
    close();
  }

  // Material draws these as tabs under the top bar; everywhere else the
  // `underline` list looks like the plain segmented one.
  const tabList = (
    <TabsList variant="underline" className="grid w-full grid-cols-2">
      <TabsTrigger value="general">
        {t("common.general", "General")}
      </TabsTrigger>
      <TabsTrigger value="members">
        {t("space.sharing", "Sharing")}
      </TabsTrigger>
    </TabsList>
  );

  // Material: the panels scroll under the tabs, so each is as tall as what is
  // in it instead of filling the screen.
  const tabPanels = (
    <>
      <TabsContent value="general" className="material:flex-none">
        <GeneralTab
          spaceId={spaceId}
          open={open}
          onEditedChange={setNameEdited}
          formId={nameFormId}
          onSavingChange={setNameSaving}
          onDone={isMobile ? close : undefined}
        />
      </TabsContent>
      <TabsContent value="members" className="material:flex-none">
        <MembersTab
          spaceId={spaceId}
          open={open}
          openInviteMembers={() => {
            onOpenChange(false);
            openInviteMembers(spaceId);
          }}
        />
      </TabsContent>
    </>
  );

  if (isMobile) {
    return (
      <Drawer
        open={open}
        onOpenChange={onOpenChange}
        dirty={nameEdited}
        // A full-screen dialog is closed with its X, not dragged away.
        handleOnly={full}
      >
        <DrawerContent fit={!full} fullScreen>
          {/* Apple: a sheet with the tabs as a segmented control in its body.
              Material: a full-screen dialog whose bar and tabs stay put while
              the lists under them scroll. */}
          <Tabs
            value={tab}
            onValueChange={setTab}
            className="gap-0 material:min-h-0 material:flex-1"
          >
            {/* Close, the title, and Done. Done is the one main action on both
                tabs. On General it submits the name form: a changed name is
                saved first, an invalid one keeps the sheet open with its
                message. */}
            <SheetHeader
              title={t("space.settings", "Space settings")}
              onLeading={close}
              fullScreen
              action={
                tab === "general" ? (
                  <Button
                    type="submit"
                    form={nameFormId}
                    loading={nameSaving}
                    // Keep focus in the name field while Done is pressed. The
                    // sheet moves when the field loses focus, and a button
                    // that moves away mid-press never gets its click.
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    {t("common.done", "Done")}
                  </Button>
                ) : (
                  <Button type="button" onClick={close}>
                    {t("common.done", "Done")}
                  </Button>
                )
              }
            />
            <div className="shrink-0 px-3 pt-1.5 material:p-0">{tabList}</div>
            <div className="flex flex-col gap-[18px] px-3 pt-[18px] pb-[30px] material:min-h-0 material:flex-1 material:gap-4 material:overflow-y-auto material:px-4 material:pt-1 material:pb-4">
              {tabPanels}
              {/* Archiving is about the space itself, so it closes the General
                  tab only. Sharing is about people, and ends on the invite
                  row. */}
              {tab === "general" && (
                <div className="list-card shrink-0">
                  <button
                    type="button"
                    className="list-row text-destructive disabled:opacity-50"
                    disabled={isArchiving}
                    onClick={handleArchive}
                  >
                    {/* Material tiles start with an icon. */}
                    <Archive className="apple-phone:hidden" />
                    <span className="min-w-0 flex-1 truncate">
                      {t("space.archiveSpace", "Archive space")}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </Tabs>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("space.settings", "Space settings")}</DialogTitle>
        </DialogHeader>
        <Tabs value={tab} onValueChange={setTab} className="gap-3.5">
          {tabList}
          {tabPanels}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

// --- General Tab ---

function GeneralTab({
  spaceId,
  open,
  onEditedChange,
  formId,
  onSavingChange,
  onDone,
}: {
  spaceId: string;
  open: boolean;
  /** Reports an unsaved edit to the name, which pins the drawer open. */
  onEditedChange: (edited: boolean) => void;
  /** Lets a button outside the form (the sheet's Done) submit it. */
  formId: string;
  /** Reports that the name is being saved, for that outside button. */
  onSavingChange: (saving: boolean) => void;
  /**
   * Phone: called once there is nothing left to save, so the sheet can close.
   * When set, the form has no button of its own.
   */
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const FormSchema = useMemo(
    () =>
      z.object({
        name: z
          .string()
          .max(50, t("validation.spaceNameTooLong", "Space name is too long")),
      }),
    [t],
  );

  // Get the space data from the spaces query cache
  const spaces = queryClient.getQueryData<ISpace[]>(["spaces"]);
  const space = spaces?.find((s) => s.id === spaceId);

  const form = useForm<z.infer<typeof FormSchema>>({
    resolver: zodResolver(FormSchema),
    values: {
      name: space?.name || "",
    },
  });

  const { mutate: updateSpace, isPending: isUpdating } = useUpdateSpace({
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
    },
  });

  useEffect(() => {
    if (open) {
      form.reset();
    }
  }, [open]);

  // Mirror the field's dirty state up to the drawer; a tab switch or a close
  // unmounts this form, and the edit goes with it, so drop the guard too.
  const nameEdited = form.formState.isDirty;
  useEffect(() => {
    onEditedChange(nameEdited);
    return () => onEditedChange(false);
  }, [nameEdited, onEditedChange]);

  useEffect(() => {
    onSavingChange(isUpdating);
    return () => onSavingChange(false);
  }, [isUpdating, onSavingChange]);

  function onSubmit(data: z.infer<typeof FormSchema>) {
    // Done on an untouched name only closes.
    if (onDone && !form.formState.isDirty) {
      onDone();
      return;
    }
    updateSpace(
      { id: spaceId, name: data.name },
      onDone ? { onSuccess: onDone } : undefined,
    );
  }

  return (
    <Form {...form}>
      <form
        id={formId}
        onSubmit={form.handleSubmit(onSubmit)}
        className="flex flex-col gap-3.5 mobile:gap-[18px]"
      >
        <FormField
          control={form.control}
          name="name"
          render={({ field }) =>
            onDone ? (
              // Phone: a small grey label over a one-row card, the way the
              // add-space sheet draws its name field. Material: a section
              // label over an outlined field.
              <FormItem className="gap-2 material:gap-0">
                <FormLabel
                  className={cn(
                    "chrome-text-xs px-4 font-normal text-muted-foreground",
                    MATERIAL_LABEL,
                  )}
                >
                  {t("common.name", "Name")}
                </FormLabel>
                <div className="list-card material:overflow-visible material:rounded-(--radius-field)">
                  <div className="list-row material:rounded-(--radius-field) material:border material:border-edge material:bg-transparent material:focus-within:border-primary material:has-aria-invalid:border-destructive">
                    <input
                      {...field}
                      id={`${formId}-name`}
                      aria-label={t("common.name", "Name")}
                      placeholder={t("space.spaceName", "Space name")}
                      className="h-8 min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
                    />
                  </div>
                </div>
                <FormMessage className="px-4 material:pt-1" />
              </FormItem>
            ) : (
              <FormItem className="gap-1.5">
                <FormLabel>{t("common.name", "Name")}</FormLabel>
                <Input
                  {...field}
                  placeholder={t("space.spaceName", "Space name")}
                />
                <FormMessage />
              </FormItem>
            )
          }
        />

        {/* Desktop: Update, bottom right. Phone: the sheet's Done saves. */}
        {!onDone && (
          <div className="mt-1 flex justify-end">
            <Button type="submit" loading={isUpdating}>
              {t("common.update", "Update")}
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}

// --- Members Tab ---

// Activity tiers derived from a member's last-seen timestamp.
// "online" earns a live presence dot; "active" stays in the main list;
// "inactive" (stale or never seen) is folded into the collapsed group.
type Presence = "online" | "active" | "inactive";

const ONLINE_WINDOW_MS = 30 * 60 * 1000; // 30 minutes
const ACTIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function getPresence(lastSeen: string | null): Presence {
  if (!lastSeen) return "inactive";
  const elapsed = Date.now() - new Date(lastSeen).getTime();
  if (Number.isNaN(elapsed)) return "inactive";
  if (elapsed <= ONLINE_WINDOW_MS) return "online";
  if (elapsed <= ACTIVE_WINDOW_MS) return "active";
  return "inactive";
}

function MemberAvatar({
  avatar,
  name,
  onClick,
  deviceCount = 1,
}: {
  avatar?: string | null;
  name?: string | null;
  onClick: (event: React.MouseEvent) => void;
  /** Devices this person is in the space from — counted on a corner badge. */
  deviceCount?: number;
}) {
  const avatarUrl = useAssetUrl(avatar);
  return (
    <div className="relative shrink-0">
      <div
        // Material: the 40px mark of a two-line tile.
        className="chrome-text-xs flex size-7 items-center justify-center overflow-hidden rounded-full avatar-tint material:size-10 material:text-[15px] material:font-medium"
        style={{ cursor: "pointer" }}
        // Lets the shared press feedback treat it as a control (see press.ts).
        data-pressable=""
        onClick={onClick}
      >
        {avatarUrl ? (
          <img src={avatarUrl} alt="" className="size-full object-cover" />
        ) : (
          name?.charAt(0).toUpperCase() || "?"
        )}
      </div>
      <DeviceCountBadge count={deviceCount} placement="top" />
    </div>
  );
}

/** Disclosure chevron, pointing at the content it opens in either direction. */
function DisclosureChevron({ expanded }: { expanded: boolean }) {
  return (
    <ChevronDown
      className={cn(
        "size-3.5 shrink-0 transition-transform motion-reduce:transition-none",
        !expanded && "-rotate-90 rtl:rotate-90",
      )}
    />
  );
}

/**
 * A person's devices carry no name of their own — every one of them publishes
 * the same profile. The key fragment is what tells two of them apart.
 */
function deviceFingerprint(publicKey: string): string {
  return publicKey.slice(0, 6);
}

function DeviceRow({
  device,
  isSelf,
}: {
  device: ISpaceMember;
  /** The device this app is running on, named rather than fingerprinted. */
  isSelf: boolean;
}) {
  const { t } = useTranslation();
  const online = getPresence(device.lastSeen) === "online";
  return (
    <li className="chrome-text-xs flex items-center gap-2 py-1">
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          online ? "bg-primary" : "bg-muted-foreground/40",
        )}
      />
      <span className="truncate">
        {isSelf ? (
          t("space.thisDevice", "This device")
        ) : (
          <span className="font-mono">{deviceFingerprint(device.id)}</span>
        )}
      </span>
      <span className="ms-auto shrink-0 text-muted-foreground">
        {device.lastSeen ? (
          <RelativeDate date={device.lastSeen} />
        ) : (
          t("space.noActivity", "No activity")
        )}
      </span>
    </li>
  );
}

/**
 * Pause or resume syncing with one member — every device of theirs at once,
 * since the register holds the person rather than the machine they happened to
 * join from.
 *
 * Person-private, reversible, and not access control: they keep their place in
 * the space, they are never told, and in a space with other members the same
 * changes can still reach them by another route. What it buys is one fewer
 * connection for this person's devices to keep alive — worth spending on a
 * member who is never coming back, not on one who is merely quiet.
 */
function MemberSyncButton({
  spaceId,
  member,
}: {
  spaceId: string;
  member: ISpacePerson;
}) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();
  const { getConfirmation } = useConfirmation();
  const { mutate, isPending } = useSetMemberSyncPaused();
  // A member who never set a name still has to be nameable in a question about
  // them, which a row showing an empty string does not have to be.
  const name = getDisplayName(
    { name: member.userName },
    t("collaboration.anonymous", "Anonymous"),
  );

  async function handleChange(paused: boolean) {
    if (paused) {
      // What they were last known to hold and we never got: the one part of
      // this decision the person cannot see for themselves.
      const status = await getMemberSyncStatus(member);
      const stranded = status.unsyncedOps ?? 0;
      const confirmed = await getConfirmation({
        title: t("space.pauseSyncTitle", "Pause syncing with {{name}}?", {
          name,
        }),
        description:
          stranded > 0
            ? t("space.pauseSyncBodyPending", {
                count: stranded,
                defaultValue_one:
                  "Your devices stop connecting to theirs until you resume. They stay in the space, and they last reported {{count, number}} change this device never received — paused, it can only reach you through another member.",
                defaultValue_other:
                  "Your devices stop connecting to theirs until you resume. They stay in the space, and they last reported {{count, number}} changes this device never received — paused, those can only reach you through another member.",
              })
            : t(
                "space.pauseSyncBody",
                "Your devices stop connecting to theirs until you resume. They stay in the space, and in a shared space your changes can still reach them through another member.",
              ),
        confirmText: t("space.pauseSyncConfirm", "Pause"),
        cancelText: t("common.cancel", "Cancel"),
      });
      if (!confirmed) return;
    }
    mutate({ spaceId, member, paused });
  }

  // A menu rather than a switch: pausing is a decision that opens a question and
  // takes effect once answered, not a setting that flips under the finger. It
  // hides behind the dots because it is the rare errand on a row whose ordinary
  // job is to show who is here — and because a row carrying its own verb reads
  // as if that verb were the point of the row.
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          // 44px on phone: this is a tap target of its own inside the row.
          size={isMobile ? "icon" : "icon-sm"}
          className="text-muted-foreground"
          disabled={isPending}
          aria-label={t("space.memberActions", "Actions for {{name}}", { name })}
        >
          <MoreVertical className="size-4 material:size-6" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {member.syncPaused ? (
          <DropdownMenuItem onSelect={() => handleChange(false)}>
            <Play className="size-4" aria-hidden />
            {t("space.resume", "Resume")}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => handleChange(true)}>
            <Pause className="size-4" aria-hidden />
            {t("space.pauseSyncConfirm", "Pause")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MemberRow({
  member,
  spaceId,
  dimmed,
  onPreview,
  selfDeviceId,
}: {
  member: ISpacePerson;
  spaceId: string;
  dimmed?: boolean;
  onPreview: (avatar: string | null, name: string | null) => void;
  /** Public key of the device this app runs on, when known. */
  selfDeviceId?: string;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const presence = getPresence(member.lastSeen);
  // Paused devices are left out here. This list answers where in the space a
  // person is reachable, and a device this person has set aside is not one of
  // those places — listed, it would read as somewhere their changes can still
  // arrive from, and its ageing timestamp would tell that story more loudly
  // every day. Resuming one is Settings → Profile's job, which is where they
  // are kept to hand.
  //
  // Pausing a whole person marks every device of theirs, so their row folds
  // down to nothing here — which is right: they are already sitting in the
  // Paused group, where the row itself is the thing to act on.
  const devices = useMemo(
    () => member.devices.filter((device) => !device.syncPaused),
    [member.devices],
  );

  // Counted the same way for the same reason: a count is a count of what the
  // list shows, or opening it makes a liar of one of the two.
  const deviceCount = devices.length;
  // One device is the row itself — there is no tree to open under it.
  const expandable = deviceCount > 1;
  const devicesId = `member-devices-${member.id}`;
  const deviceLabel = t("common.deviceCount", {
    count: deviceCount,
    defaultValue_one: "{{count, number}} device",
    defaultValue_other: "{{count, number}} devices",
  });

  const summary = (
    <>
      <MemberAvatar
        avatar={member.userAvatar}
        name={member.userName}
        deviceCount={deviceCount}
        onClick={(event) => {
          // Inside an expandable row the avatar keeps its own job: opening the
          // picture, not the device list.
          event.stopPropagation();
          onPreview(member.userAvatar ?? null, member.userName);
        }}
      />
      <div className="min-w-0 flex-1 text-start">
        <p className="chrome-text truncate font-medium material:font-normal">
          {member.userName}
        </p>
        <p
          className={cn(
            "chrome-text-xs truncate text-muted-foreground tabular-nums",
            MATERIAL_SECOND_LINE,
          )}
        >
          {member.lastSeen ? (
            <RelativeDate date={member.lastSeen} />
          ) : (
            t("space.noActivity", "No activity")
          )}
          {deviceCount > 1 && <> · {deviceLabel}</>}
        </p>
      </div>
      {presence === "online" && (
        // The one green dot: this person is here now.
        <span className="chrome-text-xs inline-flex shrink-0 items-center gap-1.5 text-muted-foreground">
          <span className="size-[7px] rounded-full bg-primary" />
          {t("space.online", "Online")}
        </span>
      )}
      {expandable && (
        <span className="text-muted-foreground">
          <DisclosureChevron expanded={expanded} />
        </span>
      )}
    </>
  );

  // The card is the wrapper, so the dots sit inside it rather than stranded
  // beside it. What the card holds still splits in two: a button covering the
  // whole summary, and the menu alongside — an expandable row is itself a
  // button, and a button cannot nest in one.
  //
  // Desktop: a row with 8px corners that fills on hover. Apple: a row of the
  // list card, at least 52px tall, with a hairline above every row but the
  // first. Material: a 72px tonal tile, 2px from the next, no hairline.
  // This person's own row has nothing to pause here: their devices are theirs,
  // and Settings → Profile is where those are paused.
  const isSelf = member.devices.some((device) => device.id === selfDeviceId);

  // On phone the dots button brings its own breathing room, so the card only
  // adds 6px after it (4px on Material). A row without the dots ends on the
  // chevron or the "Online" label instead, and needs the full 16px gutter
  // itself. Material: the 40px mark sits 8px in and the name 8px after it.
  const cardClass = cn(
    "flex w-full min-w-0 items-center gap-1 rounded-control px-2 py-1.5 transition-colors hover:bg-hover mobile:min-h-[52px] mobile:rounded-none mobile:py-1 mobile:ps-4 material:min-h-[72px] material:py-2 material:ps-2",
    isSelf ? "mobile:pe-4" : "mobile:pe-1.5 material:pe-1",
    (dimmed || member.syncPaused) && "opacity-60",
  );
  const summaryClass =
    "flex min-w-0 flex-1 items-center gap-3 self-stretch rounded-control text-start outline-none focus-visible:ring-3 focus-visible:ring-ring material:gap-2";

  return (
    <div className="relative mobile:[&+&]:before:absolute mobile:[&+&]:before:inset-x-4 mobile:[&+&]:before:top-0 mobile:[&+&]:before:h-px mobile:[&+&]:before:bg-hairline material:rounded-[4px] material:bg-tile material:[&+&]:before:hidden">
      <div className={cardClass}>
        {expandable ? (
          <button
            type="button"
            className={summaryClass}
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-controls={devicesId}
          >
            {summary}
          </button>
        ) : (
          <div className={summaryClass}>{summary}</div>
        )}
        {!isSelf && <MemberSyncButton spaceId={spaceId} member={member} />}
      </div>

      {expandable && (
        // Grid rows animate from nothing to content height without the height
        // having to be measured.
        <div
          id={devicesId}
          // Collapsed rows stay mounted for the animation, so take them out of
          // the reading and tabbing order rather than just hiding them.
          inert={!expanded}
          className={cn(
            "grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none",
            expanded ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
          )}
        >
          {/* The clip sits on a wrapper so the list can keep a gap below it:
              padding on the clipped box itself would not collapse to nothing. */}
          <div className="overflow-hidden">
            <ul
              className="ms-6 mb-2 border-s border-hairline ps-3.5 mobile:ms-[30px] mobile:mb-3 mobile:pe-4 material:ms-7"
              aria-label={t("space.devicesHeading", "Devices")}
            >
              {devices.map((device) => (
                <DeviceRow
                  key={device.id}
                  device={device}
                  isSelf={device.id === selfDeviceId}
                />
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Top level of the tree: an activity group. It only becomes a toggle when
 * there is another group to weigh it against — a lone group is just a label.
 */
function GroupHeader({
  label,
  count,
  expanded,
  onToggle,
  controls,
}: {
  label: string;
  count: number;
  expanded?: boolean;
  onToggle?: () => void;
  controls?: string;
}) {
  const className = cn(
    "chrome-text-xs flex w-full items-center gap-1 rounded-control px-2 py-1 text-muted-foreground mobile:px-4",
    MATERIAL_LABEL,
  );

  if (!onToggle) {
    return (
      <p className={cn(className, "tabular-nums")}>
        {label} · {count}
      </p>
    );
  }

  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        className,
        "tabular-nums outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring mobile:min-h-11",
      )}
      aria-expanded={expanded}
      aria-controls={controls}
    >
      <DisclosureChevron expanded={!!expanded} />
      <span>{label}</span>
      <span className="opacity-70">· {count}</span>
    </button>
  );
}

function MembersTab({
  spaceId,
  open,
  openInviteMembers,
}: {
  spaceId: string;
  open: boolean;
  openInviteMembers: () => void;
}) {
  const { t } = useTranslation();
  const { isMobile } = useMobileLayout();

  const [previewMember, setPreviewMember] = useState<{
    avatar: string | null;
    name: string | null;
  } | null>(null);
  const previewAvatarUrl = useAssetUrl(previewMember?.avatar);

  const [showActive, setShowActive] = useState(true);
  const [showInactive, setShowInactive] = useState(false);
  const [showPaused, setShowPaused] = useState(false);
  // Naming the device this app runs on beats fingerprinting it.
  const { user: self } = useAuth();

  const { data: members, isLoading: isLoadingMembers } = useGetSpaceMembers(
    open ? spaceId : undefined,
  );
  const { data: space } = useGetSpace(open ? spaceId : undefined);

  const { getConfirmation } = useConfirmation();
  const { toast } = useToast();
  // Asked of the platform, never re-derived here: the rule is enforced in the
  // engine, and a second copy of it in the UI would be the one that goes stale.
  const { data: canMakePersonal } = useCanMakeSpacePersonal(
    open ? spaceId : undefined,
  );
  const { mutate: makePersonal, isPending: isMakingPersonal } =
    useMakeSpacePersonal({
      onError: () =>
        toast.error(
          t("space.makePersonalFailed", "Could not make this space personal"),
        ),
    });

  // The warning lives in the confirm step rather than beside the button: this
  // is the only door in the app that does not open again, and a line of small
  // print under a button is not where someone reads that.
  async function handleMakePersonal() {
    const confirmed = await getConfirmation({
      title: t("space.makePersonal", "Make personal"),
      description: t(
        "space.makePersonalConfirm",
        "Only your devices will open this space. This can't be undone.",
      ),
      confirmText: t("space.makePersonal", "Make personal"),
      cancelText: t("common.cancel", "Cancel"),
    });
    if (confirmed) makePersonal(spaceId);
  }

  const handlePreview = (avatar: string | null, name: string | null) =>
    setPreviewMember({ avatar, name });

  // Split by activity tier so stale / never-seen members can be folded away
  // instead of bloating the list. Each group is sorted most-recent-first.
  const { active, inactive, paused } = useMemo(() => {
    const byRecent = (a: ISpaceMember, b: ISpaceMember) => {
      if (!a.lastSeen && !b.lastSeen) return 0;
      if (!a.lastSeen) return 1;
      if (!b.lastSeen) return -1;
      return new Date(b.lastSeen).getTime() - new Date(a.lastSeen).getTime();
    };
    const active: ISpacePerson[] = [];
    const inactive: ISpacePerson[] = [];
    const paused: ISpacePerson[] = [];
    for (const member of members ?? []) {
      // Paused takes the member out of the activity tiers entirely. It is a
      // decision this person made rather than something the member did, and
      // this is the group they will come back to when they want it undone —
      // so it must not depend on how recently that member happened to be seen.
      if (member.syncPaused) paused.push(member);
      else if (getPresence(member.lastSeen) === "inactive") inactive.push(member);
      else active.push(member);
    }
    return {
      active: active.sort(byRecent),
      inactive: inactive.sort(byRecent),
      paused: paused.sort(byRecent),
    };
  }, [members]);

  const hasMembers =
    active.length > 0 || inactive.length > 0 || paused.length > 0;
  // With nobody active, keep the folded groups open so the panel isn't empty.
  const inactiveExpanded = showInactive || active.length === 0;
  const pausedExpanded =
    showPaused || (active.length === 0 && inactive.length === 0);

  // Phone: every list sits in one curved card. Desktop: plain rows.
  const rowsClass = isMobile ? "list-card" : "flex flex-col gap-0.5";
  const groupClass = "flex flex-col gap-0.5 mobile:gap-2 material:gap-0";
  const renderRows = (people: ISpacePerson[], dimmed?: boolean) =>
    people.map((member) => (
      <MemberRow
        key={member.id}
        member={member}
        spaceId={spaceId}
        dimmed={dimmed}
        onPreview={handlePreview}
        selfDeviceId={self?.id}
      />
    ));
  const activeShown = showActive || inactive.length === 0;

  return (
    <div className="flex flex-col gap-3.5 mobile:gap-[18px] material:gap-4">
      {isLoadingMembers && (
        <p className="chrome-text text-muted-foreground mobile:px-4 material:pt-4">
          {t("common.loading", "Loading...")}
        </p>
      )}
      {!isLoadingMembers && !hasMembers && (
        <p className="chrome-text text-muted-foreground mobile:px-4 material:pt-4">
          {t("space.noMembers", "No members yet")}
        </p>
      )}

      {active.length > 0 && (
        <div className={groupClass}>
          {inactive.length > 0 ? (
            <GroupHeader
              label={t("space.active", "Active")}
              count={active.length}
              expanded={showActive}
              onToggle={() => setShowActive((v) => !v)}
              controls="space-members-active"
            />
          ) : (
            // A lone list still gets its small grey label, as drawn.
            <h3
              className={cn(
                "chrome-text-xs px-2 text-muted-foreground mobile:px-4",
                MATERIAL_LABEL,
              )}
            >
              {t("space.members", "Members")}
            </h3>
          )}
          <div
            id="space-members-active"
            className={activeShown ? rowsClass : undefined}
          >
            {activeShown && renderRows(active)}
          </div>
        </div>
      )}

      {inactive.length > 0 && (
        <div className={groupClass}>
          <GroupHeader
            label={t("space.inactive", "Inactive")}
            count={inactive.length}
            expanded={inactiveExpanded}
            onToggle={
              active.length > 0 ? () => setShowInactive((v) => !v) : undefined
            }
            controls="space-members-inactive"
          />
          <div
            id="space-members-inactive"
            className={inactiveExpanded ? rowsClass : undefined}
          >
            {inactiveExpanded && renderRows(inactive, true)}
          </div>
        </div>
      )}

      {paused.length > 0 && (
        <div className={groupClass}>
          <GroupHeader
            label={t("space.pausedGroup", "Paused")}
            count={paused.length}
            expanded={pausedExpanded}
            onToggle={
              active.length > 0 || inactive.length > 0
                ? () => setShowPaused((v) => !v)
                : undefined
            }
            controls="space-members-paused"
          />
          <div
            id="space-members-paused"
            className={pausedExpanded ? rowsClass : undefined}
          >
            {pausedExpanded && renderRows(paused)}
          </div>
        </div>
      )}

      {space?.personal ? (
        <p className="chrome-text-xs text-muted-foreground mobile:px-4">
          {t(
            "space.personalSpaceMembersNote",
            "This space is yours alone. Only your own devices can open it, and it cannot be shared.",
          )}
        </p>
      ) : isMobile ? (
        <div className="list-card">
          <button
            type="button"
            className="list-row"
            data-icon
            onClick={openInviteMembers}
          >
            <UserPlus />
            <span className="min-w-0 flex-1 truncate">
              {t("share.inviteMembers", "Invite members")}
            </span>
            {/* Material tiles do not end in a chevron. */}
            <span className="text-muted-foreground/60 material:hidden">
              <ChevronRight className="size-3.5 rtl:rotate-180" />
            </span>
          </button>
          {canMakePersonal === true && (
            <button
              type="button"
              className="list-row disabled:opacity-50"
              data-icon
              disabled={isMakingPersonal}
              onClick={handleMakePersonal}
            >
              <Lock />
              <span className="min-w-0 flex-1 truncate">
                {t("space.makePersonal", "Make personal")}
              </span>
            </button>
          )}
        </div>
      ) : (
        <div className="mt-1 flex justify-end gap-2">
          {canMakePersonal === true && (
            <Button
              variant="ghost"
              className="text-muted-foreground"
              loading={isMakingPersonal}
              onClick={handleMakePersonal}
            >
              {t("space.makePersonal", "Make personal")}
            </Button>
          )}
          <Button variant="secondary" onClick={openInviteMembers}>
            {t("share.inviteMembers", "Invite members")}
          </Button>
        </div>
      )}

      <AvatarPreviewDialog
        open={!!previewMember}
        onOpenChange={(open) => { if (!open) setPreviewMember(null); }}
        imageUrl={previewAvatarUrl}
        name={previewMember?.name}
        initials={
          previewMember?.avatar
            ? null
            : previewMember?.name?.charAt(0).toUpperCase() || "?"
        }
      />
    </div>
  );
}
