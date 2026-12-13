"use client";

import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
  type AnchorHTMLAttributes,
} from "react";
import { Link } from "@/components/Link";
import { useTranslation } from "react-i18next";
import { CopyBtn } from "@/components/CopyBtn";
import { Icons } from "./docsIcons";

/* ============================================================
   Shared documentation components — ported from docs-ui.jsx.
   A tiny syntax tinter, code blocks, install tabs, callouts,
   tables, cards, steps, and a license card.
   ============================================================ */

/* ── tiny syntax highlighter (returns React nodes) ── */
const JS_KW = new Set(
  (
    "const let var function return import from export default new class extends " +
    "if else for while do await async of in typeof instanceof null true false this void try catch " +
    "throw switch case break continue yield static get set as interface type enum implements public " +
    "private readonly super"
  ).split(" "),
);

function tintJS(code: string, keyPrefix: string): ReactNode[] {
  const re =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b\d[\d_.]*\b)|([A-Za-z_$][\w$]*)|(\s+)|([^\w\s])/g;
  const out: ReactNode[] = [];
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(code))) {
    const k = keyPrefix + "-" + i++;
    if (m[1])
      out.push(
        <span key={k} className="tok-com">
          {m[1]}
        </span>,
      );
    else if (m[2])
      out.push(
        <span key={k} className="tok-str">
          {m[2]}
        </span>,
      );
    else if (m[3])
      out.push(
        <span key={k} className="tok-num">
          {m[3]}
        </span>,
      );
    else if (m[4]) {
      if (JS_KW.has(m[4]))
        out.push(
          <span key={k} className="tok-kw">
            {m[4]}
          </span>,
        );
      else {
        const after = code[re.lastIndex];
        if (after === "(")
          out.push(
            <span key={k} className="tok-fn">
              {m[4]}
            </span>,
          );
        else out.push(m[4]);
      }
    } else if (m[5]) out.push(m[5]);
    else
      out.push(
        <span key={k} className="tok-punc">
          {m[6]}
        </span>,
      );
  }
  return out;
}

function tintBash(code: string, keyPrefix: string): ReactNode[] {
  return code.split("\n").map((line, li) => {
    const nodes: ReactNode[] = [];
    const re = /(#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\s+)|(\S+)/g;
    let m: RegExpExecArray | null;
    let i = 0;
    let firstWord = true;
    while ((m = re.exec(line))) {
      const k = keyPrefix + "-" + li + "-" + i++;
      if (m[1])
        nodes.push(
          <span key={k} className="tok-com">
            {m[1]}
          </span>,
        );
      else if (m[2])
        nodes.push(
          <span key={k} className="tok-str">
            {m[2]}
          </span>,
        );
      else if (m[3]) nodes.push(m[3]);
      else {
        const w = m[4];
        if (firstWord && /^[a-z]/i.test(w)) {
          nodes.push(
            <span key={k} className="tok-fn">
              {w}
            </span>,
          );
          firstWord = false;
        } else if (w.startsWith("-")) {
          nodes.push(
            <span key={k} className="tok-kw">
              {w}
            </span>,
          );
        } else {
          nodes.push(w);
          if (w !== "&&" && w !== "|") firstWord = false;
          if (w === "&&" || w === "|") firstWord = true;
        }
      }
    }
    return (
      <span key={keyPrefix + "-l" + li}>
        {li > 0 ? "\n" : null}
        {nodes}
      </span>
    );
  });
}

function tint(code: string, lang: string, keyPrefix: string): ReactNode[] {
  if (lang === "bash" || lang === "sh" || lang === "shell")
    return tintBash(code, keyPrefix);
  if (lang === "text" || lang === "html") return [code];
  return tintJS(code, keyPrefix);
}

/* ── internal/external link helper ──
   Absolute in-app paths ("/docs/...", "/home") use the locale-aware Next.js
   Link wrapper; anything else is treated as external and opens in a new tab. */
export function A({
  href = "",
  children,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement>) {
  if (href.startsWith("/")) {
    return (
      <Link to={href} {...rest}>
        {children}
      </Link>
    );
  }
  return (
    <a href={href} target="_blank" rel="noreferrer" {...rest}>
      {children}
    </a>
  );
}

/* ── copy button ── shared with the rest of the site */
export { CopyBtn };

/* ── generic code block ── */
export function Code({
  code,
  lang = "tsx",
  file,
  terminal = false,
}: {
  code: string;
  lang?: string;
  file?: string;
  terminal?: boolean;
}) {
  const id = useId();
  const trimmed = code.replace(/^\n/, "").replace(/\s+$/, "");
  return (
    <div className={"dx-code" + (terminal ? " is-terminal" : "")}>
      <div className="dx-code-head">
        {file ? (
          <span className="dx-code-file">{file}</span>
        ) : (
          <span className="dx-code-lang">{lang}</span>
        )}
        <span className="dx-code-spacer" />
        <CopyBtn text={trimmed} />
      </div>
      <pre>
        <code>{tint(trimmed, lang, id)}</code>
      </pre>
    </div>
  );
}

/* ── fenced-code bridge for MDX ──
   The docs articles write code samples as markdown fences (```ts file="main.ts");
   mdx-components maps `pre` here. The meta string survives as data-meta thanks
   to the rehypeCodeMeta plugin in next.config.ts. */
interface Fence {
  code: string;
  lang: string;
  file?: string;
  terminal: boolean;
}

/** Pull `{ code, lang, file, terminal }` out of a markdown fence. Handles both
 *  shapes the parser hands us: a bare `<code>` element (what `CodeFence` gets as
 *  its child), and a `<pre>`/CodeFence wrapper around it (what `FrameworkTabs`
 *  gets as each of its children). It descends until it reaches the element whose
 *  child is the code string — the `<code>` carrying the `language-*` class and
 *  `data-meta`. */
function readFence(node: ReactNode): Fence | null {
  let el: ReactNode = node;
  for (let depth = 0; depth < 3 && isValidElement(el); depth++) {
    const props = el.props as {
      className?: string;
      children?: ReactNode;
      "data-meta"?: string;
    };
    if (typeof props.children === "string") {
      const lang =
        /language-([^\s]+)/.exec(props.className ?? "")?.[1] ?? "text";
      const meta = props["data-meta"] ?? "";
      const file = /file="([^"]*)"/.exec(meta)?.[1];
      return {
        code: props.children,
        lang,
        file,
        terminal: /\bterminal\b/.test(meta),
      };
    }
    el = props.children;
  }
  return null;
}

export function CodeFence({ children }: { children?: ReactNode }) {
  const fence = readFence(Children.only(children));
  if (!fence) return null;
  return (
    <Code
      code={fence.code}
      lang={fence.lang}
      file={fence.file}
      terminal={fence.terminal}
    />
  );
}

/* ── variant selection in the URL ──
   Every switcher on a docs page also reads and writes a query parameter:

     ?pm=pnpm          package manager (?pm.<group> for a block with its own group)
     ?framework=react  plain JS vs React
     ?tab.<group>=1    one of the page's own tab groups, by index

   So a variant is addressable. A reader can share the page as they were reading
   it, and an assistant answering "how do I install this with bun" can link the
   page already showing bun instead of telling someone which tab to click. The
   parameter wins over the stored preference; switching a tab rewrites it with
   replaceState, since choosing a variant is not a navigation and has no business
   pushing a history entry.

   Both helpers are called from effects and event handlers only — never during
   render — so the prerendered HTML and the first client render still agree. */
function readParam(name: string): string | null {
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}
function writeParam(name: string, value: string) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set(name, value);
    window.history.replaceState(null, "", url);
  } catch {
    /* ignore */
  }
}

/* ── install tabs (npm / pnpm / yarn / bun) ──
   Every install block that shares a `group` stays in sync: picking a manager in
   one block switches all other blocks in the same group, live. The selection is
   also persisted to localStorage so it survives reloads and navigation. The
   shared state lives in React context (no module-level globals) and is supplied
   by <PkgMgrProvider> wrapped around the docs article. */
type Mgr = "npm" | "pnpm" | "yarn" | "bun";
const MGRS: Mgr[] = ["npm", "pnpm", "yarn", "bun"];

/* Keep the original key for the default group so existing prefs carry over. */
function pkgMgrLsKey(group: string) {
  return group === "pkg" ? "cy-pkg-mgr" : `cy-pkg-mgr:${group}`;
}
function pkgMgrParam(group: string) {
  return group === "pkg" ? "pm" : `pm.${group}`;
}
function readPkgMgr(group: string): Mgr {
  const fromUrl = readParam(pkgMgrParam(group)) as Mgr | null;
  if (fromUrl && MGRS.includes(fromUrl)) return fromUrl;
  try {
    const v = localStorage.getItem(pkgMgrLsKey(group)) as Mgr | null;
    return v && MGRS.includes(v) ? v : "npm";
  } catch {
    return "npm";
  }
}
function writePkgMgr(group: string, mgr: Mgr) {
  writeParam(pkgMgrParam(group), mgr);
  try {
    localStorage.setItem(pkgMgrLsKey(group), mgr);
  } catch {
    /* ignore */
  }
}

interface PkgMgrStore {
  get(group: string): Mgr;
  set(group: string, mgr: Mgr): void;
}
const PkgMgrContext = createContext<PkgMgrStore | null>(null);

/** Shares the selected package manager (per `group`) across every InstallTabs
 *  rendered beneath it, so blocks with the same key switch together. */
export function PkgMgrProvider({ children }: { children: ReactNode }) {
  const [byGroup, setByGroup] = useState<Record<string, Mgr>>({});
  // The URL and the stored preference are read only after mount, so the
  // prerendered HTML and the first client render agree (mirrors TabsProvider).
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const store = useMemo<PkgMgrStore>(
    () => ({
      get: (group) => (hydrated ? (byGroup[group] ?? readPkgMgr(group)) : "npm"),
      set: (group, mgr) => {
        setByGroup((prev) => ({ ...prev, [group]: mgr }));
        writePkgMgr(group, mgr);
      },
    }),
    [byGroup, hydrated],
  );
  return (
    <PkgMgrContext.Provider value={store}>{children}</PkgMgrContext.Provider>
  );
}

export function InstallTabs({
  pkg,
  dev = false,
  group = "pkg",
}: {
  pkg: string;
  dev?: boolean;
  group?: string;
}) {
  const id = useId();
  const ctx = useContext(PkgMgrContext);
  // Fallback for any InstallTabs rendered outside a PkgMgrProvider: behaves like
  // the old per-block state, still persisted to localStorage.
  const [localMgr, setLocalMgr] = useState<Mgr>("npm");
  useEffect(() => {
    if (!ctx) setLocalMgr(readPkgMgr(group));
  }, [ctx, group]);
  const mgr = ctx ? ctx.get(group) : localMgr;
  function pick(m: Mgr) {
    if (ctx) ctx.set(group, m);
    else {
      setLocalMgr(m);
      writePkgMgr(group, m);
    }
  }
  const D = dev ? " -D" : "";
  const cmds: Record<Mgr, string> = {
    npm: `npm install${dev ? " --save-dev" : ""} ${pkg}`,
    pnpm: `pnpm add${D} ${pkg}`,
    yarn: `yarn add${D} ${pkg}`,
    bun: `bun add${D} ${pkg}`,
  };
  return (
    <div className="dx-code is-terminal">
      <div className="dx-code-head">
        <div className="dx-code-tabs">
          {MGRS.map((m) => (
            <button
              key={m}
              className={"dx-code-tab" + (m === mgr ? " is-active" : "")}
              onClick={() => pick(m)}
            >
              {m}
            </button>
          ))}
        </div>
        <span className="dx-code-spacer" />
        <CopyBtn text={cmds[mgr]} />
      </div>
      <pre>
        <code>
          <span className="tok-prompt" />
          {tint(cmds[mgr], "bash", id + mgr)}
        </code>
      </pre>
    </div>
  );
}

/* ── library / framework switch (plain JS / React) ──
   Mirrors the package-manager switcher exactly: the choice lives on the code blocks
   themselves. Every <FrameworkTabs> renders a [JavaScript | React] tab pair in its
   header and shows the matching snippet; picking one switches every other block on
   the page in sync and persists the choice to localStorage. <FrameworkProvider>
   holds that shared selection in React context (no module globals). Default is plain
   JS — a React user flips one tab and reads the whole getting-started path in React. */
export type Framework = "js" | "react";
const FRAMEWORKS: Framework[] = ["js", "react"];
const FRAMEWORK_LS_KEY = "cy-framework";

function readFramework(): Framework {
  const fromUrl = readParam("framework") as Framework | null;
  if (fromUrl && FRAMEWORKS.includes(fromUrl)) return fromUrl;
  try {
    const v = localStorage.getItem(FRAMEWORK_LS_KEY) as Framework | null;
    return v && FRAMEWORKS.includes(v) ? v : "js";
  } catch {
    return "js";
  }
}
function writeFramework(fw: Framework) {
  writeParam("framework", fw);
  try {
    localStorage.setItem(FRAMEWORK_LS_KEY, fw);
  } catch {
    /* ignore */
  }
}

interface FrameworkStore {
  framework: Framework;
  setFramework(fw: Framework): void;
}
const FrameworkContext = createContext<FrameworkStore | null>(null);

/** Shares the selected framework across every FrameworkTabs rendered beneath it, so
 *  picking a tab in one block switches them all. State starts at the "js" default and
 *  reads the stored preference after mount, so the server-rendered HTML and the first
 *  client render agree (no hydration mismatch); a returning React user sees one "js"
 *  frame before it resolves. */
export function FrameworkProvider({ children }: { children: ReactNode }) {
  const [framework, setFw] = useState<Framework>("js");
  useEffect(() => {
    setFw(readFramework());
  }, []);
  const store = useMemo<FrameworkStore>(
    () => ({
      framework,
      setFramework: (fw) => {
        setFw(fw);
        writeFramework(fw);
      },
    }),
    [framework],
  );
  return (
    <FrameworkContext.Provider value={store}>
      {children}
    </FrameworkContext.Provider>
  );
}

/** Read/flip the active framework. Falls back to local state + localStorage when no
 *  FrameworkProvider is mounted, so it's safe anywhere (mirrors InstallTabs). */
export function useFramework(): FrameworkStore {
  const ctx = useContext(FrameworkContext);
  const [localFw, setLocalFw] = useState<Framework>("js");
  useEffect(() => {
    if (!ctx) setLocalFw(readFramework());
  }, [ctx]);
  const fallback = useMemo<FrameworkStore>(
    () => ({
      framework: localFw,
      setFramework: (fw) => {
        setLocalFw(fw);
        writeFramework(fw);
      },
    }),
    [localFw],
  );
  return ctx ?? fallback;
}

const FRAMEWORK_LABELS: Record<Framework, string> = {
  js: "JavaScript",
  react: "React",
};

/** A code block with a [JavaScript | React] tab pair in its header — the package
 *  manager switcher, but for framework variants. Authored in MDX as two fences, plain
 *  JS first and React second:
 *
 *      <FrameworkTabs>
 *
 *      ```ts file="main.ts"
 *      …vanilla…
 *      ```
 *
 *      ```tsx file="App.tsx"
 *      …react…
 *      ```
 *
 *      </FrameworkTabs>
 *
 *  All blocks share the selection via FrameworkProvider, so flipping one flips them
 *  all; the file label tracks the active variant. */
export function FrameworkTabs({ children }: { children?: ReactNode }) {
  const id = useId();
  const { framework, setFramework } = useFramework();
  const fences = Children.toArray(children)
    .map(readFence)
    .filter((f): f is Fence => f !== null);
  const byFw: Record<Framework, Fence | undefined> = {
    js: fences[0],
    react: fences[1] ?? fences[0],
  };
  const active = byFw[framework] ?? fences[0];
  if (!active) return null;
  const trimmed = active.code.replace(/^\n/, "").replace(/\s+$/, "");
  return (
    <div className="dx-code">
      <div className="dx-code-head">
        <div className="dx-code-tabs">
          {FRAMEWORKS.map((fw) => (
            <button
              key={fw}
              className={"dx-code-tab" + (fw === framework ? " is-active" : "")}
              onClick={() => setFramework(fw)}
            >
              {FRAMEWORK_LABELS[fw]}
            </button>
          ))}
        </div>
        {active.file ? (
          <span className="dx-code-file">{active.file}</span>
        ) : null}
        <span className="dx-code-spacer" />
        <CopyBtn text={trimmed} />
      </div>
      <pre>
        <code>{tint(trimmed, active.lang, id + framework)}</code>
      </pre>
    </div>
  );
}

/** Prose that belongs to one library only. Reads the same shared selection as
 *  <FrameworkTabs>, so flipping a code tab rewrites the sentences around it too:
 *  a plain-JS reader is never told about hooks, and a React reader is never told
 *  to mount an element by hand. Keep the framework-neutral half of a paragraph
 *  outside these blocks — only the part that names one library goes in. */
export function ForFramework({
  fw,
  children,
}: {
  fw: Framework;
  children?: ReactNode;
}) {
  const { framework } = useFramework();
  return framework === fw ? <>{children}</> : null;
}

/* ── generic variant tabs ──
   The framework switcher with the labels supplied by the page: one fence per tab,
   in label order. Every <Tabs> sharing a `group` moves together and the choice
   persists, so picking a variant once reads the rest of the page in it — and, unlike
   two command blocks stacked one after the other, a reader following along only ever
   sees the one command that applies to them. <ForTab> does the same for the prose
   around them.

       <Tabs group="install-scope" labels={["Just for me", "System-wide"]}>

       ```bash
       …first tab…
       ```

       ```bash
       …second tab…
       ```

       </Tabs>

   Labels are prose and live in the page, so each locale's article passes its own;
   `group` and the tab order are the keys that survive translation. */
function tabsLsKey(group: string) {
  return `cy-tabs:${group}`;
}
function tabsParam(group: string) {
  return `tab.${group}`;
}
function readTab(group: string): number {
  const raw = readParam(tabsParam(group));
  if (raw !== null && raw !== "") {
    const fromUrl = Number(raw);
    if (Number.isInteger(fromUrl) && fromUrl >= 0) return fromUrl;
  }
  try {
    const v = Number(localStorage.getItem(tabsLsKey(group)));
    return Number.isInteger(v) && v >= 0 ? v : 0;
  } catch {
    return 0;
  }
}
function writeTab(group: string, index: number) {
  writeParam(tabsParam(group), String(index));
  try {
    localStorage.setItem(tabsLsKey(group), String(index));
  } catch {
    /* ignore */
  }
}

interface TabsStore {
  get(group: string): number;
  set(group: string, index: number): void;
}
const TabsContext = createContext<TabsStore | null>(null);

/** Shares the selected tab (per `group`) across everything rendered beneath it.
 *  Stored preferences are read only after mount, so the server-rendered HTML and
 *  the first client render agree; a returning reader sees the first tab for one
 *  frame before their choice resolves. */
export function TabsProvider({ children }: { children: ReactNode }) {
  const [byGroup, setByGroup] = useState<Record<string, number>>({});
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const store = useMemo<TabsStore>(
    () => ({
      get: (group) => (hydrated ? (byGroup[group] ?? readTab(group)) : 0),
      set: (group, index) => {
        setByGroup((prev) => ({ ...prev, [group]: index }));
        writeTab(group, index);
      },
    }),
    [byGroup, hydrated],
  );
  return <TabsContext.Provider value={store}>{children}</TabsContext.Provider>;
}

/** Read/flip one group's tab. Falls back to local state + localStorage when no
 *  TabsProvider is mounted, so it is safe anywhere (mirrors useFramework). */
function useTab(group: string): [number, (index: number) => void] {
  const ctx = useContext(TabsContext);
  const [local, setLocal] = useState(0);
  useEffect(() => {
    if (!ctx) setLocal(readTab(group));
  }, [ctx, group]);
  if (ctx) return [ctx.get(group), (index) => ctx.set(group, index)];
  return [
    local,
    (index) => {
      setLocal(index);
      writeTab(group, index);
    },
  ];
}

export function Tabs({
  group,
  labels,
  children,
}: {
  group: string;
  labels: string[];
  children?: ReactNode;
}) {
  const id = useId();
  const [index, pick] = useTab(group);
  const fences = Children.toArray(children)
    .map(readFence)
    .filter((f): f is Fence => f !== null);
  const active = fences[index] ?? fences[0];
  if (!active) return null;
  const trimmed = active.code.replace(/^\n/, "").replace(/\s+$/, "");
  return (
    <div className={"dx-code" + (active.terminal ? " is-terminal" : "")}>
      <div className="dx-code-head">
        <div className="dx-code-tabs">
          {labels.map((label, i) => (
            <button
              key={label}
              className={"dx-code-tab" + (i === index ? " is-active" : "")}
              onClick={() => pick(i)}
            >
              {label}
            </button>
          ))}
        </div>
        {active.file ? (
          <span className="dx-code-file">{active.file}</span>
        ) : null}
        <span className="dx-code-spacer" />
        <CopyBtn text={trimmed} />
      </div>
      <pre>
        <code>
          {active.terminal ? <span className="tok-prompt" /> : null}
          {tint(trimmed, active.lang, id + index)}
        </code>
      </pre>
    </div>
  );
}

/** Prose that belongs to one tab only — the sentences explaining a variant live
 *  and die with the command they explain. Keep the shared half of a paragraph
 *  outside these blocks. */
export function ForTab({
  group,
  index = 0,
  children,
}: {
  group: string;
  index?: number;
  children?: ReactNode;
}) {
  const [active] = useTab(group);
  return active === index ? <>{children}</> : null;
}

/* ── callout ── */
export function Callout({
  kind = "note",
  title,
  children,
}: {
  kind?: "note" | "warn" | "tip";
  title?: ReactNode;
  children?: ReactNode;
}) {
  const ic =
    kind === "warn" ? (
      <Icons.Warn />
    ) : kind === "tip" ? (
      <Icons.Spark />
    ) : (
      <Icons.Info />
    );
  return (
    <div className={"dx-callout " + kind}>
      <span className="dx-callout-icon">{ic}</span>
      {/* The title opens the note's first line; CSS runs the first paragraph
          on after it. */}
      <div className="dx-callout-body">
        {title ? <strong className="dx-callout-title">{title} </strong> : null}
        {children}
      </div>
    </div>
  );
}

/* ── keyboard chords ── */
// One key, or a chord split on "+" ("Cmd+Shift+Z"). Symbol chords with no
// "+" ("⌃⇧⌘→") split per character, so each modifier gets its own keycap.
function chordKeys(chord: string): string[] {
  return chord.includes("+") ? chord.split("+") : Array.from(chord);
}

// A line of alternative chords, each kept whole on wrap. `label` names the
// platform ("Apple", "Elsewhere") when a row differs between them.
function Keys({ chords, label }: { chords: string[]; label?: string }) {
  return (
    <span className="dx-keys">
      {label ? <span className="dx-keys-label">{label}</span> : null}
      {chords.map((chord) => (
        <span key={chord} className="dx-chord">
          {chordKeys(chord).map((k, i) => (
            <kbd key={i}>{k}</kbd>
          ))}
        </span>
      ))}
    </span>
  );
}

/* ── props / params list ── */
// Chords for a keyboard row: one list, or one list per platform label
// ({ Apple: [...], Elsewhere: [...] }). Plain data, not JSX, so the markdown
// mirror (scripts/generate-llms.mjs) can read it too.
export type KeyChords = string[] | Record<string, string[]>;

export interface PropRow {
  // Rendered as code. A keyboard row passes `keys` instead.
  name?: string;
  keys?: KeyChords;
  type?: ReactNode;
  desc: ReactNode;
  required?: boolean;
}
export function PropsTable({
  rows,
  cols,
}: {
  rows: PropRow[];
  cols?: string[];
}) {
  const { t } = useTranslation();
  const headings = cols ?? [
    t("docs.table.prop", "Prop"),
    t("docs.table.type", "Type"),
    t("docs.table.description", "Description"),
  ];
  // A two-heading list drops the type so the body stays in step with the
  // header.
  const showType = headings.length > 2;
  // Stacked rather than columns: name and type share the first line, the
  // description gets the full width below. Long signatures and long prose
  // both fit at any width, where three columns squeezed or clipped one.
  // The header mirrors that shape: name · type on top, description under.
  const [nameHead, ...restHeads] = headings;
  const typeHead = showType ? restHeads[0] : undefined;
  const descHead = restHeads[restHeads.length - 1];
  return (
    <div className="dx-props">
      <div className="dx-props-head">
        <span>
          {nameHead}
          {typeHead ? (
            <>
              <span className="sep" aria-hidden="true">
                ·
              </span>
              <span className="ty-head">{typeHead}</span>
            </>
          ) : null}
        </span>
        <span className="desc-head">{descHead}</span>
      </div>
      <dl className="dx-props-list">
        {rows.map((r, i) => (
          <div className="dx-prop" key={i}>
            <dt>
              {r.keys ? (
                <span className="name keys">
                  {Array.isArray(r.keys) ? (
                    <Keys chords={r.keys} />
                  ) : (
                    Object.entries(r.keys).map(([label, chords]) => (
                      <Keys key={label} label={label} chords={chords} />
                    ))
                  )}
                </span>
              ) : (
                <code className="name">{r.name}</code>
              )}
              {r.required ? (
                <span className="req">
                  {t("docs.table.required", "Required")}
                </span>
              ) : null}
              {showType && r.type ? (
                <span className="ty">{r.type}</span>
              ) : null}
            </dt>
            <dd className="desc">{r.desc}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/* ── card grid ── */
// The article lede. A wrapper element (not a bare <p>) so MDX can wrap the
// markdown children in their own <p> without producing invalid nested <p>s —
// which lets the copy stay natural multi-line markdown in the .mdx source.
export function Lede({ children }: { children: ReactNode }) {
  return <div className="dx-lede">{children}</div>;
}

export function CardGrid({ children }: { children: ReactNode }) {
  return <div className="dx-card-grid">{children}</div>;
}

/** Set around cards that are the page's closing tiles (see CardTiles): what
 *  to print over a card's title, given where the card leads. */
const TileContext = createContext<((to: string) => string | null) | null>(null);

/** The cards of an article's closing section, as tiles under the article: one
 *  box each, with the part of the docs the page belongs to over its title.
 *  `kickerOf` names that part; the page list knows it, and this file must not
 *  import the page list (the page list imports the articles, which import
 *  this file). */
export function CardTiles({
  kickerOf,
  children,
}: {
  kickerOf: (to: string) => string | null;
  children: ReactNode;
}) {
  return (
    <TileContext.Provider value={kickerOf}>
      <div className="dx-next-grid">{children}</div>
    </TileContext.Provider>
  );
}

export function Card({
  to,
  icon,
  title,
  desc,
}: {
  to: string;
  icon?: ReactNode;
  title: ReactNode;
  desc: ReactNode;
}) {
  const { t } = useTranslation();
  const kickerOf = useContext(TileContext);
  const tile = kickerOf !== null;
  // Only a docs page is something to "read"; the app and the download page
  // keep the arrow alone.
  const isDocsPage = !/^https?:\/\//.test(to) && !to.startsWith("/");
  const kicker = kickerOf && isDocsPage ? kickerOf(to) : null;
  const inner = (
    <>
      {icon ? <span className="dx-card-ic">{icon}</span> : null}
      {kicker ? <span className="dx-card-k">{kicker}</span> : null}
      {tile ? (
        <h3 className="dx-card-title">{title}</h3>
      ) : (
        <span className="dx-card-title">{title}</span>
      )}
      <p className="dx-card-desc">{desc}</p>
      <span className="dx-card-go">
        {isDocsPage ? t("docs.card.read", "Read") : null}
        <Icons.Arrow aria-hidden="true" />
      </span>
    </>
  );
  const className = tile ? "dx-box dx-card is-tile" : "dx-card";
  if (/^https?:\/\//.test(to)) {
    return (
      <a className={className} href={to} target="_blank" rel="noreferrer">
        {inner}
      </a>
    );
  }
  // Absolute in-app paths ("/download") route as-is; bare slugs are docs routes.
  const href = to.startsWith("/") ? to : "/docs/" + to;
  return (
    <Link className={className} to={href}>
      {inner}
    </Link>
  );
}

/* ── steps ── */
export function Steps({ children }: { children: ReactNode }) {
  return <ol className="dx-steps">{children}</ol>;
}
export function Step({
  title,
  children,
}: {
  title?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="dx-step">
      {title ? <div className="dx-step-title">{title}</div> : null}
      {children}
    </li>
  );
}

/* ── license card ── */
export function LicenseCard({ children }: { children: ReactNode }) {
  return (
    <div className="dx-license">
      <span className="dx-license-badge">MIT</span>
      <p>{children}</p>
    </div>
  );
}
