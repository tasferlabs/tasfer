// Markdown (place of truth) <-export/import-> Intermediate state + ephemeral state np -> DOM

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import i18next from "i18next";
import { Direction } from "radix-ui";
import { type ReactNode, Suspense, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import { registerSW } from "virtual:pwa-register";
import { DatabaseLockedScreen } from "./app/components/DatabaseLockedScreen";
import { ExternalLinkProvider } from "./app/components/ExternalLinkDialog";
import { MobileAppNudge } from "./app/components/MobileAppNudge/MobileAppNudge";
import { ToastProvider } from "./app/components/Toast";
import { AuthProvider } from "./app/contexts/AuthContext";
import { PopupQueueProvider } from "./app/contexts/PopupQueueContext";
import { VersionProvider } from "./app/contexts/VersionContext";
import { ThemeProvider } from "./app/hooks/useTheme";
import { router } from "./app/routes/Router";
import LoadingScreen from "./components/ui/loading-screen";
import { installPressFeedback } from "./components/ui/press";
import { loadFonts } from "./fonts";
import "./i18n";
import { markVisit } from "./lib/appVisits";
import { initNativeDevToolsSync } from "./lib/devTools";
import { installErrorLog } from "./lib/errorLog";
import { faviconUrl } from "./lib/favicon";
import { installPlatformLook } from "./lib/platformLook";
import { requestPersistentStorage } from "./lib/persistentStorage";
import { redactRouteParams } from "./lib/reportIssue";
import { detectAdapter, initPlatform } from "./platform";
import { createMobileUpdater } from "./platform/mobileUpdate";
import { MobileUpdateProvider } from "./app/contexts/MobileUpdateContext";
import { serviceWorkerBridge } from "./serviceWorkerBridge";
// `npm run dev:host:remote` only: forwards another device's console to the vite terminal.
import { installRemoteDevConsole } from "./dev/remoteDevConsole";

if (import.meta.env.DEV) installRemoteDevConsole();

// First, so a failed startup is in Settings → Error log too (when it is on).
installErrorLog({
  routePath: () => {
    const last = router.state.matches.at(-1);
    return last ? redactRouteParams(last.pathname, last.params) : "/";
  },
});

const initialFavicon = document.getElementById("favicon");
if (initialFavicon) {
  const initialTheme = document.documentElement.classList.contains("dark")
    ? "dark"
    : "light";
  initialFavicon.setAttribute("href", faviconUrl(initialTheme));
}

// Set document direction and lang based on current language
function updateDocumentDirection() {
  const dir = i18next.dir();
  const lang = i18next.language || "en";
  document.documentElement.dir = dir;
  document.documentElement.lang = lang;
}

// No native-locale push here: startup reads the shell's stored locale via the
// `nativeShell` detector (see i18n.ts); pushing happens only on an explicit
// picker change (see LanguageSelect), so a cached web language can never
// revert the shell's choice — and Android never recreates mid-boot.

const onLanguageChanged = () => {
  updateDocumentDirection();
};

const onInitialized = () => {
  updateDocumentDirection();
};

i18next.on("languageChanged", onLanguageChanged);
i18next.on("initialized", onInitialized);

// Apple on Apple devices, Material everywhere else: `<html data-look>`.
installPlatformLook(document);

// Buttons and rows answer a finger the way the phone's own controls do.
installPressFeedback(document);

// Mark native apps so CSS can disable text selection
if ((window as any).Capacitor?.isNativePlatform?.()) {
  document.body.classList.add("native");
}

// Mark Electron so CSS can apply window-chrome styles (drag regions, traffic-light insets)
if ((window as any).tasfer) {
  document.body.classList.add("electron");
  // Add platform-specific class for Windows vs macOS title bar differences
  const platform = (window as any).tasfer.platform;
  if (platform === "win32") {
    document.body.classList.add("electron-win");
  } else if (platform === "darwin") {
    document.body.classList.add("electron-mac");
  } else if (platform === "linux") {
    document.body.classList.add("electron-linux");
  }

  // Mount the custom menu bar + window controls for Windows/Linux
  // The element is already visible (set by inline script in index.html to avoid flash).
  if (platform !== "darwin") {
    const el = document.getElementById("electron-menubar");
    if (el) {
      import("./app/layout/ElectronMenuBar").then(({ ElectronMenuBar }) => {
        createRoot(el).render(<ElectronMenuBar />);
      });
    }
  }
}

// Mirror the desktop app-menu "Developer tools" toggle into the runtime flag
// (no-op off Electron). The injected launch value is read separately, on first
// access of the flag.
initNativeDevToolsSync();

// Ask the browser to shield this origin's storage from eviction — on web the
// local IndexedDB/OPFS replica is the only copy of the user's data. Idempotent,
// no-op on Electron/Capacitor; result surfaced in Settings → Data.
requestPersistentStorage().catch(() => {});

// Count this load once, so visit-gated popovers (the mobile app gate) can hold
// back from a visitor's first impression.
markVisit();

// Start font loading in background — don't block initial render.
// Font metrics are computed lazily on first use per size/weight combo.
loadFonts();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      networkMode: "always", // Always attempt fetch - let service worker handle offline
    },
    mutations: {
      networkMode: "always",
    },
  },
});

function DirectionWrapper({ children }: { children: ReactNode }) {
  const [dir, setDir] = useState<"ltr" | "rtl">(
    (i18next.dir() as "ltr" | "rtl") || "ltr",
  );

  useEffect(() => {
    const handleLanguageChanged = () => {
      setDir((i18next.dir() as "ltr" | "rtl") || "ltr");
    };
    i18next.on("languageChanged", handleLanguageChanged);
    return () => {
      i18next.off("languageChanged", handleLanguageChanged);
    };
  }, []);

  return (
    <Direction.DirectionProvider dir={dir}>
      {children}
    </Direction.DirectionProvider>
  );
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <ThemeProvider>
        <DirectionWrapper>
          <ToastProvider>
            {/* Above the router: every surface that can show a document link —
                editor overlays, sidebar chrome — opens through it. */}
            <ExternalLinkProvider>
              <VersionProvider>
                <MobileUpdateProvider updater={mobileUpdater}>
                  <Suspense fallback={<LoadingScreen />}>
                    <PopupQueueProvider>
                      <RouterProvider router={router} />
                      <MobileAppNudge />
                    </PopupQueueProvider>
                  </Suspense>
                </MobileUpdateProvider>
              </VersionProvider>
            </ExternalLinkProvider>
          </ToastProvider>
        </DirectionWrapper>
      </ThemeProvider>
    </AuthProvider>
  </QueryClientProvider>
);

// Persist root across HMR updates
let root: Root | null = (window as any).__TASFER_ROOT__ ?? null;
let platformReady: boolean = (window as any).__TASFER_PLATFORM_READY__ ?? false;

function renderApp() {
  if (!root) {
    root = createRoot(document.getElementById("root")!);
    (window as any).__TASFER_ROOT__ = root;
  }
  root.render(<App />);
}

/** Apply the user's saved theme so CSS variables resolve correctly. */
function applyStoredTheme() {
  const stored = localStorage.getItem("theme");
  const root = document.documentElement;
  if (stored === "dark") {
    root.classList.add("dark");
  } else if (stored === "light") {
    root.classList.remove("dark");
  } else {
    // "system" or unset — follow OS preference
    if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  }
}

function renderPlatformError(error: unknown) {
  applyStoredTheme();
  if (!root) {
    root = createRoot(document.getElementById("root")!);
    (window as any).__TASFER_ROOT__ = root;
  }
  root.render(<DatabaseLockedScreen error={error} />);
}

// The iOS and Android apps can replace their web bundle over the air (see
// platform/mobileUpdate.ts). Null everywhere else.
const mobileUpdater =
  detectAdapter() === "capacitor" ? createMobileUpdater() : null;
let stopMobileUpdates: (() => void) | null = null;

function boot() {
  if (!mobileUpdater) {
    startPlatform();
    return;
  }
  // Getting here means this bundle's code loaded and ran. Tell the updater,
  // and only then open the database: a bundle that fails to load is put back,
  // but never one that has already touched the user's data. The checks start
  // here too, so a bundle that loads and then fails can still be replaced by
  // a fixed one.
  stopMobileUpdates = mobileUpdater.start();
  void mobileUpdater.confirmBoot().then(startPlatform);
}

function startPlatform() {
  // Initialize platform adapter (web/electron/capacitor) before rendering.
  // Must await — the worker-backed SQLite needs time to spin up. On web the
  // device-node SharedWorker is the single database connection for every tab,
  // so no per-tab lock is needed.
  initPlatform()
    .then(() => {
      // Asset resolution is owned by the host's image node (see
      // `editorSchema.ts` → TasferImageNode), per-instance and not a global.
      platformReady = true;
      (window as any).__TASFER_PLATFORM_READY__ = true;
      renderApp();
    })
    .catch((err) => {
      console.error("[Platform] Failed to initialize:", err);
      renderPlatformError(err);
    });
}

if (platformReady) {
  // Platform already initialized from a previous HMR cycle — just re-render
  renderApp();
} else if (mobileUpdater?.hasPendingBundle()) {
  // A newer bundle was downloaded during an earlier session. Swap it in now,
  // before anything opens the database; the page reloads into it. We only get
  // past this when the swap did not happen.
  void mobileUpdater.applyPendingBundle().then(boot);
} else {
  boot();
}

// Register service worker for offline support (skip in Electron — loaded via file://)
const isElectron = !!(window as any).tasfer;
const updateSW = isElectron
  ? () => {}
  : registerSW({
      onNeedRefresh() {
        // New version available - notify VersionContext via bridge
        console.log("[SW] New version available");
        serviceWorkerBridge.triggerUpdate();
      },
      onOfflineReady() {
        console.log("[SW] App ready to work offline");
      },
      onRegisteredSW(swUrl: string, r: ServiceWorkerRegistration | undefined) {
        // Store the update function for VersionContext via bridge
        if (r) {
          serviceWorkerBridge.setActivator(() => {
            r.waiting?.postMessage({ type: "SKIP_WAITING" });
          });
        }

        // Register for background sync if supported
        if (r && "sync" in r) {
          r.sync?.register("sync-mutations").catch(() => {
            // Background sync not supported
          });
        }
        console.log("[SW] Service worker registered:", swUrl);
      },
      onRegisterError(error: unknown) {
        console.error("[SW] Registration error:", error);
      },
    });

// Export updateSW for manual triggering if needed
export { updateSW };

// HMR cleanup — remove stacked listeners on module dispose
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    i18next.off("languageChanged", onLanguageChanged);
    i18next.off("initialized", onInitialized);
    stopMobileUpdates?.();
  });
}
