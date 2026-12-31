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
  DrawerTitle,
} from "@/components/ui/drawer";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Fingerprint,
  QrCode,
  RectangleEllipsis,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  cancelPairing,
  revokeDeviceLink,
  useAcceptDeviceLink,
  useCreateDeviceLink,
  waitForDevice,
} from "../api/spaces.api";
import { useAssetUrl } from "../api/images.api";
import { useAuth } from "../contexts/AuthContext";
import useMobileLayout from "../hooks/useMobileLayout";
import {
  decodeInvite,
  encodeInvite,
  isDeviceLink,
  isInviteExpired,
} from "../inviteCode";
import type { PairCallbacks, SpaceInvite } from "@/platform/types";
import {
  MAX_PAIR_RETRIES,
  isTransientPairError,
  pairErrorMessage,
  pairRetryDelay,
} from "../pairing";
import { LinkNameDialog, useLinkNameQuestion } from "./LinkNameDialog";
import { SheetHeader } from "./PageDialogShell";
import { QRScannerView } from "./QRScannerView";
import { useToast } from "./Toast";

interface LinkDeviceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Short by design. For its lifetime this code grants the whole identity — every
 * space including personal ones — so it is not a link you leave lying around
 * the way a space invite can be.
 */
const LINK_TTL_MS = 10 * 60_000;

/** How long a wait stays quiet before it admits it is taking unusually long. */
const SLOW_WAIT_MS = 12_000;

type Step = "choose" | "show" | "enter" | "connecting" | "enrolling" | "done";

/** Which side of the handshake we are on, so an error returns to its own step. */
type Flow = "show" | "enter";

export function LinkDeviceDialog({ open, onOpenChange }: LinkDeviceDialogProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { isMobile } = useMobileLayout();
  const { user } = useAuth();
  const avatarUrl = useAssetUrl(user?.avatar);

  const [step, setStep] = useState<Step>("choose");
  const [invite, setInvite] = useState<SpaceInvite | null>(null);
  const [showWhat, setShowWhat] = useState(false);
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState("");
  const [scanning, setScanning] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [peerName, setPeerName] = useState("");
  const [now, setNow] = useState(() => Date.now());
  /** A wait that lost its peer says so instead of claiming to be connected. */
  const [reconnecting, setReconnecting] = useState(false);
  const [slow, setSlow] = useState(false);

  const activeInviteRef = useRef<SpaceInvite | null>(null);
  const flowRef = useRef<Flow>("show");
  /**
   * The step, readable from callbacks that outlive the render they were made
   * in — the shown code keeps listening after a link succeeds, and its expiry
   * an hour later must not drag a finished screen back to an error.
   */
  const stepRef = useRef<Step>("choose");
  stepRef.current = step;
  /** Restarts the attempt in flight — the retry needs no other context. */
  const restartRef = useRef<(() => void) | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCount = useRef(0);
  /** Goes up each time the dialog closes, so a link knows its screen is gone. */
  const openingRef = useRef(0);

  const { toast } = useToast();
  const {
    question: nameQuestion,
    ask: askName,
    answer: answerName,
    dismiss: dismissName,
  } = useLinkNameQuestion();
  const { mutate: createLink, isPending: isCreating } = useCreateDeviceLink();
  const { mutate: acceptLink } = useAcceptDeviceLink();

  const refreshEverything = useCallback(() => {
    // A linked device adopts every space and its pages at once.
    queryClient.invalidateQueries({ queryKey: ["spaces"] });
    queryClient.invalidateQueries({ queryKey: ["pages"] });
  }, [queryClient]);

  useEffect(() => {
    if (open) {
      setStep("choose");
      setInvite(null);
      setShowWhat(false);
      setCopied(false);
      setCode("");
      setScanning(false);
      setErrorMsg("");
      setPeerName("");
      setReconnecting(false);
      setSlow(false);
      retryCount.current = 0;
    }
    return () => {
      openingRef.current += 1;
      if (retryTimer.current) clearTimeout(retryTimer.current);
      retryTimer.current = null;
      restartRef.current = null;
      dismissName();
      const pending = activeInviteRef.current;
      if (pending) {
        activeInviteRef.current = null;
        // Leaves a device whose code was accepted alone: that link goes on in
        // the background, and `pairCallbacks` says how it ended.
        void cancelPairing(pending);
      }
    };
  }, [open]);

  // Both waits look identical while they work, so an unusually long one has to
  // say something — otherwise a stuck handshake is indistinguishable from a
  // slow one.
  useEffect(() => {
    if (step !== "connecting" && step !== "enrolling") {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => setSlow(true), SLOW_WAIT_MS);
    return () => clearTimeout(timer);
  }, [step]);

  // Only the shown code counts down; nothing else on screen depends on the clock.
  useEffect(() => {
    if (step !== "show" || !invite) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [step, invite]);

  const clearRetry = useCallback(() => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
  }, []);

  const failWith = useCallback(
    (code: string) => {
      if (stepRef.current === "done") return;
      clearRetry();
      setReconnecting(false);
      dismissName();
      setStep(flowRef.current);
      setErrorMsg(pairErrorMessage(t, code));
    },
    [clearRetry, dismissName, t],
  );

  /**
   * Start the attempt over after a failure that is only the network. The code
   * stays valid, so the wait keeps its screen and its spinner — nothing about
   * the flow has changed, it just has not connected yet.
   */
  const retryAttempt = useCallback(
    (code: string) => {
      if (stepRef.current === "done") return;
      const invite = activeInviteRef.current;
      const restart = restartRef.current;
      if (!invite || !restart) return failWith(code);
      if (Date.now() >= invite.expiresAt) return failWith("expired");
      if (retryCount.current >= MAX_PAIR_RETRIES) return failWith(code);

      const delay = pairRetryDelay(retryCount.current);
      retryCount.current += 1;
      setReconnecting(true);
      clearRetry();
      retryTimer.current = setTimeout(() => {
        retryTimer.current = null;
        restart();
      }, delay);
    },
    [clearRetry, failWith],
  );

  const pairCallbacks = useCallback((): PairCallbacks => {
    const opening = openingRef.current;
    // Once closed, the dialog may be showing another attempt, so nothing from
    // this one may touch its screens.
    const closed = () => openingRef.current !== opening;
    let accepted = false;

    return {
      onConnected: () => {
        if (closed()) return;
        // Reaching a peer proves the transport, so a later failure starts from
        // a clean budget rather than one spent getting here.
        retryCount.current = 0;
        clearRetry();
        setReconnecting(false);
        // A peer rejoining mid-enrolment announces itself again; the wait it
        // interrupts is a later one, so it must not be rewound.
        setStep((current) =>
          current === "enrolling" || current === "done" ? current : "connecting",
        );
      },
      onReconnecting: () => {
        if (!closed()) setReconnecting(true);
      },
      onPeerIdentity: (peer: { name: string }) => {
        if (!closed()) setPeerName(peer.name);
      },
      onComplete: (peer: { name: string }) => {
        accepted = true;
        if (closed()) return;
        setPeerName((current) => current || peer.name);
        // The handshake proves the code; the side accepting one is not linked
        // until the enrolment payload lands, so it is too early to say done.
        if (flowRef.current === "enter") {
          setStep("enrolling");
          return;
        }
        setStep("done");
        refreshEverything();
      },
      onEnrolled: () => {
        refreshEverything();
        if (closed()) {
          toast.success(t("device.doneTitle", "Linked"));
          return;
        }
        clearRetry();
        setStep("done");
      },
      onError: (code) => {
        if (closed()) {
          // Before the code was accepted, closing was a plain cancel.
          if (accepted) toast.error(pairErrorMessage(t, code));
          return;
        }
        if (isTransientPairError(code)) {
          retryAttempt(code);
          return;
        }
        failWith(code);
      },
    };
  }, [clearRetry, failWith, refreshEverything, retryAttempt, t, toast]);

  function handleShow() {
    flowRef.current = "show";
    setStep("show");
    setErrorMsg("");
    setCopied(false);
    setInvite(null);
    setReconnecting(false);
    retryCount.current = 0;
    clearRetry();
    createLink(
      { ttlMs: LINK_TTL_MS },
      {
        onSuccess: (created) => {
          setInvite(created);
          activeInviteRef.current = created;
          // Re-armable: listening can fail outright (offline at the moment the
          // code appears), and the code outlives that failure.
          const listen = () => {
            void waitForDevice(created, pairCallbacks()).catch(() =>
              retryAttempt("network"),
            );
          };
          restartRef.current = listen;
          listen();
        },
        onError: (err) => setErrorMsg(err.message),
      },
    );
  }

  function acceptCode(raw: string) {
    const decoded = decodeInvite(raw);
    if (!decoded) {
      setErrorMsg(t("device.invalidCode", "That code isn't valid. Check for missing characters."));
      return;
    }
    // A space invite decodes cleanly here and would only fail once pairing is
    // under way, so name the mistake and point at the flow that wants it.
    if (!isDeviceLink(decoded)) {
      setErrorMsg(
        t(
          "device.notADeviceCode",
          "That's an invite to a space, not a device code. Use it under Add space → Join space.",
        ),
      );
      return;
    }
    if (isInviteExpired(decoded)) {
      setErrorMsg(t("device.codeExpired", "This code has expired. Generate a new one."));
      return;
    }
    flowRef.current = "enter";
    setErrorMsg("");
    setStep("connecting");
    setReconnecting(false);
    activeInviteRef.current = decoded;
    retryCount.current = 0;
    clearRetry();
    // A rejected accept never reaches `callbacks.onError` — without this the
    // dialog would sit on the spinner for good.
    const attempt = () => {
      acceptLink(
        {
          invite: decoded,
          callbacks: { ...pairCallbacks(), onChooseName: askName(decoded) },
        },
        { onError: () => retryAttempt("network") },
      );
    };
    restartRef.current = attempt;
    attempt();
  }

  function handleScan(scanned: string) {
    setScanning(false);
    setCode(scanned.trim());
    acceptCode(scanned);
  }

  async function handleCopy() {
    if (!invite) return;
    await navigator.clipboard.writeText(encodeInvite(invite));
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  function goBack() {
    clearRetry();
    restartRef.current = null;
    const pending = activeInviteRef.current;
    if (pending) {
      activeInviteRef.current = null;
      void cancelPairing(pending);
    }
    // Any code this device showed dies with the step that showed it, including
    // when the way out is a cancelled handshake rather than the Back button.
    if (invite) void revokeDeviceLink();
    setStep("choose");
    setInvite(null);
    setScanning(false);
    setErrorMsg("");
    setReconnecting(false);
  }

  async function handleOpenChange(next: boolean) {
    if (!next && invite && step !== "done") {
      // An abandoned code stays listenable until it expires otherwise, and this
      // one is worth more than a space invite.
      await revokeDeviceLink();
    }
    onOpenChange(next);
  }

  // What the wait says about itself, shared by the visible copy and the
  // accessible description so both tell the same story.
  const waitTitle = (label: string) =>
    reconnecting ? t("device.reconnecting", "Reconnecting…") : label;
  const waitSubtitle = reconnecting
    ? t(
        "device.reconnectingHint",
        "The connection dropped. Trying again — keep both devices open.",
      )
    : slow
      ? t(
          "device.stillTrying",
          "Still trying. Keep both devices open and on a network.",
        )
      : t("device.keepBothOpen", "Keep both devices open.");

  const remainingMs = invite ? invite.expiresAt - now : 0;
  const expired = !!invite && remainingMs <= 0;
  const remaining = Math.max(0, Math.ceil(remainingMs / 1000));
  const clock = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;

  // --- Heading (also the accessible title/description of the surface) ---

  const heading: Record<Step, { title: string; description?: string }> = {
    choose: {
      // The two buttons and "What linking does" say it better than a subtitle.
      title: t("device.title", "Link a device"),
    },
    show: {
      title: t("device.showTitle", "Scan this from your other device"),
      description: expired
        ? t("device.expiredNotice", "This code has expired.")
        : invite
          ? t("device.expiresIn", "Expires in {{time}}.", { time: clock })
          : t("device.preparingCode", "Preparing a code…"),
    },
    enter: {
      title: scanning
        ? t("device.scanTitle", "Scan the code from your other device")
        : t("device.enterTitle", "Paste the code from your other device"),
      description: t("device.enterHint", "Find it under Profile → Link a device."),
    },
    connecting: {
      title: waitTitle(t("device.connecting", "Connecting")),
      description: waitSubtitle,
    },
    enrolling: {
      title: waitTitle(t("device.enrolling", "Setting up this device")),
      description: waitSubtitle,
    },
    done: {
      title: t("device.doneTitle", "Linked"),
      description: t("device.doneDescription", "Your spaces are syncing to it now."),
    },
  };

  const Title = isMobile ? DrawerTitle : DialogTitle;
  const Description = isMobile ? DrawerDescription : DialogDescription;
  const { title, description } = heading[step];

  // Radix points the surface at its description automatically and warns when
  // that association dangles, so clear it on steps without one.
  const describedBy = description ? {} : { "aria-describedby": undefined };

  // The connecting step centres its own copy under the spinner, so the heading
  // stays only as the surface's accessible name.
  const waiting = step === "connecting" || step === "enrolling";
  // Steps you can walk back out of; the rest only close.
  const canGoBack = step === "show" || step === "enter";

  const stack = "flex flex-col gap-3.5 mobile:gap-[18px] material:gap-4";
  const mainSize = isMobile ? "lg" : "default";

  /**
   * The buttons that end a step. Apple: full-width pills side by side, with
   * the round button in the top bar as the way back. Material: the step's
   * main action is one full-width button (`"main"`); copy, done and the like
   * are text buttons at the end (`"text"`). Desktop: bottom right, Back first.
   */
  function stepActions(buttons: React.ReactNode, kind: "main" | "text" = "main") {
    if (isMobile) {
      return buttons ? (
        <div
          data-buttons={kind === "text" ? "text" : undefined}
          className={cn(
            "grid grid-flow-col auto-cols-fr gap-2.5",
            kind === "text"
              ? // A text button's label sits 12px inside it: 24px from the edge.
                "material:flex material:justify-end material:gap-2 material:px-1"
              : "material:px-4",
          )}
        >
          {buttons}
        </div>
      ) : null;
    }
    return (
      <DialogFooter>
        {canGoBack && (
          <Button variant="ghost" className="me-auto" onClick={goBack}>
            {t("common.back", "Back")}
          </Button>
        )}
        {buttons}
      </DialogFooter>
    );
  }

  // --- Steps ---

  const chooseOptions = [
    {
      icon: QrCode,
      label: t("device.showCode", "Show a code on this device"),
      onClick: handleShow,
    },
    {
      icon: RectangleEllipsis,
      label: t("device.enterCode", "Enter a code from another device"),
      onClick: () => {
        // Phones have a camera to hand; elsewhere the scanner would only
        // greet the user with a permission prompt or "no camera".
        setScanning(isMobile);
        setStep("enter");
      },
    },
  ];

  const chooseStep = (
    <>
      {/* Apple: one curved card of rows. Material: plain rows of the sheet.
          Desktop: plain rows. */}
      <div className={isMobile ? "list-card" : "flex flex-col gap-0.5"}>
        {chooseOptions.map(({ icon: Icon, label, onClick }) => (
          <button
            key={label}
            type="button"
            data-icon
            className="list-row disabled:opacity-50"
            onClick={onClick}
            disabled={isCreating}
          >
            <Icon />
            <span className="min-w-0 flex-1">{label}</span>
            {/* Material rows do not end in a chevron. */}
            <span className="text-muted-foreground/60 material:hidden">
              <ChevronRight className="size-3.5 rtl:rotate-180" />
            </span>
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-1 mobile:px-4">
        <button
          type="button"
          onClick={() => setShowWhat((v) => !v)}
          aria-expanded={showWhat}
          className="chrome-text-xs flex items-center gap-1.5 self-start rounded-control text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring mobile:min-h-11 material:min-h-12"
        >
          {showWhat ? (
            <ChevronDown className="size-3.5" />
          ) : (
            <ChevronRight className="size-3.5 rtl:rotate-180" />
          )}
          {t("device.whatLinkingDoes", "What linking does")}
        </button>
        {showWhat && (
          <div className="chrome-text-xs flex flex-col gap-2 ps-5 text-muted-foreground">
            <p>
              {t(
                "device.intro",
                "Linked devices share one identity. Everything you have, including your personal spaces, appears on all of them, and other people see them as one person.",
              )}
            </p>
            <p>
              {t(
                "device.codeWarning",
                "Anyone who uses the code gets full access to everything you have written, until it expires.",
              )}
            </p>
          </div>
        )}
      </div>
    </>
  );

  const qrSize = isMobile ? 192 : 172;

  // QR and code together rather than behind tabs: this is a one-to-one
  // handover, so the other device should be able to take whichever it can.
  const showStep = (
    <>
      <div className="flex justify-center">
        {invite ? (
          <IdentityQR
            value={encodeInvite(invite)}
            avatarUrl={avatarUrl}
            initial={(user?.name?.trim()[0] ?? "").toUpperCase()}
            size={qrSize}
            dimmed={expired}
          />
        ) : (
          <div
            className="animate-pulse rounded-(--radius-panel) bg-pressed mobile:rounded-(--radius-card) material:rounded-2xl"
            style={{ width: qrSize + 28, height: qrSize + 28 }}
          />
        )}
      </div>

      {/* Material: the code sits in an outlined field, 24px in. */}
      <div
        dir="ltr"
        className={cn(
          "surface-well chrome-text-sm rounded-(--radius-control) px-3.5 py-3 text-start font-mono select-text leading-[1.6] tracking-[0.06em] break-all mobile:rounded-[22px] mobile:px-4 material:mx-4 material:rounded-(--radius-field) material:border material:border-edge material:bg-transparent material:shadow-none",
          expired ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {invite ? encodeInvite(invite) : "…"}
      </div>

      {errorMsg && (
        <p className="chrome-text-xs text-destructive mobile:px-4">{errorMsg}</p>
      )}

      <div className="chrome-text-xs flex items-center gap-2 text-muted-foreground mobile:justify-center material:justify-start material:px-4">
        <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-muted-foreground" />
        {t("device.waiting", "Waiting for the other device")}
      </div>

      {stepActions(
        <>
          <Button
            variant="secondary"
            size={mainSize}
            onClick={handleCopy}
            disabled={!invite}
          >
            {copied ? t("common.copied", "Copied") : t("device.copyCode", "Copy code")}
          </Button>
          {expired && (
            <Button size={mainSize} onClick={handleShow} loading={isCreating}>
              {t("device.newCode", "New code")}
            </Button>
          )}
        </>,
        "text",
      )}
    </>
  );

  // Same switcher as joining a space, so both "take a code" screens read alike.
  const enterStep = (
    <>
      <Tabs
        value={scanning ? "scan" : "paste"}
        onValueChange={(value) => {
          setErrorMsg("");
          setScanning(value === "scan");
        }}
        className="material:px-4"
      >
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="scan">{t("scanner.scanQR", "Scan QR")}</TabsTrigger>
          <TabsTrigger value="paste">
            {t("onboarding.pasteCode", "Paste code")}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="flex flex-col gap-2 material:px-4">
        {scanning ? (
          <QRScannerView
            onScan={handleScan}
            onClose={() => setScanning(false)}
            hideClose
          />
        ) : (
          <Textarea
            dir="ltr"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setErrorMsg("");
            }}
            rows={2}
            autoFocus
            aria-invalid={!!errorMsg}
            placeholder={t("device.codePlaceholder", "Paste the device code")}
            className="chrome-text-sm resize-none font-mono tracking-[0.06em] break-all"
          />
        )}
        {errorMsg && (
          <p className="chrome-text-xs text-destructive apple-phone:px-4">
            {errorMsg}
          </p>
        )}
      </div>

      {stepActions(
        !scanning && (
          <Button
            size={mainSize}
            disabled={!code.trim()}
            onClick={() => acceptCode(code)}
          >
            {t("device.link", "Link device")}
          </Button>
        ),
      )}
    </>
  );

  // Two waits, one shape. The second is the one that matters: the handshake is
  // done and the account is on its way over, so it says so rather than leaving
  // "Connecting" up over a connection that already succeeded.
  // Material: Cancel is a text button.
  const waitingStep = (label: string) => (
    <div
      data-buttons="text"
      className="flex flex-col items-center gap-4 py-6 text-center material:px-4"
    >
      <span className="size-6 animate-spin rounded-full border-2 border-hairline border-t-foreground/60" />
      <div className="flex flex-col gap-1">
        <p className="chrome-text font-medium">{waitTitle(label)}</p>
        <p className="chrome-text-sm text-muted-foreground">{waitSubtitle}</p>
      </div>
      {/* A wait with no way out is the worst of the failure modes: nothing here
          finishes on its own if the other device never comes back. Once the
          code is accepted there is nothing left to cancel, so the way out only
          closes the screen and linking goes on without it. */}
      {step === "enrolling" ? (
        <Button variant="secondary" onClick={() => onOpenChange(false)}>
          {t("common.close", "Close")}
        </Button>
      ) : (
        <Button variant="secondary" onClick={goBack}>
          {t("common.cancel", "Cancel")}
        </Button>
      )}
    </div>
  );

  // Material: a plain two-line row of the sheet, with a 40px tonal mark.
  const doneStep = (
    <>
      <div
        className={cn(
          "flex min-h-[52px] items-center gap-3 px-3 py-2 mobile:px-4 material:min-h-[72px] material:gap-4",
          isMobile
            ? "list-card flex-row"
            : "surface-well rounded-(--radius-control)",
        )}
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-foreground/10 material:size-10 material:bg-tonal material:text-on-tonal">
          <Check className="size-3.5 material:size-5" />
        </span>
        <div className="flex min-w-0 flex-col">
          <p className="chrome-text truncate font-medium material:font-normal">
            {peerName || t("device.newDevice", "New device")}
          </p>
          <p className="chrome-text-xs text-muted-foreground material:text-[14px] material:leading-5">
            {t("device.linkedJustNow", "Linked just now")}
          </p>
        </div>
      </div>
      {stepActions(
        <Button size={mainSize} onClick={() => onOpenChange(false)}>
          {t("common.done", "Done")}
        </Button>,
        "text",
      )}
    </>
  );

  const steps = (
    <>
      {step === "choose" && chooseStep}
      {step === "show" && showStep}
      {step === "enter" && enterStep}
      {step === "connecting" &&
        waitingStep(t("device.connecting", "Connecting"))}
      {step === "enrolling" &&
        waitingStep(t("device.enrolling", "Setting up this device"))}
      {step === "done" && doneStep}
    </>
  );

  if (open && nameQuestion) {
    return (
      <LinkNameDialog
        question={nameQuestion}
        onAnswer={answerName}
        onCancel={() => void handleOpenChange(false)}
      />
    );
  }

  if (isMobile) {
    return (
      <Drawer
        open={open}
        onOpenChange={handleOpenChange}
        // A pasted code is easy to lose and tedious to get back, so the drawer
        // sits still until it is used or the step is left by the Back button.
        dirty={step === "enter" && !scanning && code.trim() !== ""}
      >
        <DrawerContent fit {...describedBy}>
          {waiting ? (
            <Title className="sr-only">{title}</Title>
          ) : (
            // Apple: a round button (back inside a step, close otherwise) and
            // the title, which may wrap. Material: the title at the start,
            // with an arrow before it inside a step.
            <SheetHeader
              title={title}
              titleClassName="whitespace-normal text-balance apple-phone:leading-tight"
              leading={canGoBack ? "back" : "close"}
              onLeading={
                canGoBack ? goBack : () => void handleOpenChange(false)
              }
            />
          )}
          {/* Material: rows bring 16px of their own, so 8px here puts their
              icons 24px in, under the title. */}
          <div
            className={cn(
              stack,
              "px-3 pt-1.5 pb-[30px] material:px-2 material:pt-0 material:pb-4",
            )}
          >
            {description && (
              <Description
                className={cn(
                  "px-4 text-center tabular-nums material:text-start",
                  waiting && "sr-only",
                )}
              >
                {description}
              </Description>
            )}
            {steps}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent {...describedBy}>
        <DialogHeader className={cn(waiting && "sr-only")}>
          <Title>{title}</Title>
          {description && (
            <Description className="tabular-nums">{description}</Description>
          )}
        </DialogHeader>
        {steps}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The device code as a QR, wearing the owner's face. A space invite's QR is
 * bare, and that difference is the point: this code hands over a person, not a
 * room. The badge costs error correction, hence level "Q".
 *
 * The tile stays white in both themes: a QR needs dark squares on a light
 * ground to scan reliably.
 */
function IdentityQR({
  value,
  avatarUrl,
  initial,
  size,
  dimmed,
}: {
  value: string;
  avatarUrl: string | null;
  initial: string;
  size: number;
  dimmed: boolean;
}) {
  return (
    <div
      className={cn(
        // Material: 16px corners. The tile stays white there too, so the
        // code scans.
        "relative rounded-(--radius-panel) bg-white p-3.5 shadow-edge transition-opacity mobile:rounded-(--radius-card) material:rounded-2xl",
        dimmed && "opacity-40",
      )}
    >
      <QRCodeSVG
        value={value}
        size={size}
        level="Q"
        bgColor="transparent"
        fgColor="#09090b"
      />
      <span className="absolute inset-0 m-auto grid size-10 place-items-center overflow-hidden rounded-full border-[3px] border-white bg-zinc-900 text-sm font-semibold text-white">
        {avatarUrl ? (
          <img src={avatarUrl} alt="" className="size-full object-cover" />
        ) : initial ? (
          initial
        ) : (
          <Fingerprint className="size-4" strokeWidth={1.75} />
        )}
      </span>
    </div>
  );
}
