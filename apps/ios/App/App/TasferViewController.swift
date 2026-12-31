import UIKit
import WebKit
import Capacitor

class TasferViewController: CAPBridgeViewController {

    override func viewDidLoad() {
        super.viewDidLoad()

        // Set background color to prevent white flash
        if let backgroundColor = UIColor(named: "Background") {
            view.backgroundColor = backgroundColor
        }

        observeKeyboardFrame()
    }

    deinit {
        for token in keyboardObservers {
            NotificationCenter.default.removeObserver(token)
        }
    }

    // MARK: - Soft-keyboard inset → web

    /// Tokens for the keyboard-frame observers, removed on deinit.
    private var keyboardObservers: [NSObjectProtocol] = []

    /// Post the soft-keyboard inset to the web app so its `position: fixed`
    /// bottom overlays clear the keyboard — the bottom tool dock (word-count and
    /// dev-tools chips) and the editor's canvas height formula.
    ///
    /// Under Capacitor Keyboard `resize: "none"` (see capacitor.config.ts) the
    /// WKWebView keeps its full height when the keyboard opens and, crucially,
    /// `window.visualViewport` does NOT shrink — so the web has no viewport-derived
    /// keyboard signal on iOS. UIKit's keyboard frame is the only source of truth.
    /// This mirrors the `keyboard-height-changed` message Android's MainActivity
    /// posts; the web consumes both through one native-precedence path
    /// (useKeyboardInset, MountedEditor).
    private func observeKeyboardFrame() {
        let center = NotificationCenter.default
        keyboardObservers.append(
            center.addObserver(
                forName: UIResponder.keyboardWillChangeFrameNotification,
                object: nil, queue: .main
            ) { [weak self] note in
                self?.postKeyboardInset(from: note, closing: false)
            })
        keyboardObservers.append(
            center.addObserver(
                forName: UIResponder.keyboardWillHideNotification,
                object: nil, queue: .main
            ) { [weak self] note in
                self?.postKeyboardInset(from: note, closing: true)
            })
    }

    /// The inset last posted to the web app.
    private var postedKeyboardInset: CGFloat = 0

    /// The pending check of that inset; a newer notification replaces it.
    private var keyboardInsetCheck: DispatchWorkItem?

    /// Look at the keyboard again once it has stopped moving, and correct the
    /// posted inset if it is not what is really covered.
    ///
    /// Opening or closing an iPhone Duo moves the keyboard to the other screen,
    /// shown or not, and announces frames that belong to the size being left: a
    /// hidden keyboard then measures as one covering part of the page, and
    /// nothing would ever close it again, and a shown one measures as only its
    /// toolbar. The layout guide follows the real keyboard; without one it rests
    /// on the bottom safe area.
    private func scheduleKeyboardInsetCheck(after duration: Double) {
        keyboardInsetCheck?.cancel()
        let check = DispatchWorkItem { [weak self] in self?.checkKeyboardInset() }
        keyboardInsetCheck = check
        DispatchQueue.main.asyncAfter(deadline: .now() + duration + 0.3, execute: check)
    }

    private func checkKeyboardInset() {
        guard let webView = webView else { return }
        var inset: CGFloat = 0
        let bar = webView.tasferKeyboardAccessory
        if webView.tasferAccessoryEnabled, bar.window != nil {
            // Typing in a note: the guide leaves out the toolbar above the
            // keyboard, so measure from the toolbar itself.
            let top = bar.convert(bar.bounds, to: webView as UICoordinateSpace).minY
            inset = webView.bounds.maxY - top
            guard inset > 0, inset < webView.bounds.height else { return }
        } else {
            // A field with the plain keyboard keeps what the notifications said.
            // Focus says nothing here: it stays on a note whose keyboard is
            // closed.
            let covered = view.bounds.maxY - view.keyboardLayoutGuide.layoutFrame.minY
            guard covered <= view.safeAreaInsets.bottom + 0.5 else { return }
        }
        guard abs(inset - postedKeyboardInset) > 1 else { return }
        postedKeyboardInset = inset
        webView.evaluateJavaScript(
            "window.postMessage({ type: 'keyboard-height-changed', "
                + "height: \(Int(inset.rounded())), isOpen: \(inset > 0) }, '*')",
            completionHandler: nil)
    }

    private func postKeyboardInset(from note: Notification, closing: Bool) {
        guard let webView = webView else { return }

        var inset: CGFloat = 0
        if !closing,
            let endFrame = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey]
                as? NSValue)?.cgRectValue
        {
            // The keyboard frame arrives in window coordinates; map it into the
            // web view and measure how far it covers the view's bottom edge. The
            // end frame already includes the input-accessory bar and extends past
            // the home indicator, so this overlap is the full inset a
            // bottom-pinned fixed element must clear. CSS px == points here.
            let frameInWebView = webView.convert(endFrame, from: nil)
            inset = max(0, webView.bounds.maxY - frameInWebView.minY)
        }

        postedKeyboardInset = inset
        scheduleKeyboardInsetCheck(
            after: (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey]
                as? NSNumber)?.doubleValue ?? 0)

        let isOpen = inset > 0
        let js =
            "window.postMessage({ type: 'keyboard-height-changed', "
            + "height: \(Int(inset.rounded())), isOpen: \(isOpen)"
            + keyboardMotionFields(from: note) + " }, '*')"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    /// Zero-size, invisible view used only to ask UIKit what animation it runs
    /// for the keyboard's duration and curve (see `keyboardMotionFields`).
    private lazy var keyboardCurveProbe: UIView = {
        let probe = UIView(frame: .zero)
        probe.isUserInteractionEnabled = false
        probe.isAccessibilityElement = false
        return probe
    }()

    /// Extra message fields describing how the keyboard is about to move, so the
    /// web can move its keyboard-riding overlays in step with it instead of
    /// jumping to the end height:
    ///
    ///   - `duration`: milliseconds.
    ///   - `samples`: the curve as evenly spaced progress values (0 → 1), or
    ///     `bezier`: its four cubic-bezier control points.
    ///   - `at`: wall-clock ms when this was posted, so the web can skip the
    ///     few ms the message spent in transit.
    ///
    /// The keyboard's curve is a private value (7) with no documented shape, so
    /// nothing is hardcoded: the probe view is animated with the notification's
    /// own duration and curve — the documented way to animate alongside the
    /// keyboard — and the timing UIKit attached to it is read back. Returns ""
    /// (no fields, the web jumps as before) when the keyboard is not animating.
    private func keyboardMotionFields(from note: Notification) -> String {
        guard let info = note.userInfo,
            let duration =
                (info[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?
                .doubleValue,
            duration > 0
        else { return "" }
        let rawCurve =
            (info[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue
            ?? UInt(UIView.AnimationCurve.easeInOut.rawValue)

        let probe = keyboardCurveProbe
        if probe.superview == nil { view.addSubview(probe) }
        probe.layer.removeAllAnimations()
        UIView.performWithoutAnimation { probe.center = .zero }
        UIView.animate(
            withDuration: duration, delay: 0,
            options: UIView.AnimationOptions(rawValue: rawCurve << 16),
            animations: { probe.center = CGPoint(x: 0, y: 100) })
        let animation = probe.layer.animationKeys()?
            .compactMap { probe.layer.animation(forKey: $0) }.first

        var total = duration
        if let animation = animation, animation.duration > 0 {
            total = animation.duration
        }

        var curve = ""
        if let spring = animation as? CASpringAnimation {
            let samples = Self.springSamples(spring, duration: total)
                .map { String(format: "%.4f", $0) }
            curve = ", samples: [\(samples.joined(separator: ","))]"
        } else if let function = animation?.timingFunction {
            curve = Self.bezierField(function)
        } else if animation == nil,
            let standard = UIView.AnimationCurve(rawValue: Int(rawCurve))
        {
            // No animation to read (e.g. the view is not in a window). The four
            // public curves map onto Core Animation's documented functions.
            let name: CAMediaTimingFunctionName
            switch standard {
            case .easeInOut: name = .easeInEaseOut
            case .easeIn: name = .easeIn
            case .easeOut: name = .easeOut
            case .linear: name = .linear
            @unknown default: name = .easeInEaseOut
            }
            curve = Self.bezierField(CAMediaTimingFunction(name: name))
        }

        let at = Int64((Date().timeIntervalSince1970 * 1000).rounded())
        return ", duration: \(Int((total * 1000).rounded())), at: \(at)" + curve
    }

    private static func bezierField(_ function: CAMediaTimingFunction) -> String {
        var p1: [Float] = [0, 0]
        var p2: [Float] = [0, 0]
        function.getControlPoint(at: 1, values: &p1)
        function.getControlPoint(at: 2, values: &p2)
        return String(
            format: ", bezier: [%.4f,%.4f,%.4f,%.4f]", p1[0], p1[1], p2[0], p2[1])
    }

    /// Progress (0 at the start, 1 at rest) of a spring at evenly spaced times
    /// across `duration`: the closed-form solution of the damped spring equation
    /// for the animation's own mass, stiffness, damping and initial velocity.
    private static func springSamples(
        _ spring: CASpringAnimation, duration: Double, count: Int = 30
    ) -> [Double] {
        let mass = Double(spring.mass)
        let stiffness = Double(spring.stiffness)
        let damping = Double(spring.damping)
        let velocity = Double(spring.initialVelocity)
        guard mass > 0, stiffness > 0, duration > 0 else { return [0, 1] }

        let omega = (stiffness / mass).squareRoot()
        let zeta = damping / (2 * (stiffness * mass).squareRoot())
        // Distance left to travel at time t, starting from 1.
        let remaining: (Double) -> Double
        if zeta < 1 {
            let damped = omega * (1 - zeta * zeta).squareRoot()
            let b = (zeta * omega - velocity) / damped
            remaining = { t in
                exp(-zeta * omega * t) * (cos(damped * t) + b * sin(damped * t))
            }
        } else if zeta == 1 {
            remaining = { t in exp(-omega * t) * (1 + (omega - velocity) * t) }
        } else {
            let root = (zeta * zeta - 1).squareRoot()
            let r1 = -omega * (zeta - root)
            let r2 = -omega * (zeta + root)
            let a = (-velocity - r2) / (r1 - r2)
            remaining = { t in a * exp(r1 * t) + (1 - a) * exp(r2 * t) }
        }

        var samples = (0..<count).map { 1 - remaining(duration * Double($0) / Double(count)) }
        samples[0] = 0
        samples.append(1)
        return samples
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        captureHomeIndicatorInset()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        captureHomeIndicatorInset()
        publishScreenCorners()
        publishFold()
    }

    /// Record the current home-indicator inset onto the web view so the native
    /// keyboard accessory can reserve it while a hardware keyboard docks the bar
    /// at the screen bottom. At that point every live safe area reads 0 (the bar
    /// covers the home indicator), so the accessory relies on this value taken
    /// while no keyboard is docked. Only positive readings are kept, so the last
    /// real inset (from launch or a rotation) survives the docked collapse.
    private func captureHomeIndicatorInset() {
        let bottom = view.safeAreaInsets.bottom
        guard bottom > 0 else { return }
        webView?.tasferHomeIndicatorInset = bottom
    }

    // MARK: - Screen corners → web

    /// Invisible view laid over the whole window with corners that match its
    /// container, so UIKit can say how round the window's own corners are.
    private lazy var cornerProbe: UIView = {
        let probe = UIView(frame: .zero)
        probe.isUserInteractionEnabled = false
        probe.isAccessibilityElement = false
        return probe
    }()

    /// The last script sent, so an unchanged layout pass sends nothing.
    private var lastScreenCornersScript: String?

    /// Tell the web app how round the window's corners are, as
    /// `--screen-corner-left` / `--screen-corner-right` on the root element. The
    /// docked sidebar rounds its panel to follow them. They change when an
    /// iPhone Duo is opened or closed and in Split View, so this runs on every
    /// layout pass. Before iOS 26 there is no way to ask, and the web keeps its
    /// own radius.
    private func publishScreenCorners() {
        guard #available(iOS 26.0, *), let webView = webView else { return }
        let probe = cornerProbe
        if probe.superview == nil {
            probe.cornerConfiguration = .corners(radius: .containerConcentric())
            view.addSubview(probe)
        }
        probe.frame = view.bounds
        let left = probe.effectiveRadius(corner: [.topLeft, .bottomLeft])
        let right = probe.effectiveRadius(corner: [.topRight, .bottomRight])
        let script = """
            document.documentElement.style.setProperty('--screen-corner-left', '\(Int(left.rounded()))px');
            document.documentElement.style.setProperty('--screen-corner-right', '\(Int(right.rounded()))px');
            """
        guard script != lastScreenCornersScript else { return }
        lastScreenCornersScript = script
        runNowAndOnLoad(script, in: webView)
    }

    /// Run a script for the page that is showing, and at the start of the next
    /// one: the first layout pass comes before the app has loaded.
    private func runNowAndOnLoad(_ script: String, in webView: WKWebView) {
        webView.evaluateJavaScript(script, completionHandler: nil)
        webView.configuration.userContentController.addUserScript(
            WKUserScript(
                source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    // MARK: - Fold → web

    /// The last script sent, so an unchanged layout pass sends nothing.
    private var lastFoldScript: String?

    /// Tell the web app where an open iPhone Duo folds, as `--fold-left` /
    /// `--fold-right` on the root element: the strip across the page, in points
    /// from its left edge, that text should stay out of. Both are removed when no
    /// fold runs from top to bottom of the window (closed, held upright, or any
    /// other device). `foldchange` is fired on the window after each change.
    private func publishFold() {
        // Reserved regions came with the iOS 27.1 SDK; an older Xcode builds the
        // app without them.
        #if canImport(UIKit, _version: 9127.2)
        guard #available(iOS 27.1, *), let webView = webView else { return }
        // The screen counts as undivided while it lies flat, so the inactive
        // regions are asked for too: the crease is there either way.
        let fold = view.reservedRegions(kind: .division, options: .includeInactive)
            .first { $0.frame.height > $0.frame.width }
        var script = """
            document.documentElement.style.removeProperty('--fold-left');
            document.documentElement.style.removeProperty('--fold-right');
            """
        if let fold = fold {
            let left = fold.frame.minX - fold.margins.left
            let right = fold.frame.maxX + fold.margins.right
            if left > 0, right < view.bounds.width {
                script = """
                    document.documentElement.style.setProperty('--fold-left', '\(left)px');
                    document.documentElement.style.setProperty('--fold-right', '\(right)px');
                    """
            }
        }
        script += "\nwindow.dispatchEvent(new Event('foldchange'));"
        guard script != lastFoldScript else { return }
        lastFoldScript = script
        runNowAndOnLoad(script, in: webView)
        #endif
    }

    override func capacitorDidLoad() {
        // Register custom plugins
        bridge?.registerPluginInstance(TasferBridgePlugin())
        bridge?.registerPluginInstance(SqliteBridgePlugin())
    }

    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        // Inject the IOSBridge script at document start
        let userContentController = configuration.userContentController

        // The native context menu uses UIEditMenuInteraction (iOS 16+). Only
        // expose `editor.showContextMenu` where it's backed by a real handler;
        // on iOS 15 the property stays undefined and the web host falls back to
        // its own popover (the bridge method is optional in TypeScript).
        let contextMenuJS: String
        if #available(iOS 16.0, *) {
            contextMenuJS = """
                ,
                        showContextMenu: function(req) {
                            return new Promise(function(resolve) {
                                var callbackId = 'ctx_' + (++callbackCounter) + '_' + Date.now();
                                window.__nativeContextMenuCallbacks.set(callbackId, function(response) {
                                    window.__nativeContextMenuCallbacks.delete(callbackId);
                                    resolve(response && response.id ? response.id : null);
                                });
                                window.webkit.messageHandlers.ContextMenu.postMessage({
                                    callbackId: callbackId,
                                    model: req.model,
                                    anchor: req.anchor
                                });
                            });
                        }
                """
        } else {
            contextMenuJS = ""
        }

        // Real system menus, alerts and the date picker (NativeUIBridge). Each
        // method is only exposed where it works, so the web app keeps its own
        // UI when one is missing: menus need iOS 17.4.
        let nativeMenuJS = NativeUIBridge.supportsMenus
            ? "showMenu: function(req) { return callNativeUI('showMenu', req).then(function(r) { return r && r.id ? r.id : null; }); },"
            : ""

        // System bottom sheets filled by the page (NativeUIBridge, "Sheet").
        // The page opens a blank window for the sheet after a round trip to
        // native, which is no longer "inside a tap" for WebKit, so windows
        // opened from script must be allowed.
        let nativeSheetJS: String
        if NativeUIBridge.supportsSheets {
            configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
            nativeSheetJS = """
                sheet: {
                            arm: function(req) { return callNativeUI('armSheet', req).then(function(r) { return !!(r && r.ok); }); },
                            present: function(req) { return callNativeUI('presentSheet', req).then(function(r) { return r && r.reason ? r.reason : 'failed'; }); },
                            update: function(req) { return callNativeUI('updateSheet', req).then(function() {}); },
                            dismiss: function(req) { return callNativeUI('dismissSheet', req).then(function() {}); }
                        },
                """
        } else {
            nativeSheetJS = ""
        }

        // Read the "Show Developer Tools" toggle from the app's Settings-bundle
        // (system Settings app) and inject it into the bridge so the web app can
        // surface its in-app developer toolbar without an env/build change.
        let devToolsEnabled = UserDefaults.standard.bool(forKey: "dev_tools_enabled")

        // Prefer the app-owned in-app choice, then the language iOS selected
        // for Tasfer. Same-session picker changes use the web session pin.
        // Interpolated into JS source, so restricted to tag characters.
        let rawLocaleTag = UserDefaults.standard.string(forKey: "tasfer_locale")
            ?? Bundle.main.preferredLocalizations.first
            ?? ""
        let initialLocaleTag =
            rawLocaleTag.range(of: "^[A-Za-z0-9-]{1,35}$", options: .regularExpression) != nil
            ? rawLocaleTag : ""

        let scriptSource = """
            (function() {
                // Callback registry for async storage responses
                window.__nativeStorageCallbacks = new Map();
                // Callback registry for native context-menu selections
                window.__nativeContextMenuCallbacks = new Map();
                let callbackCounter = 0;

                // Helper to call native storage and return a Promise.
                // `timeoutMs` is the JS-side guard; defaults to 30s when
                // omitted. Pass a LARGER value for actions backed by a native
                // operation with its own safety timeout (e.g. htmlToPdf) so the
                // native side reports its specific error first. Pass 0 to
                // DISABLE the guard for user-interactive actions (e.g.
                // shareFile presents a share sheet that the user may keep open
                // for any length of time while choosing a destination).
                function callStorage(action, params, timeoutMs) {
                    return new Promise((resolve, reject) => {
                        const callbackId = 'cb_' + (++callbackCounter) + '_' + Date.now();
                        const ms = timeoutMs === undefined ? 30000 : timeoutMs;

                        let timer = null;
                        if (ms > 0) {
                            timer = setTimeout(function() {
                                if (window.__nativeStorageCallbacks.has(callbackId)) {
                                    window.__nativeStorageCallbacks.delete(callbackId);
                                    reject(new Error('Native storage call timed out'));
                                }
                            }, ms);
                        }

                        window.__nativeStorageCallbacks.set(callbackId, function(response) {
                            if (timer) clearTimeout(timer);
                            window.__nativeStorageCallbacks.delete(callbackId);
                            if (response.error) {
                                reject(new Error(response.error));
                            } else {
                                resolve(response.result);
                            }
                        });

                        window.webkit.messageHandlers.Storage.postMessage({
                            action: action,
                            callbackId: callbackId,
                            ...params
                        });
                    });
                }

                // Helper to call native IOSBridge message handler and return a Promise
                function callNative(msg) {
                    return new Promise(function(resolve) {
                        window.webkit.messageHandlers.IOSBridge.postMessage(msg);
                        resolve();
                    });
                }

                // Callback registry for native menus, alerts and pickers.
                // No timeout: the person may leave any of them open.
                window.__nativeUICallbacks = new Map();
                function callNativeUI(action, req) {
                    return new Promise(function(resolve) {
                        var callbackId = 'ui_' + (++callbackCounter) + '_' + Date.now();
                        window.__nativeUICallbacks.set(callbackId, function(response) {
                            window.__nativeUICallbacks.delete(callbackId);
                            resolve(response);
                        });
                        window.webkit.messageHandlers.NativeUI.postMessage(
                            Object.assign({}, req, { action: action, callbackId: callbackId }));
                    });
                }

                window.TasferBridge = {
                    devToolsEnabled: \(devToolsEnabled),
                    ui: {
                        \(nativeMenuJS)
                        \(nativeSheetJS)
                        showAlert: function(req) {
                            return callNativeUI('showAlert', req).then(function(r) { return r && r.id ? r.id : null; });
                        },
                        pickDateTime: function(req) {
                            return callNativeUI('pickDateTime', req).then(function(r) { return r && r.value ? r.value : null; });
                        }
                    },
                    app: {
                        setLocale: function(tag) { return callNative({action: 'setLocale', locale: tag}); },
                        initialLocale: "\(initialLocaleTag)"
                    },
                    clipboard: {
                        copy: function(text) { return callNative({action: 'copy', text: text}); },
                        cut: function(text) { return callNative({action: 'cut', text: text}); },
                        paste: function() {
                            return callStorage('paste', {});
                        }
                    },
                    haptic: {
                        trigger: function(style) { return callNative({action: 'haptic', style: style}); }
                    },
                    editor: {
                        setColorScheme: function(scheme) {
                            // "Follow the system" must not pin the window to
                            // today's look, or the page never hears the system
                            // change. The app keeps its setting in localStorage.
                            var setting = null;
                            try { setting = window.localStorage.getItem('theme'); } catch (e) {}
                            if (!setting || setting === 'system') {
                                return callNative({action: 'theme-change', theme: 'system'});
                            }
                            return callNative({action: 'setColorScheme', colorScheme: scheme});
                        }\(contextMenuJS)
                    },
                    navigation: {
                        openUrl: function(url) { return callNative({action: 'open-url', url: url}); },
                        openPhotoLibrary: function() { return callNative({action: 'open-photo-library'}); },
                        openCamera: function() { return callNative({action: 'open-camera'}); }
                    },
                    files: {
                        shareFile: function(base64Data, fileName, mimeType) {
                            // No timeout (0): the share sheet is interactive and
                            // the user may take arbitrarily long to pick a
                            // destination in Files. The native completion
                            // handler resolves this when the sheet is dismissed.
                            return callStorage('shareFile', { data: base64Data, fileName: fileName, mimeType: mimeType }, 0);
                        },
                        htmlToPdf: function(html) {
                            // 35s JS guard > the native PdfRenderer's 30s safety
                            // timeout (see PdfRenderer.swift), so a slow render
                            // surfaces "PDF render timed out" rather than the
                            // generic "Native storage call timed out". Mirrors
                            // the Android bridge.
                            return callStorage('htmlToPdf', { html: html }, 35000);
                        }
                    },
                    storage: {
                        write: function(path, base64Data) { return callStorage('write', { path: path, data: base64Data }); },
                        read: function(path) { return callStorage('read', { path: path }); },
                        delete: function(path) { return callStorage('delete', { path: path }); },
                        list: function(path) { return callStorage('list', { path: path }); },
                        exists: function(path) { return callStorage('exists', { path: path }); },
                        getInfo: function() { return callStorage('getStorageInfo', {}); }
                    },
                    lifecycle: {
                        // Tell native the background-sync teardown finished so it
                        // can release the beginBackgroundTask window early.
                        endFlush: function() {
                            window.webkit.messageHandlers.Lifecycle.postMessage({ action: 'flushComplete' });
                        }
                    },
                    widget: {
                        // Save what is coming up for the home-screen and
                        // lock-screen widgets to draw from.
                        setAgenda: function(json) {
                            window.webkit.messageHandlers.Widget.postMessage({ action: 'setAgenda', json: json });
                            return Promise.resolve();
                        },
                        // The web app can now act on widget taps; native answers
                        // with 'tasfer:widget-action' window events.
                        ready: function() {
                            window.webkit.messageHandlers.Widget.postMessage({ action: 'ready' });
                        }
                    }
                };
            })();
            """
        let script = WKUserScript(
            source: scriptSource, injectionTime: .atDocumentStart, forMainFrameOnly: false)
        userContentController.addUserScript(script)

        // Add native message handlers
        let clipboardBridge = ClipboardBridge()
        let storageBridge = StorageBridge()
        let imagePickerCoordinator = ImagePickerCoordinator()
        let keyboardToolbarBridge = KeyboardToolbarBridge()
        let lifecycleBridge = LifecycleBridge()
        let nativeUIBridge = NativeUIBridge()
        let widgetBridge = WidgetBridge()
        clipboardBridge.imagePickerCoordinator = imagePickerCoordinator

        userContentController.add(clipboardBridge, name: "IOSBridge")
        userContentController.add(storageBridge, name: "Storage")
        userContentController.add(keyboardToolbarBridge, name: "KeyboardToolbar")
        userContentController.add(keyboardToolbarBridge, name: "KeyboardToolbarFocus")
        userContentController.add(keyboardToolbarBridge, name: "KeyboardCaretMoved")
        userContentController.add(lifecycleBridge, name: "Lifecycle")
        userContentController.add(nativeUIBridge, name: "NativeUI")
        userContentController.add(widgetBridge, name: "Widget")

        // Store references so they aren't deallocated
        self._clipboardBridge = clipboardBridge
        self._storageBridge = storageBridge
        self._imagePickerCoordinator = imagePickerCoordinator
        self._keyboardToolbarBridge = keyboardToolbarBridge
        self._lifecycleBridge = lifecycleBridge
        self._nativeUIBridge = nativeUIBridge
        self._widgetBridge = widgetBridge

        // Native context menu (iOS 16+). Registered only where the JS bridge
        // method above is exposed, so iOS 15 never posts to a missing handler.
        if #available(iOS 16.0, *) {
            let contextMenuBridge = ContextMenuBridge()
            userContentController.add(contextMenuBridge, name: "ContextMenu")
            self._contextMenuBridge = contextMenuBridge
        }

        // Create the web view — use our subclass to suppress the native input accessory bar
        // (the up/down/checkmark row) so only our custom MobileKeyboardToolbar is shown.
        let webView = NoAccessoryWebView(frame: frame, configuration: configuration)

        // Set WebView background to theme color to prevent white flash
        webView.isOpaque = false
        if let backgroundColor = UIColor(named: "Background") {
            webView.backgroundColor = backgroundColor
            webView.scrollView.backgroundColor = backgroundColor

            let backgroundColorHex = backgroundColor.toHex()
            let themeScript = """
                document.documentElement.style.backgroundColor = '\(backgroundColorHex)';
                if (document.body) {
                    document.body.style.backgroundColor = '\(backgroundColorHex)';
                } else {
                    document.addEventListener('DOMContentLoaded', function() {
                        document.body.style.backgroundColor = '\(backgroundColorHex)';
                    });
                }
                """
            webView.evaluateJavaScript(themeScript, completionHandler: nil)
        }

        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.showsVerticalScrollIndicator = false
        webView.scrollView.showsHorizontalScrollIndicator = false
        webView.scrollView.bounces = false

        // Wire up bridges to the web view
        clipboardBridge.webView = webView
        imagePickerCoordinator.webView = webView
        storageBridge.webView = webView
        storageBridge.presentingViewController = self
        keyboardToolbarBridge.webView = webView
        lifecycleBridge.webView = webView
        nativeUIBridge.webView = webView
        nativeUIBridge.presentingViewController = self
        widgetBridge.webView = webView
        if #available(iOS 16.0, *) {
            (self._contextMenuBridge as? ContextMenuBridge)?.webView = webView
        }

        // Set presenting view controller for image picker
        imagePickerCoordinator.presentingViewController = self

        // Allow Safari Web Inspector when developer tools are enabled (always in
        // DEBUG builds; in release only when the Settings toggle is on).
        if #available(iOS 16.4, *) {
            #if DEBUG
                webView.isInspectable = true
            #else
                webView.isInspectable = devToolsEnabled
            #endif
        }

        return webView
    }

    // MARK: - Strong references to bridges
    private var _clipboardBridge: ClipboardBridge?
    private var _storageBridge: StorageBridge?
    private var _imagePickerCoordinator: ImagePickerCoordinator?
    private var _keyboardToolbarBridge: KeyboardToolbarBridge?
    private var _lifecycleBridge: LifecycleBridge?
    private var _nativeUIBridge: NativeUIBridge?
    private var _widgetBridge: WidgetBridge?
    // Type-erased so the property declaration doesn't reference the
    // iOS 16-only ContextMenuBridge type on a class that also runs on iOS 15.
    private var _contextMenuBridge: AnyObject?
}

private extension UIColor {
    func toHex() -> String {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        getRed(&r, green: &g, blue: &b, alpha: &a)
        return String(format: "#%02X%02X%02X", Int(r * 255), Int(g * 255), Int(b * 255))
    }
}
