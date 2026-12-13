import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import {
  Form,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownToLine,
  ArrowLeft,
  Check,
  ChevronRight,
  Loader2,
  QrCode,
  RectangleEllipsis,
  TriangleAlert,
  Upload,
} from "lucide-react";
import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import {
  cancelPairing,
  useAcceptInvite,
  useCreateSpace,
} from "../api/spaces.api";
import useMobileLayout from "../hooks/useMobileLayout";
import usePhoneLook from "../hooks/usePhoneLook";
import { decodeInvite, isDeviceLink, isInviteExpired } from "../inviteCode";
import { pairErrorMessage } from "../pairing";
import type { SpaceInvite } from "@/platform/types";
import { SheetHeader } from "./PageDialogShell";
import { QRScannerView } from "./QRScannerView";

/**
 * The small grey label over a group in a phone sheet. Material draws it as a
 * section label: 14/20 medium.
 */
const SECTION_LABEL =
  "chrome-text-xs px-4 text-muted-foreground material:text-[14px] material:leading-5 material:font-medium";

interface AddSpaceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type View = "pick" | "join";

export function AddSpaceDialog({ open, onOpenChange }: AddSpaceDialogProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { isMobile } = useMobileLayout();
  // "Create" moves on Material: from the sheet's top bar to a full-width
  // button under the fields. Everything else is in the classes.
  const material = usePhoneLook() === "material";
  const [view, setView] = useState<View>("pick");

  // --- Create space ---
  const CreateSchema = useMemo(
    () =>
      z.object({
        name: z
          .string()
          .max(50, t("validation.spaceNameTooLong", "Space name is too long")),
      }),
    [t],
  );

  const createForm = useForm<z.infer<typeof CreateSchema>>({
    resolver: zodResolver(CreateSchema),
    defaultValues: { name: "" },
  });

  const { mutate: createSpace, isPending: isCreating } = useCreateSpace({
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["spaces"] });
      onOpenChange(false);
    },
  });

  const [createPersonal, setCreatePersonal] = useState(false);
  const personalSwitchId = useId();
  const createFormId = useId();

  function handleCreate(data: z.infer<typeof CreateSchema>) {
    if (isCreating) return;
    createSpace({ name: data.name, personal: createPersonal });
  }

  // --- Join space ---
  const JoinSchema = useMemo(
    () =>
      z.object({
        code: z
          .string()
          .min(1, t("validation.required", "Required"))
          .refine(
            (val) => decodeInvite(val) !== null,
            t("space.invalidInviteCode", "Invalid invite code"),
          )
          .refine(
            (val) => {
              const invite = decodeInvite(val);
              return !invite || !isInviteExpired(invite);
            },
            t(
              "space.inviteExpired",
              "This invite has expired. Ask for a new one.",
            ),
          ),
      }),
    [t],
  );

  const joinForm = useForm<z.infer<typeof JoinSchema>>({
    resolver: zodResolver(JoinSchema),
    defaultValues: { code: "" },
  });

  const [joinStatus, setJoinStatus] = useState<
    "input" | "connecting" | "done" | "error"
  >("input");
  const [joinTab, setJoinTab] = useState<"code" | "file" | "scan">("code");
  const [inviteFileName, setInviteFileName] = useState("");
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [spaceName, setSpaceName] = useState("");
  const [wasRestored, setWasRestored] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  /** Invite currently being accepted — cancel target on close */
  const activeInviteRef = useRef<SpaceInvite | null>(null);

  const { mutate: acceptInvite } = useAcceptInvite({
    onSuccess: (result) => {
      // The space was already here, archived — no pairing ran, so nothing else
      // will report completion.
      if (result.status !== "restored") return;
      activeInviteRef.current = null;
      setSpaceName(result.spaceName);
      setWasRestored(true);
      setJoinStatus("done");
    },
    onError: (err) => {
      setJoinStatus("error");
      setErrorMsg(err.message);
    },
  });

  function runJoin(invite: SpaceInvite) {
    // Device codes decode cleanly here and would only fail deep in pairing, so
    // name the mistake and point at the flow that wants it. Every entry point
    // (form, scan, file) lands here, so one check covers them all.
    if (isDeviceLink(invite)) {
      setJoinStatus("error");
      setErrorMsg(
        t(
          "space.notASpaceInvite",
          "That's a device code, not a space invite. Use it under Profile → Link a device.",
        ),
      );
      return;
    }
    if (isInviteExpired(invite)) {
      setJoinStatus("error");
      setErrorMsg(
        t("space.inviteExpired", "This invite has expired. Ask for a new one."),
      );
      return;
    }
    setJoinStatus("connecting");
    setWasRestored(false);
    activeInviteRef.current = invite;
    acceptInvite({
      invite,
      callbacks: {
        onConnected: () => {},
        onComplete: (_peer, name) => {
          if (name) setSpaceName(name);
          setJoinStatus("done");
          queryClient.invalidateQueries({ queryKey: ["spaces"] });
          queryClient.invalidateQueries({ queryKey: ["pages"] });
        },
        onError: (code) => {
          setJoinStatus("error");
          setErrorMsg(pairErrorMessage(t, code));
        },
      },
    });
  }

  function handleJoin(data: z.infer<typeof JoinSchema>) {
    const invite = decodeInvite(data.code);
    if (!invite) return;
    runJoin(invite);
  }

  // Reset state when dialog opens/closes
  useEffect(() => {
    if (open) {
      createForm.reset();
      joinForm.reset();
      setCreatePersonal(false);
      setView("pick");
      setJoinStatus("input");
      setJoinTab("code");
      setInviteFileName("");
      setIsDraggingFile(false);
      setSpaceName("");
      setWasRestored(false);
      setErrorMsg("");
    }
    return () => {
      const invite = activeInviteRef.current;
      if (invite) {
        activeInviteRef.current = null;
        cancelPairing(invite);
      }
    };
  }, [open]);

  // Can go back only when not mid-connection
  const canGoBack = view !== "pick";

  function goBack() {
    if (joinStatus === "done") {
      onOpenChange(false);
      return;
    }
    setView("pick");
    setJoinStatus("input");
    setErrorMsg("");
  }

  // Typed but unsubmitted input, which the mobile drawer refuses to be swiped
  // away over. Scoped to the view that owns the field, so the back arrow — the
  // way out of a drawer that will not dismiss itself — always clears the guard.
  const createName = createForm.watch("name");
  const joinCode = joinForm.watch("code");
  // The name field sits on the first screen, not a step of its own. A
  // Material sheet has no close button on that screen (a swipe or a tap
  // outside is its way out), so a typed name must not pin it open there.
  const hasUnsavedInput =
    (view === "pick" && !material && createName.trim() !== "") ||
    (view === "join" && joinStatus === "input" && joinCode.trim() !== "");

  // --- Shared pieces ---

  const close = () => onOpenChange(false);

  /**
   * The button that ends a step. On phone it is the sheet's full-width pill;
   * on desktop it sits bottom right, after Cancel.
   */
  function stepActions(main: React.ReactNode) {
    if (isMobile) return main;
    return (
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={close}>
          {t("common.cancel", "Cancel")}
        </Button>
        {main}
      </DialogFooter>
    );
  }
  const mainSize = isMobile ? "lg" : "default";
  const mainClass = isMobile ? "w-full" : undefined;

  const personalNote = (
    <p
      id={`${personalSwitchId}-note`}
      className="chrome-text-xs text-muted-foreground"
    >
      {t(
        "space.personalSpaceNote",
        "Only your devices can open it. You can't share it later or undo this.",
      )}
    </p>
  );

  function openJoin(tab: "code" | "file" | "scan") {
    setJoinTab(tab);
    setView("join");
  }

  // --- Views ---

  const createError = createForm.formState.errors.name?.message;

  // Phone: the sheet opens straight on the create fields, with the ways to
  // join listed under them. Apple: the name and the switch share one card and
  // "Create" lives in the sheet's top bar. Material: an outlined name field,
  // the switch on a plain row, then "Create" as a full-width button.
  const pickViewMobile = (
    <div className="flex flex-col gap-[18px] material:gap-5">
      <form
        id={createFormId}
        onSubmit={createForm.handleSubmit(handleCreate)}
        className="flex flex-col gap-2"
      >
        <h3 className={cn(SECTION_LABEL, "material:hidden")}>
          {t("space.createNewSpace", "Create new space")}
        </h3>
        <div className="list-card material:gap-2 material:overflow-visible material:rounded-none">
          <label className="list-row material:mx-4 material:w-auto material:rounded-(--radius-field) material:border material:border-edge material:focus-within:border-primary material:has-aria-invalid:border-destructive">
            <input
              {...createForm.register("name")}
              type="text"
              placeholder={t("space.spaceName", "Space name")}
              aria-label={t("space.spaceName", "Space name")}
              aria-invalid={!!createError}
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
            />
          </label>
          <label htmlFor={personalSwitchId} className="list-row">
            <span className="min-w-0 flex-1">
              {t("space.personalSpace", "Keep this space to myself")}
            </span>
            <Switch
              id={personalSwitchId}
              checked={createPersonal}
              onCheckedChange={setCreatePersonal}
              aria-describedby={
                createPersonal ? `${personalSwitchId}-note` : undefined
              }
            />
          </label>
        </div>
        {createError && (
          <p className="chrome-text-xs px-4 text-destructive">{createError}</p>
        )}
        {/* What the switch costs, said once it is on: it cannot be undone. */}
        {createPersonal && <div className="px-4">{personalNote}</div>}
        {material && (
          <div className="flex px-4">
            <Button type="submit" size="lg" loading={isCreating}>
              {t("common.create", "Create")}
            </Button>
          </div>
        )}
      </form>

      <div className="flex flex-col gap-2 material:gap-1">
        <h3 className={SECTION_LABEL}>{t("space.joinSpace", "Join space")}</h3>
        <div className="list-card">
          <JoinRow
            icon={QrCode}
            label={t("scanner.scanQR", "Scan QR")}
            onClick={() => openJoin("scan")}
          />
          <JoinRow
            icon={RectangleEllipsis}
            label={t("space.inviteCode", "Invite code")}
            onClick={() => openJoin("code")}
          />
          <JoinRow
            icon={ArrowDownToLine}
            label={t("onboarding.importFile", "Import file")}
            onClick={() => openJoin("file")}
          />
        </div>
      </div>
    </div>
  );

  // Desktop: the same first screen as the phone, in the dialog's shape. A
  // labelled field, the switch, the ways to join as rows, then Cancel and
  // Create bottom right.
  const pickViewDesktop = (
    <div className="flex flex-col gap-3.5">
      <form
        id={createFormId}
        onSubmit={createForm.handleSubmit(handleCreate)}
        className="flex flex-col gap-3.5"
      >
        <label className="flex flex-col gap-1.5 font-medium">
          {t("space.spaceName", "Space name")}
          <Input
            {...createForm.register("name")}
            placeholder={t("space.spaceNamePlaceholder", "My workspace")}
            aria-invalid={!!createError}
            autoFocus
            className="font-normal"
          />
          {createError && (
            <span className="chrome-text-sm font-normal text-destructive">
              {createError}
            </span>
          )}
        </label>

        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <label
              htmlFor={personalSwitchId}
              className="cursor-pointer font-medium"
            >
              {t("space.personalSpace", "Keep this space to myself")}
            </label>
            {createPersonal && personalNote}
          </div>
          <Switch
            id={personalSwitchId}
            checked={createPersonal}
            onCheckedChange={setCreatePersonal}
            className="mt-px"
            aria-describedby={
              createPersonal ? `${personalSwitchId}-note` : undefined
            }
          />
        </div>
      </form>

      <div className="flex flex-col gap-1.5">
        <h3 className="font-medium">{t("space.joinSpace", "Join space")}</h3>
        <div className="-mx-2 flex flex-col gap-0.5">
          <JoinRow
            icon={QrCode}
            label={t("scanner.scanQR", "Scan QR")}
            onClick={() => openJoin("scan")}
          />
          <JoinRow
            icon={RectangleEllipsis}
            label={t("space.inviteCode", "Invite code")}
            onClick={() => openJoin("code")}
          />
          <JoinRow
            icon={ArrowDownToLine}
            label={t("onboarding.importFile", "Import file")}
            onClick={() => openJoin("file")}
          />
        </div>
      </div>

      <DialogFooter>
        <Button type="button" variant="secondary" onClick={close}>
          {t("common.cancel", "Cancel")}
        </Button>
        <Button type="submit" form={createFormId} loading={isCreating}>
          {t("common.create", "Create")}
        </Button>
      </DialogFooter>
    </div>
  );

  function handleQrScan(data: string) {
    const invite = decodeInvite(data);
    if (!invite) {
      setJoinStatus("error");
      setErrorMsg(t("space.invalidInviteCode", "Invalid invite code"));
      return;
    }
    runJoin(invite);
  }

  async function handleInviteFile(file: File) {
    setIsDraggingFile(false);
    setInviteFileName(file.name);
    try {
      const invite = decodeInvite(await file.text());
      if (!invite) {
        setJoinStatus("error");
        setErrorMsg(t("space.invalidInviteCode", "Invalid invite code"));
        return;
      }
      runJoin(invite);
    } catch {
      setJoinStatus("error");
      setErrorMsg(t("import.failed", "Import failed"));
    }
  }

  function handleFileDrag(event: React.DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setIsDraggingFile(true);
  }

  function handleFileDragLeave(event: React.DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    const nextTarget = event.relatedTarget;
    if (
      nextTarget instanceof Node &&
      event.currentTarget.contains(nextTarget)
    ) {
      return;
    }
    setIsDraggingFile(false);
  }

  function handleFileDrop(event: React.DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    setIsDraggingFile(false);
    const file = event.dataTransfer.files[0];
    if (file) void handleInviteFile(file);
  }

  // Material: nothing here is a row, so the whole step sits 24px in.
  const joinInputView = (
    <div className="flex flex-col gap-3.5 mobile:gap-[18px] material:gap-4 material:px-4">
      {/* Which way the invite arrives */}
      <Tabs
        value={joinTab}
        onValueChange={(value) => setJoinTab(value as typeof joinTab)}
      >
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="scan">{t("scanner.scanQR", "Scan QR")}</TabsTrigger>
          <TabsTrigger value="code">
            {t("share.inviteCode", "Invite Code")}
          </TabsTrigger>
          <TabsTrigger value="file">
            {t("onboarding.importFile", "Import file")}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {/* Invite code tab */}
      {joinTab === "code" && (
        <Form {...joinForm}>
          <form
            onSubmit={joinForm.handleSubmit(handleJoin)}
            className="flex flex-col gap-3.5 mobile:gap-[18px] material:gap-4"
          >
            <p className="chrome-text-sm text-muted-foreground apple-phone:px-4">
              {t(
                "space.joinSpaceNote",
                "By joining, you'll share all pages in this space with its members. Only join spaces from people you trust.",
              )}
            </p>

            <FormField
              control={joinForm.control}
              name="code"
              render={({ field }) => (
                <FormItem className="gap-1.5">
                  <FormLabel className="apple-phone:px-4">
                    {t("space.inviteCode", "Invite code")}
                  </FormLabel>
                  <Textarea
                    {...field}
                    placeholder={t("space.pasteCodeHere", "Paste code here...")}
                    rows={3}
                    autoFocus
                    className="chrome-text-sm break-all font-mono"
                  />
                  <FormMessage className="apple-phone:px-4" />
                </FormItem>
              )}
            />

            {stepActions(
              <Button type="submit" size={mainSize} className={mainClass}>
                {t("space.joinSpace", "Join space")}
              </Button>,
            )}
          </form>
        </Form>
      )}

      {/* Invite file tab */}
      {joinTab === "file" && (
        <div className="flex flex-col gap-3.5">
          <button
            data-file-drop-scope="local"
            type="button"
            onClick={() => fileInputRef.current?.click()}
            onDragEnter={handleFileDrag}
            onDragOver={handleFileDrag}
            onDragLeave={handleFileDragLeave}
            onDrop={handleFileDrop}
            className={cn(
              "flex min-h-32 w-full flex-col items-center justify-center gap-2 rounded-(--radius-control) border border-dashed px-4 py-6 text-muted-foreground outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring mobile:rounded-(--radius-card) material:rounded-xl",
              isDraggingFile
                ? "border-foreground/40 bg-selected"
                : "border-foreground/20 hover:bg-hover press-fill",
            )}
          >
            <Upload className="size-6" />
            <span className="chrome-text font-medium text-foreground">
              {isDraggingFile
                ? t("import.dropFile", "Drop file here")
                : inviteFileName ||
                  t("onboarding.chooseInviteFile", "Choose an invite file")}
            </span>
            <span className="chrome-text-xs">
              {t(
                "onboarding.tasferInviteHint",
                "A .tasferinvite file from your peer",
              )}
            </span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".tasferinvite,text/plain,application/json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleInviteFile(file);
              event.target.value = "";
            }}
            hidden
          />
        </div>
      )}

      {/* QR Scanner tab */}
      {joinTab === "scan" && (
        <QRScannerView
          onScan={handleQrScan}
          onClose={() => setJoinTab("code")}
        />
      )}
    </div>
  );

  function handleCancelJoin() {
    const invite = activeInviteRef.current;
    if (invite) {
      activeInviteRef.current = null;
      cancelPairing(invite);
    }
    setJoinStatus("input");
    setSpaceName("");
  }

  const joinConnectingView = (
    <StatusView
      icon={<Loader2 className="size-5 animate-spin" />}
      title={t("space.connecting", "Connecting...")}
      note={t("space.waitingForPeer", "Waiting for peer to connect...")}
    >
      <Button variant="secondary" onClick={handleCancelJoin}>
        {t("common.cancel", "Cancel")}
      </Button>
    </StatusView>
  );

  const joinDoneView = (
    <StatusView
      icon={<Check className="size-5" />}
      title={
        wasRestored
          ? t(
              "space.restoredSpace",
              'Restored "{{name}}" — you had this space archived.',
              { name: spaceName },
            )
          : t("space.joinedSpace", 'Joined "{{name}}" successfully!', {
              name: spaceName,
            })
      }
    >
      <Button size={mainSize} className={mainClass} onClick={close}>
        {t("common.done", "Done")}
      </Button>
    </StatusView>
  );

  const joinErrorView = (
    <StatusView
      icon={<TriangleAlert className="size-5" />}
      error={errorMsg || t("common.error", "An error occurred")}
    >
      <Button variant="secondary" onClick={() => setJoinStatus("input")}>
        {t("common.tryAgain", "Try again")}
      </Button>
    </StatusView>
  );

  const joinView =
    joinStatus === "input"
      ? joinInputView
      : joinStatus === "connecting"
        ? joinConnectingView
        : joinStatus === "done"
          ? joinDoneView
          : joinErrorView;

  // --- Header ---
  const title =
    view === "pick"
      ? t("space.addSpace", "Add space")
      : t("space.joinSpace", "Join space");

  // --- Render ---
  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange} dirty={hasUnsavedInput}>
        <DrawerContent fit>
          {/* Apple: a round button, the title, and "Create" as a pill.
              Material: the title, with an arrow before it inside a step. */}
          <SheetHeader
            title={title}
            leading={canGoBack ? "back" : "close"}
            leadingLabel={
              canGoBack ? undefined : t("common.cancel", "Cancel")
            }
            onLeading={canGoBack ? goBack : close}
            action={
              view === "pick" && !material ? (
                <Button
                  type="submit"
                  form={createFormId}
                  loading={isCreating}
                >
                  {t("common.create", "Create")}
                </Button>
              ) : undefined
            }
          />
          {/* Material: rows bring 16px of their own, so 8px here puts their
              icons 24px in, under the title. */}
          <div className="px-3 pt-1.5 pb-[30px] material:px-2 material:pt-2 material:pb-4">
            {view === "pick" ? pickViewMobile : joinView}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader className="flex-row items-center gap-1.5">
          {canGoBack && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="-ms-1.5 text-muted-foreground"
              onClick={goBack}
              aria-label={t("common.back", "Back")}
            >
              <ArrowLeft className="rtl:-scale-x-100" />
            </Button>
          )}
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {view === "pick" ? pickViewDesktop : joinView}
      </DialogContent>
    </Dialog>
  );
}

/** One way to join, as a row of the phone's list card. */
function JoinRow({
  icon: Icon,
  label,
  onClick,
}: {
  icon: React.ElementType;
  label: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="list-row" data-icon onClick={onClick}>
      <Icon />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {/* Material rows do not end in a chevron. */}
      <span className="text-muted-foreground/60 material:hidden">
        <ChevronRight className="size-3.5 rtl:rotate-180" />
      </span>
    </button>
  );
}

/** A step that is only a state: waiting, joined, or failed. */
function StatusView({
  icon,
  title,
  note,
  error,
  children,
}: {
  icon: React.ReactNode;
  title?: string;
  note?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 py-6 text-center material:px-4">
      <div className="grid size-12 place-items-center rounded-full bg-pressed text-muted-foreground">
        {icon}
      </div>
      {(title || note) && (
        <div className="flex flex-col gap-1">
          {title && <p className="chrome-text font-medium">{title}</p>}
          {note && (
            <p className="chrome-text-sm text-muted-foreground">{note}</p>
          )}
        </div>
      )}
      {error && <p className="chrome-text text-destructive">{error}</p>}
      {/* Material: the step ends on a text button. */}
      <div data-buttons="text" className="mt-1 flex w-full flex-col items-center">
        {children}
      </div>
    </div>
  );
}
