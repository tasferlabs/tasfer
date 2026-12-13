"use client";

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type SVGProps,
} from "react";
import { Trans, useTranslation } from "react-i18next";

import BrandMark from "@/components/BrandMark";
import { Link } from "@/components/Link";
import { SiteFooter } from "@/components/SiteFooter";
import { REPO_URL } from "@/components/SiteHeader";
import { APP_LICENSE_URL, ENGINE_LICENSE_URL } from "@/lib/licenseUrls";
import { APP_OPEN_URL } from "@/lib/appUrl";

import type { DocUpdate } from "@tasfer/editor";
import {
  DesktopMock,
  MockTodo,
  PhoneMock,
  useVisitorOs,
  type Os,
} from "./AppMock";
import { LiveNote, type LiveNoteApi } from "./LiveNote";
import "./HomePage.css";

/* ── Icons ── */

const stroke = (width: number): SVGProps<SVGSVGElement> => ({
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: width,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
});

const Icons = {
  Download: () => (
    <svg {...stroke(2.2)}>
      <path d="M12 4v14" />
      <path d="M6 12l6 6 6-6" />
    </svg>
  ),
  /** Points along the reading direction; mirrored under RTL by `.dir-arrow`. */
  Forward: () => (
    <svg {...stroke(2.2)} className="dir-arrow">
      <path d="M5 12h14" />
      <path d="M13 6l6 6-6 6" />
    </svg>
  ),
  GitHub: () => (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.89 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.63-1.34-2.22-.25-4.55-1.11-4.55-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02a9.56 9.56 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2z" />
    </svg>
  ),
  Laptop: () => (
    <svg {...stroke(1.8)}>
      <rect x="4" y="5" width="16" height="11" rx="1.5" />
      <path d="M2 19h20" />
    </svg>
  ),
  Phone: () => (
    <svg {...stroke(1.8)}>
      <rect x="7" y="3" width="10" height="18" rx="2.5" />
      <path d="M11 18h2" />
    </svg>
  ),
  Globe: () => (
    <svg {...stroke(1.8)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3c3 3.2 3 14.8 0 18c-3-3.2-3-14.8 0-18" />
    </svg>
  ),
  Server: () => (
    <svg {...stroke(1.8)}>
      <rect x="3" y="4" width="18" height="7" rx="2" />
      <rect x="3" y="13" width="18" height="7" rx="2" />
      <path d="M7 7.5h.01" />
      <path d="M7 16.5h.01" />
    </svg>
  ),
};

/* ── Motion ── */

/**
 * A frame counter for the typed-out demos. It advances every `speed` ms while
 * `ref` is on screen and the tab is visible. Visitors who ask for reduced
 * motion get `still`: no counter, and the demos draw their finished state.
 */
function useTicker(ref: RefObject<Element | null>, speed = 60) {
  const [n, setN] = useState(0);
  const [still, setStill] = useState(false);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setStill(true);
      return;
    }
    let onScreen = true;
    let timer: number | undefined;
    const tick = () => {
      if (onScreen && !document.hidden) setN((v) => v + 1);
      timer = window.setTimeout(tick, speed);
    };
    timer = window.setTimeout(tick, 400);

    const el = ref.current;
    const observer =
      el && "IntersectionObserver" in window
        ? new IntersectionObserver(([entry]) => {
            onScreen = entry.isIntersecting;
          })
        : null;
    if (el) observer?.observe(el);

    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
    };
  }, [ref, speed]);

  return { n, still };
}

const cut = (s: string, k: number) =>
  s.slice(0, Math.max(0, Math.min(s.length, k)));

/* ── Device stage pieces ── */

/** The hero's script, in frames. */
interface HeroScript {
  A: string;
  B: string;
  C: string;
  /** Who the laptop sees typing, and who the phone sees. */
  onPhone: string;
  onLaptop: string;
  T0: number;
  T1: number;
  T2: number;
  T3: number;
  TC: number;
  T4: number;
  LAG: number;
}

/**
 * Plays the hero on two real notes. Each device types into its own copy;
 * what it types crosses to the other a few frames later, the way it would
 * over the network, and not at all while the two are offline. Offline only
 * the laptop writes: two lines growing at once would read as sync. When they
 * reconnect, what was held back crosses at once and the phone catches up.
 * `to(frame)` plays every frame up to that one.
 */
function playHero(laptop: LiveNoteApi, phone: LiveNoteApi, s: HeroScript) {
  let g = -1;
  const wire: { at: number; to: LiveNoteApi; ops: DocUpdate["ops"] }[] = [];
  const unplug = [
    laptop.doc.on("update", (u) => {
      if (u.local) wire.push({ at: g + s.LAG, to: phone, ops: u.ops });
    }),
    phone.doc.on("update", (u) => {
      if (u.local) wire.push({ at: g + s.LAG, to: laptop, ops: u.ops });
    }),
  ];
  // Both notes start with the same empty line. It was never typed, so it is
  // not something the notes can send each other, and a merge drops it. The
  // laptop swaps it for a line of its own, which reaches the phone like
  // everything else.
  const starter = laptop.blocks()[0]?.id;
  const lineA = laptop.addBlock();
  if (starter) laptop.removeBlock(starter);
  let lineB = "";
  let lineC = "";

  const step = () => {
    const offline = g >= s.T3 && g < s.T4;
    while (!offline && wire.length > 0 && wire[0].at <= g) {
      const sent = wire.shift()!;
      sent.to.doc.applyUpdate(sent.ops);
    }

    if (g >= s.T1 && !lineB) lineB = phone.addBlock();
    if (g >= s.TC && !lineC) lineC = laptop.addBlock();

    laptop.typeTo(lineA, cut(s.A, g - s.T0));
    if (lineB) phone.typeTo(lineB, cut(s.B, g - s.T1));
    if (lineC) laptop.typeTo(lineC, cut(s.C, g - s.TC));

    laptop.caret(lineC || lineA);
    phone.caret(g < s.T1 ? null : lineB);
    phone.peer(s.onPhone, g >= s.T0 + s.LAG && g < s.T1 ? lineA : null);
    laptop.peer(s.onLaptop, g >= s.T1 + s.LAG && g < s.T2 ? lineB : null);

    // The line that just arrived glows, then fades.
    if (g >= s.T4 && g <= s.T4 + 26) {
      const glow = 0.26 * Math.min(1, (s.T4 + 26 - g) / 10);
      phone.flash(lineC, glow);
    }
  };

  return {
    to(frame: number) {
      while (g < frame) {
        g++;
        step();
      }
    },
    stop() {
      for (const off of unplug) off();
    },
  };
}

/* ── Hero stage: a laptop and a phone writing the same note ── */

function HeroStage({ os }: { os: Os }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const { n, still } = useTicker(ref);

  const A = t(
    "home.lp.stage.lineA",
    "Flights are booked. These notes go straight to your phone.",
  );
  const B = t("home.lp.stage.lineB", "Got them. Adding the packing list here.");
  const C = t("home.lp.stage.lineC", "No signal on the plane. Still writing.");
  const sara = t("home.lp.stage.peerPhone", "Sara");
  const noor = t("home.lp.stage.peerLaptop", "Noor");

  // The script, in frames: the laptop types A, the phone answers with B, both
  // go offline and the laptop types C, which the phone does not see, then they
  // reconnect and the line reaches the phone. LAG is how far a peer's caret
  // trails the writer.
  const LAG = 4;
  const GAP = 16;
  const T0 = 10;
  const T1 = T0 + A.length + GAP;
  const T2 = T1 + B.length + GAP;
  const T3 = T2 + 12;
  const TC = T3 + 10;
  const T4 = TC + C.length + 24;
  const T5 = T4 + 90;
  const f = still ? T4 + 40 : n % T5;
  const offline = f >= T3 && f < T4;

  // A fresh pair of notes for every run of the script.
  const run = still ? 0 : Math.floor(n / T5);
  const [laptop, setLaptop] = useState<LiveNoteApi | null>(null);
  const [phone, setPhone] = useState<LiveNoteApi | null>(null);
  const play = useRef<ReturnType<typeof playHero> | null>(null);
  useEffect(() => {
    if (!laptop || !phone) return;
    const playing = playHero(laptop, phone, {
      A,
      B,
      C,
      onPhone: noor,
      onLaptop: sara,
      T0,
      T1,
      T2,
      T3,
      TC,
      T4,
      LAG,
    });
    play.current = playing;
    return () => {
      playing.stop();
      play.current = null;
    };
  }, [laptop, phone, A, B, C, noor, sara, T0, T1, T2, T3, TC, T4]);
  useEffect(() => {
    play.current?.to(f);
  }, [f, laptop, phone]);

  // Each device wears its own connection label, so it is plain that both are
  // cut off, not just the phone.
  const net = (
    <div className={offline ? "net off" : "net"} aria-hidden="true">
      <i />
      <b>
        {offline
          ? t("home.lp.stage.offline", "Offline")
          : t("home.lp.stage.online", "Online")}
      </b>
    </div>
  );

  return (
    <div className="stage dark" ref={ref}>
      <div className="wins">
        {net}
        <div className={`win win-a os-${os}`}>
          <DesktopMock
            os={os}
            me={noor}
            peer={sara}
            label={
              os === "mac"
                ? t(
                    "home.lp.stage.macAlt",
                    "Tasfer in a Mac window: a sidebar of pages and the note Lisbon, in May",
                  )
                : t(
                    "home.lp.stage.winAlt",
                    "Tasfer in a Windows window: a sidebar of pages and the note Lisbon, in May",
                  )
            }
          >
            <LiveNote
              key={`${run}:${A}`}
              className="ov ov-amber"
              peerId="laptop"
              onReady={setLaptop}
            />
          </DesktopMock>
        </div>

        <div className="phone">
          {net}
          <PhoneMock
            peer={noor}
            offline={offline}
            label={t(
              "home.lp.stage.phoneAlt",
              "Tasfer on an iPhone showing the same note",
            )}
          >
            <LiveNote
              key={`${run}:${A}`}
              className="ov ov-blue"
              peerId="handset"
              onReady={setPhone}
            />
          </PhoneMock>
        </div>
      </div>
    </div>
  );
}

/* ── Finale stage: the app in its light theme, one line being typed ── */

function FinaleStage({ os }: { os: Os }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const { n, still } = useTicker(ref);

  const F = t("home.lp.finale.line", "Landed. Where to next?");
  // Type the line, hold it, then wipe it three times as fast.
  const period = F.length + 130;
  const f = still ? 60 : n % period;
  const text = cut(F, Math.min(f - 14, (period - f) * 3));
  const lap = still ? 0 : Math.floor(n / period);

  const lineA = t(
    "home.lp.stage.lineA",
    "Flights are booked. These notes go straight to your phone.",
  );
  const lineB = t("home.lp.stage.lineB", "Got them. Adding the packing list here.");
  const pack1 = t("home.lp.mock.pack1", "Passport and tickets");
  const pack2 = t("home.lp.mock.pack2", "Chargers, all three");
  const pack3 = t("home.lp.mock.pack3", "Sunscreen");
  const markdown = [
    lineA,
    lineB,
    `- [x] ${pack1}`,
    `- [x] ${pack2}`,
    `- [ ] ${pack3}`,
  ].join("\n");

  // The line being typed is the note's last block: a new one each lap, so the
  // note does not pile up what was wiped.
  const [note, setNote] = useState<LiveNoteApi | null>(null);
  const typing = useRef<{ note: LiveNoteApi; lap: number; id: string } | null>(
    null,
  );
  useEffect(() => {
    if (!note) return;
    let line = typing.current;
    if (line?.note !== note) line = null;
    if (line && line.lap !== lap) {
      note.removeBlock(line.id);
      line = null;
    }
    if (!line) line = typing.current = { note, lap, id: note.addBlock() };
    note.typeTo(line.id, text);
    note.caret(line.id);
  }, [note, lap, text]);

  return (
    <div className="fin-stage am-light" ref={ref}>
      <div className={`win win-f os-${os}`}>
        <DesktopMock
          os={os}
          me={t("home.lp.stage.peerLaptop", "Noor")}
          label={
            os === "mac"
              ? t(
                  "home.lp.finale.macAlt",
                  "Tasfer in a Mac window, in its light theme: the note Lisbon, in May, with a packing list",
                )
              : t(
                  "home.lp.finale.winAlt",
                  "Tasfer in a Windows window, in its light theme: the note Lisbon, in May, with a packing list",
                )
          }
        >
          <LiveNote
            className="ov"
            peerId="finale"
            markdown={markdown}
            onReady={setNote}
          >
            <p>{lineA}</p>
            <p>{lineB}</p>
            <MockTodo done>{pack1}</MockTodo>
            <MockTodo done>{pack2}</MockTodo>
            <MockTodo>{pack3}</MockTodo>
          </LiveNote>
        </DesktopMock>
      </div>
    </div>
  );
}

/* ── Relay: who talks to whom, in three steps ── */

function RelaySection() {
  const { t } = useTranslation();
  const [step, setStep] = useState(0);
  const [auto, setAuto] = useState(true);

  // Visitors who ask for reduced motion get the default route, standing still.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setAuto(false);
      setStep(1);
    }
  }, []);

  useEffect(() => {
    if (!auto) return;
    const timer = window.setInterval(() => setStep((s) => (s + 1) % 3), 3600);
    return () => window.clearInterval(timer);
  }, [auto]);

  const steps = [
    {
      key: "introduce",
      label: t("home.lp.relay.introduce.label", "Introduce"),
      heading: t("home.lp.relay.introduce.heading", "1/3 · Introduce."),
      caption: t(
        "home.lp.relay.introduce.caption",
        "The relay's only job: tell Alice and Bob how to reach each other. What it carries for them is already encrypted.",
      ),
      memory: t("home.lp.relay.memory.ephemeral", "ephemeral"),
    },
    {
      key: "direct",
      label: t("home.lp.relay.direct.label", "Direct"),
      heading: t("home.lp.relay.direct.heading", "2/3 · Direct."),
      caption: t(
        "home.lp.relay.direct.caption",
        "By default, Alice and Bob talk peer-to-peer over an encrypted channel they alone negotiated. The relay is no longer in the path.",
      ),
      memory: t("home.lp.relay.memory.empty", "empty"),
    },
    {
      key: "fallback",
      label: t("home.lp.relay.fallback.label", "Fallback"),
      heading: t("home.lp.relay.fallback.heading", "3/3 · Fallback."),
      caption: t(
        "home.lp.relay.fallback.caption",
        "When a direct connection isn't possible, the relay forwards encrypted bytes it cannot decrypt. It holds no accounts and stores no messages.",
      ),
      memory: t("home.lp.relay.memory.forwarding", "forwarding (encrypted)"),
    },
  ];
  const cur = steps[step];
  const viaRelay = "M 120 220 Q 400 60 680 220";
  const direct = "M 120 220 Q 400 250 680 220";
  const on = (shown: boolean, dim = 0) => ({ opacity: shown ? 1 : dim });

  return (
    <section id="mechanism" className="box relay-row">
      <div className="relay-copy">
        <h2 className="h2">
          {t("home.lp.mechanism.titleA", "One introduction.")}{" "}
          <em>{t("home.lp.mechanism.titleEm", "Then it forgets.")}</em>
        </h2>
        <p className="lede">
          {t(
            "home.lp.mechanism.lede",
            "A relay helps your devices find each other, then steps aside.",
          )}
        </p>
      </div>

      <div className="relay-ctl">
        <p className="relay-cap" aria-live={auto ? "off" : "polite"}>
          <strong>{cur.heading}</strong> {cur.caption}
        </p>
        <div
          className="steps"
          role="group"
          aria-label={t("home.lp.relay.stepsLabel", "Connection step")}
        >
          {steps.map((s, i) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={i === step}
              onClick={() => {
                setAuto(false);
                setStep(i);
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div className="relay">
        <svg
          viewBox="0 0 800 340"
          role="img"
          aria-label={t(
            "home.lp.relay.diagramLabel",
            "Alice and Bob connect through a relay, then talk directly",
          )}
        >
          {/* both possible routes, faint */}
          <path
            d={viaRelay}
            stroke="var(--border)"
            strokeWidth="1.5"
            strokeDasharray="3 5"
            fill="none"
          />
          <path
            d={direct}
            stroke="var(--border)"
            strokeWidth="1.5"
            strokeDasharray="3 5"
            fill="none"
            style={{ opacity: step === 2 ? 0 : 0.6 }}
          />
          {/* the route in use */}
          <path
            className="rdash"
            d={viaRelay}
            stroke="var(--primary)"
            strokeWidth="2.2"
            strokeDasharray="12 8"
            fill="none"
            style={on(step !== 1)}
          />
          <path
            className="rdash"
            d={direct}
            stroke="var(--primary)"
            strokeWidth="2.4"
            strokeDasharray="12 8"
            fill="none"
            style={on(step === 1)}
          />

          {/* the relay, dimmed while the peers talk directly */}
          <g style={on(step !== 1, 0.35)}>
            <circle
              cx="400"
              cy="80"
              r="36"
              fill="var(--background)"
              stroke="var(--foreground)"
              strokeWidth="1.4"
            />
            <circle
              cx="400"
              cy="80"
              r="48"
              fill="none"
              stroke="var(--primary)"
              strokeOpacity="0.25"
              strokeWidth="1"
              style={on(step !== 1)}
            />
            <g
              transform="translate(391, 70)"
              stroke="var(--foreground)"
              strokeWidth="1.4"
              fill="none"
              strokeLinecap="round"
            >
              <path d="M3 4 L9 4 L13 16 L-1 16 Z" />
              <path d="M-3 0 Q 6 -4 15 0" style={on(step === 0, 0.3)} />
              <path
                d="M-5 -4 Q 6 -10 17 -4"
                style={{ opacity: step === 0 ? 0.6 : 0.15 }}
              />
            </g>
            <g transform="translate(422, 50)" style={on(step === 2)}>
              <circle r="11" fill="var(--primary)" />
              <g
                transform="translate(-5,-5)"
                stroke="var(--background)"
                strokeWidth="1.4"
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect
                  x="1.5"
                  y="5"
                  width="7"
                  height="5"
                  rx="0.8"
                  fill="var(--background)"
                />
                <path d="M3 5 V3.5 a2 2 0 0 1 4 0 V5" />
              </g>
            </g>
            <text x="452" y="77" className="rn">
              {t("home.lp.relay.node.relay", "Relay")}
            </text>
            <text x="452" y="95" className="rs">
              {t("home.lp.relay.node.memory", "Memory:")}{" "}
              <tspan>{cur.memory}</tspan>
            </text>
          </g>

          <circle
            cx="120"
            cy="220"
            r="34"
            fill="var(--box)"
            stroke="var(--foreground)"
            strokeWidth="1.4"
          />
          <text x="120" y="225" textAnchor="middle" className="ri">
            A
          </text>
          <text x="120" y="280" textAnchor="middle" className="rn">
            {t("home.lp.relay.node.alice", "Alice")}
          </text>
          <text x="120" y="298" textAnchor="middle" className="rs">
            {t("home.lp.relay.node.herDevice", "Her device")}
          </text>

          <circle
            cx="680"
            cy="220"
            r="34"
            fill="var(--box)"
            stroke="var(--foreground)"
            strokeWidth="1.4"
          />
          <text x="680" y="225" textAnchor="middle" className="ri">
            B
          </text>
          <text x="680" y="280" textAnchor="middle" className="rn">
            {t("home.lp.relay.node.bob", "Bob")}
          </text>
          <text x="680" y="298" textAnchor="middle" className="rs">
            {t("home.lp.relay.node.hisDevice", "His device")}
          </text>
        </svg>
      </div>
    </section>
  );
}

/* ── Feature tiles ── */

interface Tile {
  key: string;
  /** Accent hue for the label and the little picture. */
  hue: number;
  /** Extra layout classes: `f` goes full width on a tablet, `w` is half the
   *  desktop row instead of a third. */
  layout?: string;
  label: string;
  title: string;
  body: string;
  /** The little picture at the foot of the tile. */
  viz: ReactNode;
  vizClass?: string;
}

/** A value and its label. With `to` it links to a page on the site; with
 *  `href` to somewhere else, such as a licence file in the repo. */
function Pill({
  value,
  label,
  to,
  href,
}: {
  value: string;
  label: string;
  to?: string;
  href?: string;
}) {
  const inner = (
    <>
      <b>{value}</b>
      {label}
    </>
  );
  if (to) {
    return (
      <Link className="pill pill-link" to={to}>
        {inner}
      </Link>
    );
  }
  if (href) {
    return (
      <a className="pill pill-link" href={href} target="_blank" rel="noreferrer">
        {inner}
      </a>
    );
  }
  return <span className="pill">{inner}</span>;
}

function useTiles(): Tile[] {
  const { t } = useTranslation();
  const noteTitle = t("home.lp.tile.local.noteTitle", "Lisbon, in May");
  const zero = t("home.lp.tile.landlords.zero", "Zero");

  return [
    {
      key: "local",
      hue: 145,
      label: t("home.lp.tile.local.label", "Local-first"),
      title: t("home.lp.tile.local.title", "Your notes live on your device."),
      body: t(
        "home.lp.tile.local.body",
        "Every keystroke lands in your own storage first. Pull the plug and Tasfer keeps working.",
      ),
      vizClass: "lf",
      viz: (
        <div className="lf-store" aria-hidden="true">
          <div className="lf-row on">
            <div className="lf-line">
              <Icons.Phone />
              <b>{t("home.lp.tile.local.onDevice", "On this device")}</b>
              <small>
                {t("home.lp.tile.local.deviceSize", "3 notes · 48 KB")}
              </small>
            </div>
            <i className="lf-meter" />
          </div>
          <div className="lf-row">
            <div className="lf-line">
              <Icons.Server />
              <b>{t("home.lp.tile.local.servers", "On our servers")}</b>
              <small>{t("home.lp.tile.local.serversSize", "0 KB")}</small>
            </div>
            <i className="lf-meter" />
          </div>
        </div>
      ),
    },
    {
      key: "e2e",
      hue: 300,
      label: t("home.lp.tile.e2e.label", "Encrypted in transit"),
      title: t("home.lp.tile.e2e.title", "Only your devices hold the keys."),
      body: t(
        "home.lp.tile.e2e.body",
        "Everything that leaves your device is encrypted, end to end. The relay never receives a key.",
      ),
      viz: (
        <div className="cipher" aria-hidden="true">
          {/* Easter egg: ASCII for "hello, curious one. the keys stay with you". */}
          6865 6c6c 6f2c 2063 7572 696f 7573
          <br />
          206f 6e65 2e20 7468 6520 6b65 7973
          <br />
          2073 7461 7920 7769 7468 2079 6f75
        </div>
      ),
    },
    {
      key: "offline",
      hue: 200,
      layout: "w",
      label: t("home.lp.tile.offline.label", "Offline is the default"),
      title: t("home.lp.tile.offline.title", "Go offline. Come back. It merges."),
      body: t(
        "home.lp.tile.offline.body",
        "Edit on several devices for days. Your edits merge the next time they see each other.",
      ),
      viz: (
        <svg
          className="merge"
          aria-hidden="true"
          viewBox="0 0 300 92"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        >
          <path d="M6 46h54" />
          <path d="M60 46C96 46 96 16 132 16h36c36 0 36 30 72 30" />
          <path
            d="M60 46c36 0 36 30 72 30h36c36 0 36-30 72-30"
            strokeDasharray="1 7"
          />
          <path d="M240 46h54" />
          <circle cx="60" cy="46" r="5" fill="currentColor" />
          <circle cx="150" cy="16" r="5" fill="var(--box)" />
          <circle cx="150" cy="76" r="5" fill="var(--box)" />
          <circle cx="240" cy="46" r="5" fill="currentColor" />
        </svg>
      ),
    },
    {
      key: "markdown",
      hue: 250,
      layout: "w",
      label: t("home.lp.tile.markdown.label", "Markdown at heart"),
      title: t("home.lp.tile.markdown.title", "Maths, code and tables included."),
      body: t(
        "home.lp.tile.markdown.body",
        "LaTeX, highlighted code blocks and tables in the same page. Import and export .md any time.",
      ),
      viz: (
        <div className="md" aria-hidden="true">
          <b>#</b> <span>{noteTitle}</span>
          <br />
          <b>- [x]</b> {t("home.lp.tile.markdown.task", "Book flights")}
          <br />
          <b>$</b>
          {"e^{i\\pi} + 1 = 0"}
          <b>$</b>
        </div>
      ),
    },
    {
      key: "landlords",
      hue: 15,
      layout: "w f",
      label: t("home.lp.tile.landlords.label", "No landlords"),
      title: t(
        "home.lp.tile.landlords.title",
        "No account. No analytics. No ads.",
      ),
      body: t(
        "home.lp.tile.landlords.body",
        "No email, no sign-in, nothing to delete when you leave. The only requests Tasfer makes on its own are update checks and, when you sync, the relay.",
      ),
      viz: (
        <>
          <Pill
            value={zero}
            label={t("home.lp.tile.landlords.accounts", "accounts")}
            to="/privacy#no-data-collection"
          />
          <Pill
            value={zero}
            label={t("home.lp.tile.landlords.trackers", "trackers")}
            to="/privacy#no-tracking"
          />
          <Pill
            value={zero}
            label={t("home.lp.tile.landlords.ads", "ads")}
            to="/privacy#no-third-parties"
          />
        </>
      ),
    },
    {
      key: "open",
      hue: 165,
      layout: "w f",
      label: t("home.lp.tile.open.label", "In the open"),
      title: t("home.lp.tile.open.title", "Don't trust us. Read the code."),
      body: t(
        "home.lp.tile.open.body",
        "The encryption, the relay and the protocol are all in the repo. Audit them, fork them, or run a relay of your own.",
      ),
      viz: (
        <>
          <Pill
            value="AGPL-3.0"
            label={t("home.lp.tile.open.app", "the app")}
            href={APP_LICENSE_URL}
          />
          <Pill
            value="MIT"
            label={t("home.lp.tile.open.engine", "the editor engine")}
            href={ENGINE_LICENSE_URL}
          />
        </>
      ),
    },
  ];
}

/* ── Page ── */

/** Tags the rich locale strings may use; each maps to one element below. */
const RICH: Record<string, ReactElement> = {
  br: <br />,
  em: <em />,
  soft: <span />,
};

export default function HomePage() {
  const { t } = useTranslation();
  const os = useVisitorOs();
  const tiles = useTiles();

  return (
    <div className="lp">
      <header className="hero hero-fit">
        <div className="hero-copy">
          <div className="foot-brand hero-brand">
            <BrandMark />
            <b>{t("brand.wordmark", "Tasfer")}</b>
          </div>
          <h1>
            <Trans
              t={t}
              i18nKey="home.lp.hero.headline"
              defaults="Meet Tasfer.<br/><soft>Private notes, <em>device to device.</em></soft>"
              components={RICH}
            />
          </h1>
          <div className="cta">
            <Link className="btn btn-primary" to="/download">
              <Icons.Download />
              {t("home.lp.hero.download", "Download")}
            </Link>
            <Link className="btn btn-ghost" to="/docs">
              {t("home.lp.hero.docs", "Docs")}
            </Link>
          </div>
          <ul
            className="plat"
            aria-label={t("home.lp.hero.platformsLabel", "Runs on")}
          >
            {/* Each one opens its own card on the download page; the hash
                matches the card's id there. */}
            <li>
              <Link to="/download#mac">
                <Icons.Laptop />
                {t("home.lp.hero.platform.mac", "macOS")}
              </Link>
            </li>
            <li>
              <Link to="/download#ios">
                <Icons.Phone />
                {t("home.lp.hero.platform.ios", "iOS")}
              </Link>
            </li>
            <li>
              <Link to="/download#web">
                <Icons.Globe />
                {t("home.lp.hero.platform.web", "Web")}
              </Link>
            </li>
          </ul>
        </div>

        <HeroStage os={os} />
      </header>

      <main className="boxes">
        <section id="definition" className="box say">
          <p>
            <Trans
              t={t}
              i18nKey="home.lp.say"
              defaults="Tasfer is a <md>markdown</md> editor. Your notes live <here>on your device</here>, sync <peer>peer to peer</peer>, stay encrypted on the way, and ask for <none>no cloud</none> and <none>no account</none>."
              components={{
                md: <Link className="kw-link" to="/docs/app/markdown" />,
                here: <mark className="kw-here" />,
                peer: <em className="kw-peer" />,
                none: <span className="kw-none" />,
              }}
            />
          </p>
        </section>

        <RelaySection />

        <section id="refusal" className="box tile head">
          <h2 className="h2">
            {t("home.lp.refusal.titleA", "A short inventory of ")}
            <em>{t("home.lp.refusal.titleEm", "what stays yours.")}</em>
          </h2>
        </section>
        {tiles.map((tile) => (
          <article
            key={tile.key}
            className={["box tile", tile.layout].filter(Boolean).join(" ")}
            style={{ "--h": tile.hue } as CSSProperties}
          >
            <span className="k">{tile.label}</span>
            <h3>{tile.title}</h3>
            <p>{tile.body}</p>
            <div className={tile.vizClass ? `viz ${tile.vizClass}` : "viz"}>
              {tile.viz}
            </div>
          </article>
        ))}

        <section className="box finale">
          <div className="finale-copy">
            <div>
              <h2>
                <Trans
                  t={t}
                  i18nKey="home.lp.finale.headline"
                  defaults="If your notes were a house, <em>who else holds a key?</em>"
                  components={RICH}
                />
              </h2>
              <p>
                {t(
                  "home.lp.finale.sub",
                  "Install it. Fork it. Take it offline for a year. Then ask again.",
                )}
              </p>
            </div>
            <div className="cta">
              <a className="btn btn-primary" href={APP_OPEN_URL}>
                {t("home.lp.finale.open", "Open Tasfer")}
                <Icons.Forward />
              </a>
              <a
                className="btn btn-ghost"
                href={REPO_URL}
                target="_blank"
                rel="noreferrer"
              >
                <Icons.GitHub />
                {t("home.lp.finale.github", "GitHub")}
              </a>
            </div>
          </div>
          <FinaleStage os={os} />
        </section>
      </main>

      <SiteFooter brandLink={false} />
    </div>
  );
}
