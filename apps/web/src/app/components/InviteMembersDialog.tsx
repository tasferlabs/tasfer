import type React from "react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Check,
  Copy,
  FileDown,
  QrCode,
  RectangleEllipsis,
  TriangleAlert,
  UserCheck,
} from "lucide-react";
import { encode } from "uqr";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import "dayjs/locale/ar";
import { Button } from "@/components/ui/button";
import { P2PTutorial, useP2PTutorialSeen } from "./P2PTutorial";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  useCreateInvite,
  useWaitForPeer,
  cancelPairing,
  getInvite,
  getSpace,
  revokeInvite,
} from "../api/spaces.api";
import type { PairCallbacks, SpaceInvite, Peer } from "@/platform/types";
import useMobileLayout from "../hooks/useMobileLayout";
import { getDisplayName } from "@tasfer/provider-core/cursors";
import { encodeInvite, mintEphemeralInvite } from "../inviteCode";
import { pairErrorMessage } from "../pairing";
import { downloadFile } from "@/downloadFile";
import { SheetHeader } from "./PageDialogShell";

dayjs.extend(relativeTime);

interface InviteMembersDialogProps {
  spaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Joined peer shown in the list */
interface JoinedPeer {
  publicKey: string;
  name: string;
  joinedAt: number;
}

type Tab = "qr" | "code" | "file";
type Phase = "setup" | "share";

const HOUR_MS = 3_600_000;

/**
 * Backstop TTL for the QR invite. It normally dies when the dialog closes;
 * this only bounds a session whose dialog never closes.
 */
const QR_TTL_MS = HOUR_MS;

/** Lifetime options for the shareable (code/file) invite */
const INVITE_TTLS = [
  { ms: HOUR_MS, key: "share.ttl1h", fallback: "1 hour" },
  { ms: 12 * HOUR_MS, key: "share.ttl12h", fallback: "12 hours" },
  { ms: 24 * HOUR_MS, key: "share.ttl1d", fallback: "1 day" },
  { ms: 7 * 24 * HOUR_MS, key: "share.ttl7d", fallback: "7 days" },
] as const;

const DEFAULT_TTL_INDEX = 0;

/** Material: the second line of a two-line row is 14/20. */
const MATERIAL_SECOND_LINE = "material:text-[14px] material:leading-5";

/** "3nH5tQZB…MaXY" style preview of an invite code */
function shortCode(invite: SpaceInvite): string {
  const code = encodeInvite(invite);
  return `${code.slice(0, 8)}…${code.slice(-4)}`;
}

function inviteFileName(spaceName: string | null): string {
  const base =
    spaceName?.replace(/[\\/:*?"<>|]/g, "").trim() || "tasfer-invite";
  return `${base}.tasferinvite`;
}

export function InviteMembersDialog({
  spaceId,
  open,
  onOpenChange,
}: InviteMembersDialogProps) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { isMobile } = useMobileLayout();
  const dateLocale = i18n.language?.startsWith("ar") ? "ar" : "en";

  // Whether the walkthrough has been read follows the person across their
  // devices, so it is read from the replicated register rather than held here.
  // `dismissed` is only this dialog session: reading it through to the end hides
  // it without waiting for the write to land.
  const { seen: tutorialSeen, loaded: tutorialLoaded } = useP2PTutorialSeen();
  const [tutorialDismissed, setTutorialDismissed] = useState(false);
  const showTutorial = tutorialLoaded && !tutorialSeen && !tutorialDismissed;
  const [phase, setPhase] = useState<Phase>("setup");
  /** Ephemeral QR invite — dies with the dialog */
  const [qrInvite, setQrInvite] = useState<SpaceInvite | null>(null);
  /** Persisted invite backing the code + file tabs — outlives the dialog */
  const [invite, setInvite] = useState<SpaceInvite | null>(null);
  /** The space's pending invite, shown in the "Active invites" section */
  const [activeInvite, setActiveInvite] = useState<SpaceInvite | null>(null);
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState<"idle" | "listening" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const [joinedPeers, setJoinedPeers] = useState<JoinedPeer[]>([]);
  const [tab, setTab] = useState<Tab>("qr");
  const [spaceName, setSpaceName] = useState<string | null>(null);
  const [ttlIndex, setTtlIndex] = useState(DEFAULT_TTL_INDEX);
  const justJoinedRef = useRef<string | null>(null);
  const ttlLabelId = useId();

  const { mutate: createInvite, isPending: creating } = useCreateInvite({
    onSuccess: (inv) => {
      setInvite(inv);
      setActiveInvite(inv);
      setQrInvite(mintEphemeralInvite(spaceId, QR_TTL_MS));
      setStatus("listening");
      setPhase("share");
    },
    onError: (err) => {
      setStatus("error");
      setErrorMsg(err.message);
    },
  });

  const { mutate: waitForPeer } = useWaitForPeer({
    onError: (err) => {
      setStatus("error");
      setErrorMsg(err.message);
    },
  });

  // Reset to the setup phase each time the dialog opens and load the space's
  // pending invite for the "Active invites" section.
  useEffect(() => {
    if (open && spaceId) {
      setPhase("setup");
      setQrInvite(null);
      setInvite(null);
      setActiveInvite(null);
      setCopied(false);
      setStatus("idle");
      setErrorMsg("");
      setJoinedPeers([]);
      setTab("qr");
      setTtlIndex(DEFAULT_TTL_INDEX);
      justJoinedRef.current = null;
      setTutorialDismissed(false);

      getInvite(spaceId).then(
        (existing) => setActiveInvite(existing),
        () => {},
      );
      getSpace(spaceId).then(
        (space) => setSpaceName(space.name),
        () => setSpaceName(null),
      );
    }
  }, [open, spaceId]);

  // Closing the dialog kills the QR invite; the persistent one keeps listening.
  useEffect(() => {
    if (open || !qrInvite) return;
    setQrInvite(null);
    cancelPairing(qrInvite);
  }, [open, qrInvite]);

  const peerCallbacks = useCallback(
    (): PairCallbacks => ({
      onComplete: (peer: Peer) => {
        justJoinedRef.current = peer.publicKey;
        setJoinedPeers((prev) => {
          if (prev.some((p) => p.publicKey === peer.publicKey)) return prev;
          return [
            ...prev,
            {
              publicKey: peer.publicKey,
              name: peer.name,
              joinedAt: Date.now(),
            },
          ];
        });
        queryClient.invalidateQueries({ queryKey: ["spaces"] });
        queryClient.invalidateQueries({ queryKey: ["space-members", spaceId] });
        // Clear the "just joined" highlight after animation
        setTimeout(() => {
          justJoinedRef.current = null;
        }, 2000);
      },
      onError: (code) => {
        setStatus("error");
        setErrorMsg(pairErrorMessage(t, code));
      },
    }),
    [queryClient, spaceId, t],
  );

  // Listen on both invites while the dialog is open
  useEffect(() => {
    if (!qrInvite || status !== "listening") return;
    waitForPeer({ invite: qrInvite, callbacks: peerCallbacks() });
  }, [qrInvite, status]);

  useEffect(() => {
    if (!invite || status !== "listening") return;
    waitForPeer({ invite, callbacks: peerCallbacks() });
  }, [invite, status]);

  const handleGenerate = useCallback(() => {
    createInvite({ spaceId, ttlMs: INVITE_TTLS[ttlIndex].ms });
  }, [createInvite, spaceId, ttlIndex]);

  const handleRevoke = useCallback(() => {
    revokeInvite(spaceId);
    setActiveInvite(null);
    // Revoked while it is the one on screen: nothing is left to show, so go
    // back to where a new one is made.
    if (phase === "share") {
      if (qrInvite) cancelPairing(qrInvite);
      setQrInvite(null);
      setInvite(null);
      setStatus("idle");
      setPhase("setup");
    }
  }, [spaceId, phase, qrInvite]);

  const handleViewActive = useCallback(() => {
    if (!activeInvite) return;
    setInvite(activeInvite);
    setQrInvite(null);
    setTab("qr");
    setStatus("listening");
    setPhase("share");
  }, [activeInvite]);

  const handleCopy = useCallback(() => {
    if (!invite) return;
    navigator.clipboard.writeText(encodeInvite(invite));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [invite]);

  const handleDownload = useCallback(async () => {
    if (!invite) return;
    await downloadFile(
      new Blob([encodeInvite(invite)], { type: "text/plain" }),
      inviteFileName(spaceName),
      "text/plain",
    );
  }, [invite, spaceName]);

  const expiresFromNow = (inv: SpaceInvite) =>
    dayjs(inv.expiresAt).locale(dateLocale).fromNow();

  const displayedQrInvite = qrInvite ?? invite;

  const close = () => onOpenChange(false);

  // Material: a section label, 14/20 medium.
  const sectionLabel =
    "chrome-text-xs text-muted-foreground mobile:px-4 material:text-[14px] material:leading-5 material:font-medium";
  const hintText = "chrome-text-sm text-muted-foreground mobile:px-4";
  const noteText = "chrome-text-xs text-muted-foreground mobile:px-4";
  const stack = "flex min-w-0 flex-col gap-3.5 mobile:gap-[18px] material:gap-4";
  const group = "flex min-w-0 flex-col gap-1.5 mobile:gap-2 material:gap-1";
  // A boxed row: a well on desktop, a list card on Apple. On Material the
  // sheet itself is the surface, so the card paints nothing and its rows are
  // plain rows of the sheet.
  const box = isMobile
    ? "list-card"
    : "surface-well overflow-hidden rounded-(--radius-control)";
  const boxRow =
    "flex min-h-[52px] min-w-0 items-center gap-3 px-3 py-2 mobile:px-4 material:gap-4";
  // Material: a two-line row is 72px.
  const twoLine = "material:min-h-[72px]";
  // Material: what is not a row (the switcher, a field, the main button)
  // sits 24px from the sheet's edges, in line with the title.
  const inset = "material:px-4";

  /**
   * The buttons that end a step. Phone: the sheet's full-width pill, with the
   * round button in the top bar as the way out. Desktop: bottom right, Cancel
   * first.
   */
  function stepActions(main?: React.ReactNode) {
    if (isMobile) {
      return main ? <div className={cn("flex flex-col", inset)}>{main}</div> : null;
    }
    return (
      <DialogFooter>
        <Button variant="secondary" onClick={close}>
          {t("common.cancel", "Cancel")}
        </Button>
        {main}
      </DialogFooter>
    );
  }
  const mainSize = isMobile ? "lg" : "default";
  const mainClass = isMobile ? "w-full" : undefined;

  const tabs: { id: Tab; label: string; icon: React.ElementType }[] = [
    { id: "qr", label: t("share.qrCode", "QR Code"), icon: QrCode },
    {
      id: "code",
      label: t("share.inviteCode", "Invite Code"),
      icon: RectangleEllipsis,
    },
    { id: "file", label: t("share.fileTab", "File"), icon: FileDown },
  ];
  const currentTab = tabs.find(({ id }) => id === tab) ?? tabs[0];
  const sharing = phase === "share";

  // How the invite travels. Always on top, before and after one is made.
  // Material draws it as segmented buttons with a check on the chosen one.
  const tabSwitch = (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(value as Tab)}
      className={inset}
    >
      <TabsList className="grid w-full grid-cols-3">
        {tabs.map(({ id, label }) => (
          <TabsTrigger key={id} value={id} className="mobile:text-foreground">
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );

  // What each way asks of the other person, and where the invite will show.
  const waysCopy: Record<Tab, { title: string; hint: string }> = {
    qr: {
      title: t("share.previewQrTitle", "Scan with a phone"),
      hint: t(
        "share.previewCodeHint",
        "The code shows here once you create the invite.",
      ),
    },
    code: {
      title: t("share.previewCodeTitle", "Copy and paste a code"),
      hint: t(
        "share.previewCodeHint",
        "The code shows here once you create the invite.",
      ),
    },
    file: {
      title: t("share.previewFileTitle", "Send a file"),
      hint: t(
        "share.previewFileHint",
        "The file is ready once you create the invite.",
      ),
    },
  };

  // Before an invite exists: one slim row saying what this way will give.
  // Material draws it as the square the code will fill: 200px, 16px corners,
  // tonal, with the way's icon and name in it and the hint under it.
  const emptyRow = (
    <div className={box}>
      <div
        className={cn(
          boxRow,
          "gap-3.5 py-3 mobile:py-3.5 material:flex-col material:gap-3 material:py-0 material:text-center",
        )}
      >
        <div
          aria-hidden
          className="grid size-14 shrink-0 place-items-center rounded-[10px] border border-dashed border-foreground/25 text-muted-foreground mobile:size-[60px] mobile:rounded-[14px] material:size-[200px] material:content-center material:gap-2 material:rounded-2xl material:border-0 material:bg-surface-high"
        >
          <currentTab.icon
            className="size-[26px] mobile:size-7 material:size-14"
            strokeWidth={1.4}
          />
          <span className="chrome-text-xs hidden material:block">
            {currentTab.label}
          </span>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="chrome-text font-medium">{waysCopy[tab].title}</span>
          <span className="chrome-text-sm text-muted-foreground">
            {waysCopy[tab].hint}
          </span>
        </div>
      </div>
    </div>
  );

  // The invite itself, in the shape the tab asks for.
  const inviteBody = (
    <>
      {/* QR Code tab */}
      {tab === "qr" &&
        displayedQrInvite &&
        (isMobile ? (
          // Phone: the code stays big and centred, for another phone to scan.
          <div className={group}>
            <InviteQr
              value={encodeInvite(displayedQrInvite)}
              size={192}
              label={t("share.qrCode", "QR Code")}
              // Material: 16px corners. The tile stays white there too, so
              // the code scans.
              className="mx-auto my-1 rounded-(--radius-card) p-3.5 material:rounded-2xl"
            />
            <span className={cn(hintText, "text-center")}>
              {t(
                "share.scanQrHint",
                "Scan this QR code with the Tasfer mobile app to join",
              )}
            </span>
          </div>
        ) : (
          // Desktop: the row the empty state drew, now holding the code.
          <div className={box}>
            <div className="flex min-w-0 items-center gap-4 p-3">
              <InviteQr
                value={encodeInvite(displayedQrInvite)}
                size={148}
                label={t("share.qrCode", "QR Code")}
                className="rounded-[6px] p-2.5"
              />
              <div className="flex min-w-0 flex-col gap-1">
                <span className="chrome-text font-medium">
                  {waysCopy.qr.title}
                </span>
                <span className="chrome-text-sm text-muted-foreground">
                  {t(
                    "share.scanQrHint",
                    "Scan this QR code with the Tasfer mobile app to join",
                  )}
                </span>
              </div>
            </div>
          </div>
        ))}

      {/* Invite code tab */}
      {tab === "code" && invite && (
        <div className={group}>
          <span className={hintText}>
            {t(
              "share.shareCodeHint",
              'Share this code with people you want to invite. They can join using "Join space".',
            )}
          </span>
          {/* Material: the code sits in an outlined field, with Copy as a
              text button inside it. */}
          <div
            className={cn(
              box,
              "material:mx-4 material:rounded-(--radius-field) material:border material:border-edge",
            )}
          >
            <div className={cn(boxRow, "pe-1.5 mobile:pe-1.5")}>
              <code
                className="chrome-text-sm min-w-0 flex-1 truncate text-start font-mono select-text"
                dir="ltr"
              >
                {encodeInvite(invite)}
              </code>
              <Button
                variant="ghost"
                size={isMobile ? "default" : "sm"}
                className="shrink-0 text-muted-foreground material:text-accent-text"
                onClick={handleCopy}
              >
                {copied ? <Check /> : <Copy />}
                {copied
                  ? t("share.copied", "Copied!")
                  : t("share.copy", "Copy")}
              </Button>
            </div>
          </div>
          <span className={noteText}>
            {t(
              "share.inviteStaysActive",
              "Peers can keep joining until the invite expires, even if you close this dialog.",
            )}{" "}
            {t("share.expiresRelative", "Expires {{when}}", {
              when: expiresFromNow(invite),
            })}
          </span>
        </div>
      )}

      {/* File tab */}
      {tab === "file" && invite && (
        <div className={group}>
          <span className={hintText}>
            {t(
              "share.saveFileHint",
              "Save the invite as a .tasferinvite file and send it to your peer. They can join by importing it.",
            )}
          </span>
          <div className={box}>
            <div className={cn(boxRow, twoLine)}>
              <FileDown className="size-4 shrink-0 text-muted-foreground mobile:size-[22px] mobile:text-primary material:size-6 material:text-muted-foreground" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span
                  className="chrome-text truncate text-start font-medium material:font-normal"
                  dir="ltr"
                >
                  {inviteFileName(spaceName)}
                </span>
                <span
                  className={cn(
                    "chrome-text-xs truncate text-muted-foreground",
                    MATERIAL_SECOND_LINE,
                  )}
                >
                  {t("share.encryptedInvite", "Encrypted invite")}
                  {" · "}
                  {t("share.expiresRelative", "Expires {{when}}", {
                    when: expiresFromNow(invite),
                  })}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Joined peers list */}
      {joinedPeers.length > 0 && (
        <div className={group}>
          <span className={cn(sectionLabel, "tabular-nums")}>
            {t("share.joined", "Joined")} ({joinedPeers.length})
          </span>
          <div className={box}>
            {joinedPeers.map((peer) => (
              <PeerRow
                key={peer.publicKey}
                peer={peer}
                isNew={justJoinedRef.current === peer.publicKey}
              />
            ))}
          </div>
        </div>
      )}
    </>
  );

  // What the row says about the invite: its code, and when it runs out.
  const activeInviteText = activeInvite && (
    <>
      <span
        className="chrome-text truncate text-start font-mono font-medium material:font-normal"
        dir="ltr"
      >
        {shortCode(activeInvite)}
      </span>
      <span
        className={cn(
          "chrome-text-xs truncate text-start text-muted-foreground",
          MATERIAL_SECOND_LINE,
        )}
      >
        {t("share.expiresRelative", "Expires {{when}}", {
          when: expiresFromNow(activeInvite),
        })}
      </span>
    </>
  );

  // The invites this device has out, each with its way to end it.
  const activeInvites = (
    <div className={group}>
      <h3 className={sectionLabel}>
        {t("share.activeInvites", "Active invites")}
      </h3>
      {activeInvite ? (
        <div className={box}>
          <div className={cn(boxRow, twoLine, "pe-1.5 mobile:pe-1.5")}>
            {sharing ? (
              <div className="flex min-w-0 flex-1 flex-col">
                {activeInviteText}
              </div>
            ) : (
              // Tapping the invite opens it again, to share it once more.
              <button
                type="button"
                onClick={handleViewActive}
                aria-label={t("common.view", "View")}
                className="flex min-w-0 flex-1 flex-col rounded-control outline-none focus-visible:ring-3 focus-visible:ring-ring"
              >
                {activeInviteText}
              </button>
            )}
            <Button
              variant="ghost"
              size={isMobile ? "default" : "sm"}
              className="shrink-0 px-2.5 font-medium text-destructive hover:text-destructive mobile:px-2.5 mobile:font-medium"
              onClick={handleRevoke}
            >
              {t("share.revoke", "Revoke")}
            </Button>
          </div>
        </div>
      ) : (
        <p className={hintText}>
          {t("share.noActiveInvites", "No active invites.")}
        </p>
      )}
    </div>
  );

  // How long a new invite lasts. Only asked before one is made.
  const expiry = (
    <div className={group}>
      <span className={sectionLabel} id={ttlLabelId}>
        {t("share.expiresAfter", "Expires after")}
      </span>
      {/* Material: segmented buttons. One outline around the group, the
          chosen one tonal with a check before its label. */}
      <div
        role="group"
        aria-labelledby={ttlLabelId}
        className="flex h-[30px] gap-0.5 rounded-(--radius-control) bg-pressed p-0.5 mobile:h-9 mobile:rounded-[18px] material:mx-4 material:my-1 material:h-11 material:gap-0 material:overflow-hidden material:rounded-full material:border material:border-edge material:bg-transparent material:p-0"
      >
        {INVITE_TTLS.map((ttl, i) => (
          <button
            key={ttl.key}
            type="button"
            aria-pressed={i === ttlIndex}
            onClick={() => setTtlIndex(i)}
            className="group/ttl chrome-text-sm min-w-0 flex-1 truncate rounded-[6px] px-1.5 font-medium text-muted-foreground tabular-nums outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-foreground/15 aria-pressed:text-foreground mobile:rounded-2xl mobile:text-foreground material:flex material:items-center material:justify-center material:gap-1 material:rounded-none material:px-1 material:not-first:border-s material:not-first:border-edge material:aria-pressed:bg-tonal material:aria-pressed:text-on-tonal"
          >
            <Check
              aria-hidden
              className="hidden size-[18px] shrink-0 material:group-aria-pressed/ttl:block"
            />
            <span className="min-w-0 truncate">{t(ttl.key, ttl.fallback)}</span>
          </button>
        ))}
      </div>
      <span className={noteText}>
        {t(
          "share.inviteCreateNote",
          "A new encrypted invite will be created for this space. You can revoke it at any time.",
        )}
      </span>
    </div>
  );

  // One screen, as drawn: how it travels, the invite (or the row it will fill),
  // the active invites, then the main button.
  const inviteScreen = (
    <div className={stack}>
      {tabSwitch}
      {sharing ? inviteBody : emptyRow}
      {activeInvites}
      {!sharing && expiry}
      {stepActions(
        !sharing ? (
          <Button
            onClick={handleGenerate}
            loading={creating}
            size={mainSize}
            className={mainClass}
          >
            {t("share.createInvite", "Create invite")}
          </Button>
        ) : tab === "code" ? (
          <Button onClick={handleCopy} size={mainSize} className={mainClass}>
            {copied ? <Check /> : <Copy />}
            {copied
              ? t("share.copied", "Copied!")
              : t("share.copyCode", "Copy invite code")}
          </Button>
        ) : tab === "file" ? (
          <Button
            onClick={handleDownload}
            size={mainSize}
            className={mainClass}
          >
            <FileDown />
            {t("share.saveFile", "Save invite file")}
          </Button>
        ) : undefined,
      )}
    </div>
  );

  const content = (
    <div className="flex min-w-0 flex-col">
      {showTutorial && (
        <P2PTutorial
          onComplete={() => setTutorialDismissed(true)}
          onCancel={close}
          completeLabel={t("common.continue", "Continue")}
        />
      )}

      {!showTutorial && status !== "error" && inviteScreen}

      {!showTutorial && status === "error" && (
        // Material: the step ends on a text button.
        <div
          data-buttons="text"
          className="flex flex-col items-center gap-3 py-6 text-center material:px-4"
        >
          <div className="grid size-12 place-items-center rounded-full bg-pressed text-muted-foreground">
            <TriangleAlert className="size-5" />
          </div>
          <p className="chrome-text text-destructive">
            {errorMsg || t("common.error", "An error occurred")}
          </p>
          <Button
            variant="secondary"
            className="mt-1"
            onClick={() => {
              setInvite(null);
              setJoinedPeers([]);
              setStatus("idle");
              setPhase("setup");
            }}
          >
            {t("common.tryAgain", "Try again")}
          </Button>
        </div>
      )}
    </div>
  );

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent fit>
          {showTutorial ? (
            // The walkthrough brings its own heading and its own way out.
            <DrawerTitle className="sr-only">
              {t("share.inviteMembers", "Invite members")}
            </DrawerTitle>
          ) : (
            <SheetHeader
              title={t("share.inviteMembers", "Invite members")}
              onLeading={close}
            />
          )}
          {/* Material: rows bring 16px of their own, so 8px here puts them
              24px in, under the title. */}
          <div
            className={cn(
              "px-3 pb-[30px]",
              "material:pb-4",
              showTutorial
                ? "px-5 pt-5 material:px-6 material:pt-0"
                : "pt-1.5 material:px-2 material:pt-2",
            )}
          >
            {content}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {showTutorial ? (
          <DialogTitle className="sr-only">
            {t("share.inviteMembers", "Invite members")}
          </DialogTitle>
        ) : (
          <DialogHeader>
            <DialogTitle>
              {t("share.inviteMembers", "Invite members")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "share.invitePeople",
                "Invite people to collaborate in this space",
              )}
            </DialogDescription>
          </DialogHeader>
        )}
        {content}
      </DialogContent>
    </Dialog>
  );
}

// -----------------------------------------------------------------------------
// The invite's QR code
// -----------------------------------------------------------------------------

// The code is drawn in the same colours in both themes: a QR needs dark marks
// on a light ground to scan reliably, so the tile is white, the dots near
// black and the corners and mark the light theme's brand green.
const QR_INK = "#09090b";
const QR_GREEN = "#43a047";
const TASFER_MARK =
  "M 63.7 9.87 Q 90.61 33.27 97.68 65.09 A 7.61 7.61 0 0 1 95.63 72.12 Q 66.54 101.21 43.95 129.17 A 7.61 7.61 0 0 1 31.34 128.02 Q 17.14 101.8 2.94 73.41 A 7.61 7.61 0 0 1 3.85 65.19 Q 28.02 35.52 53.31 10.23 A 7.61 7.61 0 0 1 63.7 9.87 Z";

/**
 * The invite as a QR code in Tasfer's look: round dots, green rounded corner
 * markers and the mark in a clearing in the middle.
 */
function InviteQr({
  value,
  size,
  label,
  className,
}: {
  value: string;
  size: number;
  label: string;
  className?: string;
}) {
  const { count, dots, clearing } = useMemo(() => {
    // Level Q can lose a quarter of the code; the clearing takes about a
    // twentieth.
    const { size: count, data } = encode(value, { ecc: "Q", border: 0 });
    const clearing = Math.round(count * 0.22);
    const from = (count - clearing) / 2;
    const to = from + clearing;
    const inCorner = (x: number, y: number) =>
      (x < 7 && (y < 7 || y >= count - 7)) || (x >= count - 7 && y < 7);
    const inClearing = (x: number, y: number) =>
      x + 0.5 > from && x + 0.5 < to && y + 0.5 > from && y + 0.5 < to;
    // Each dot is a tiny stroke with round ends, which keeps the path short.
    let dots = "";
    for (let y = 0; y < count; y++) {
      for (let x = 0; x < count; x++) {
        if (data[y][x] && !inCorner(x, y) && !inClearing(x, y)) {
          dots += `M${x + 0.5} ${y + 0.5}h.01`;
        }
      }
    }
    return { count, dots, clearing };
  }, [value]);

  const markHeight = clearing * 0.68;
  const markWidth = (markHeight * 100) / 140;
  const corners = [
    [0, 0],
    [count - 7, 0],
    [0, count - 7],
  ];

  return (
    <div className={cn("w-fit shrink-0 bg-white shadow-edge", className)}>
      <svg
        role="img"
        aria-label={label}
        width={size}
        height={size}
        viewBox={`0 0 ${count} ${count}`}
        className="block"
      >
        <path
          d={dots}
          fill="none"
          stroke={QR_INK}
          strokeWidth={0.8}
          strokeLinecap="round"
        />
        {corners.map(([x, y]) => (
          <g key={`${x}-${y}`}>
            <rect
              x={x + 0.5}
              y={y + 0.5}
              width={6}
              height={6}
              rx={1.75}
              fill="none"
              stroke={QR_GREEN}
              strokeWidth={1}
            />
            <rect x={x + 2} y={y + 2} width={3} height={3} rx={1} fill={QR_GREEN} />
          </g>
        ))}
        <path
          d={TASFER_MARK}
          fill={QR_GREEN}
          transform={`translate(${(count - markWidth) / 2} ${(count - markHeight) / 2}) scale(${markHeight / 140})`}
        />
      </svg>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Peer row component
// -----------------------------------------------------------------------------

function PeerRow({ peer, isNew }: { peer: JoinedPeer; isNew: boolean }) {
  const { t } = useTranslation();
  const displayName = getDisplayName(
    peer,
    t("collaboration.anonymous", "Anonymous"),
  );
  const initial = displayName.charAt(0).toUpperCase();

  return (
    <div
      className={cn(
        // Material: a 72px two-line row with a 40px mark, no rule between.
        "relative flex min-h-[52px] items-center gap-3 px-3 py-2 transition-colors duration-500 mobile:px-4 [&+&]:before:absolute [&+&]:before:inset-x-3 [&+&]:before:top-0 [&+&]:before:h-px [&+&]:before:bg-hairline mobile:[&+&]:before:inset-x-4 material:min-h-[72px] material:gap-4 material:[&+&]:before:hidden",
        // Someone who has just joined lights up for a moment.
        isNew && "bg-selected",
      )}
    >
      <div className="chrome-text-xs flex size-7 shrink-0 items-center justify-center rounded-full avatar-tint material:size-10 material:text-[15px] material:font-medium">
        {initial}
      </div>
      <div className="min-w-0 flex-1">
        <p className="chrome-text truncate font-medium material:font-normal">
          {displayName}
        </p>
        <p
          className={cn(
            "chrome-text-xs truncate text-start font-mono text-muted-foreground",
            MATERIAL_SECOND_LINE,
          )}
          dir="ltr"
        >
          {peer.publicKey.slice(0, 8)}...{peer.publicKey.slice(-6)}
        </p>
      </div>
      <UserCheck
        className={cn(
          "size-4 shrink-0 transition-colors duration-500 material:size-6",
          isNew ? "text-foreground" : "text-muted-foreground/60",
        )}
      />
    </div>
  );
}
