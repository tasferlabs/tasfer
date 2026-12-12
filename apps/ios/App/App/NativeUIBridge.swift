import UIKit
import WebKit

/// Real system controls for the web app: pull-down menus, alerts and the
/// date/time picker.
///
/// The web side (see `apps/web/src/native/nativeUi.ts`) posts a plain JSON
/// request and gets one answer back through `window.__nativeUICallbacks`. All
/// text shown here arrives already translated from the web app; this file
/// holds no user-facing strings.
///
/// Requests (`action`):
/// - `showMenu`      → `{ id: String | null }`
/// - `showAlert`     → `{ id: String | null }`
/// - `pickDateTime`  → `{ value: { year, month, day, hour, minute } | null }`
/// - `armSheet`, `presentSheet`, `updateSheet`, `dismissSheet`: a system
///   bottom sheet whose content the page draws; see "Sheet" below.
final class NativeUIBridge: NSObject, WKScriptMessageHandler,
    UIAdaptivePresentationControllerDelegate
{
    weak var webView: WKWebView?
    weak var presentingViewController: UIViewController?

    /// The clear cover holding the button the open menu hangs from; removed
    /// when the menu closes.
    private var menuAnchor: UIView?
    /// Callback of the open menu, nil once answered.
    private var pendingMenuCallback: String?
    /// Callback of the open date picker, nil once answered.
    private var pendingPickerCallback: String?
    /// The open date picker, so a second request can take its place.
    private weak var pickerSheet: UIViewController?

    /// Options of a sheet the page is about to open a window for.
    private var armedSheet: [String: Any]?
    /// The sheet that is being filled or is on screen. One at a time.
    private var sheetHost: WebSheetController?
    /// Callback of `presentSheet`, answered when the sheet is gone.
    private var pendingSheetCallback: String?
    /// Stands in front of Capacitor's own window delegate; the web view only
    /// holds it weakly.
    private var windowDelegate: SheetWindowDelegate?

    /// Menus need `UIButton.performPrimaryAction()`, which is iOS 17.4+.
    static var supportsMenus: Bool {
        if #available(iOS 17.4, *) { return true }
        return false
    }

    /// Content-height sheets need custom detents, which are iOS 16+.
    static var supportsSheets: Bool {
        if #available(iOS 16.0, *) { return true }
        return false
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard let body = message.body as? [String: Any],
            let action = body["action"] as? String,
            let callbackId = body["callbackId"] as? String
        else { return }

        switch action {
        case "showMenu":
            if #available(iOS 17.4, *) {
                showMenu(body, callbackId: callbackId)
            } else {
                resolve(callbackId, ["id": NSNull()])
            }
        case "showAlert":
            showAlert(body, callbackId: callbackId)
        case "pickDateTime":
            pickDateTime(body, callbackId: callbackId)
        case "armSheet":
            armSheet(body, callbackId: callbackId)
        case "presentSheet":
            presentSheet(body, callbackId: callbackId)
        case "updateSheet":
            if let host = sheetHost, host.token == body["token"] as? String {
                host.apply(body)
            }
            resolve(callbackId, ["ok": true])
        case "dismissSheet":
            // Only the opening that is named: a late call from an earlier
            // one must not take down the next.
            let token = body["token"] as? String
            if armedSheet?["token"] as? String == token { armedSheet = nil }
            if sheetHost?.token == token { closeSheet() }
            resolve(callbackId, ["ok": true])
        default:
            resolve(callbackId, ["id": NSNull()])
        }
    }

    // MARK: - Menu

    /// Show a `UIMenu` hanging from the anchor rectangle.
    ///
    /// UIKit only opens a pull-down menu from a control, so a clear button is
    /// laid over the anchor for as long as the menu is up and asked to run its
    /// primary action, which is "show the menu".
    @available(iOS 17.4, *)
    private func showMenu(_ body: [String: Any], callbackId: String) {
        guard let webView = webView,
            let model = body["model"] as? [[String: Any]],
            let anchor = body["anchor"] as? [String: Any]
        else {
            resolve(callbackId, ["id": NSNull()])
            return
        }

        // A new menu replaces one that is still open.
        finishMenu(with: nil)
        pendingMenuCallback = callbackId

        // Viewport CSS pixels are web view points: the page is never zoomed.
        var frame = CGRect(
            x: number(anchor["x"]), y: number(anchor["y"]),
            width: max(1, number(anchor["width"])),
            height: max(1, number(anchor["height"])))
        frame = frame.intersection(webView.bounds).isNull
            ? CGRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 1, height: 1)
            : frame.intersection(webView.bounds)

        // The tap that closes a menu must not also land on the page under it.
        let shield = UIView(frame: webView.bounds)
        shield.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        shield.backgroundColor = .clear
        shield.isAccessibilityElement = false

        let button = MenuAnchorButton(frame: frame)
        button.backgroundColor = .clear
        button.isAccessibilityElement = false
        button.menu = UIMenu(title: "", children: menuElements(model))
        button.showsMenuAsPrimaryAction = true
        // Keep the order the app gave, also when the menu opens upwards.
        button.preferredMenuElementOrder = .fixed
        button.onMenuEnd = { [weak self] in
            // One turn later, so a tapped row answers first.
            DispatchQueue.main.async { self?.finishMenu(with: nil) }
        }
        shield.addSubview(button)
        webView.addSubview(shield)
        menuAnchor = shield
        button.layoutIfNeeded()
        button.performPrimaryAction()
    }

    private func finishMenu(with id: String?) {
        menuAnchor?.removeFromSuperview()
        menuAnchor = nil
        guard let callbackId = pendingMenuCallback else { return }
        pendingMenuCallback = nil
        resolve(callbackId, ["id": id ?? NSNull()])
    }

    @available(iOS 17.4, *)
    private func menuElements(_ items: [[String: Any]]) -> [UIMenuElement] {
        items.compactMap { item -> UIMenuElement? in
            let type = item["type"] as? String ?? "action"
            let title = item["title"] as? String ?? ""
            let children = item["children"] as? [[String: Any]] ?? []

            switch type {
            case "group":
                let layout = item["layout"] as? String ?? "section"
                var options: UIMenu.Options = [.displayInline]
                if layout == "palette" { options.insert(.displayAsPalette) }
                let menu = UIMenu(
                    title: title, options: options, children: menuElements(children))
                if layout == "row" {
                    // Up to three tiles show icon and label; more show icons.
                    menu.preferredElementSize = children.count <= 3 ? .medium : .small
                }
                return menu

            case "submenu":
                let menu = UIMenu(
                    title: title, image: image(for: item), children: menuElements(children))
                if let subtitle = item["subtitle"] as? String, !subtitle.isEmpty {
                    menu.subtitle = subtitle
                }
                return menu

            default:
                guard let id = item["id"] as? String else { return nil }
                var attributes: UIMenuElement.Attributes = []
                if item["enabled"] as? Bool == false { attributes.insert(.disabled) }
                if item["destructive"] as? Bool == true { attributes.insert(.destructive) }
                let action = UIAction(
                    title: title,
                    image: image(for: item),
                    attributes: attributes,
                    state: item["checked"] as? Bool == true ? .on : .off
                ) { [weak self] _ in
                    self?.finishMenu(with: id)
                }
                if let subtitle = item["subtitle"] as? String, !subtitle.isEmpty {
                    action.subtitle = subtitle
                }
                return action
            }
        }
    }

    /// A colour swatch when the item names a colour, else its SF Symbol.
    private func image(for item: [String: Any]) -> UIImage? {
        if let hex = item["color"] as? String, let color = UIColor(hex: hex) {
            return UIImage(systemName: "circle.fill")?
                .withTintColor(color, renderingMode: .alwaysOriginal)
        }
        guard let name = item["icon"] as? String else { return nil }
        return UIImage(systemName: name)
    }

    // MARK: - Alert

    private func showAlert(_ body: [String: Any], callbackId: String) {
        guard let presenter = topPresenter(),
            let buttons = body["buttons"] as? [[String: Any]], !buttons.isEmpty
        else {
            resolve(callbackId, ["id": NSNull()])
            return
        }

        let title = body["title"] as? String
        let message = body["message"] as? String
        let alert = UIAlertController(
            title: title?.isEmpty == false ? title : nil,
            message: message?.isEmpty == false ? message : nil,
            preferredStyle: .alert)

        for button in buttons {
            guard let id = button["id"] as? String else { continue }
            let style: UIAlertAction.Style
            switch button["role"] as? String {
            case "cancel": style = .cancel
            case "destructive": style = .destructive
            default: style = .default
            }
            let action = UIAlertAction(title: button["title"] as? String, style: style) {
                [weak self] _ in
                self?.resolve(callbackId, ["id": id])
            }
            alert.addAction(action)
            if button["preferred"] as? Bool == true {
                alert.preferredAction = action
            }
        }
        // The app's green on the buttons, not system blue.
        if let brand = UIColor(named: "Primary") { alert.view.tintColor = brand }
        presenter.present(alert, animated: true)
    }

    // MARK: - Date and time

    private func pickDateTime(_ body: [String: Any], callbackId: String) {
        guard let presenter = topPresenter() else {
            resolve(callbackId, ["value": NSNull()])
            return
        }
        // One picker at a time: a new request closes the open one first.
        if let pending = pendingPickerCallback {
            pendingPickerCallback = nil
            resolve(pending, ["value": NSNull()])
        }
        if let open = pickerSheet, open.presentingViewController != nil {
            pickerSheet = nil
            open.dismiss(animated: false) { [weak self] in
                self?.pickDateTime(body, callbackId: callbackId)
            }
            return
        }
        pendingPickerCallback = callbackId

        let sheet = DatePickerSheet(request: body) { [weak self] value in
            guard let self = self, self.pendingPickerCallback == callbackId else { return }
            self.pendingPickerCallback = nil
            self.resolve(callbackId, ["value": value ?? NSNull()])
        }
        let nav = UINavigationController(rootViewController: sheet)
        if let brand = UIColor(named: "Primary") { nav.view.tintColor = brand }
        nav.modalPresentationStyle = .pageSheet
        if let controller = nav.sheetPresentationController {
            if #available(iOS 16.0, *) {
                controller.detents = [
                    .custom { [weak sheet] context in
                        min(sheet?.fittingHeight ?? 420, context.maximumDetentValue)
                    }
                ]
            } else {
                controller.detents = [.medium(), .large()]
            }
            controller.prefersGrabberVisible = true
        }
        nav.presentationController?.delegate = self
        pickerSheet = nav
        presenter.present(nav, animated: true)
    }

    /// Swiped away: same as Cancel.
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard let pending = pendingPickerCallback else { return }
        pendingPickerCallback = nil
        resolve(pending, ["value": NSNull()])
    }

    // MARK: - Sheet

    // A real `UISheetPresentationController` whose inside is drawn by the web
    // app. The page cannot move its own elements into another view, so it
    // opens a blank window instead (`window.open("")`). WebKit asks the UI
    // delegate for a web view to back that window; the one handed over here
    // sits inside the sheet. Both windows live in the same web process, so the
    // page writes straight into the new document: same React tree, same
    // state, no second copy of the app.
    //
    // Order of calls from the page:
    //   armSheet     → `{ ok }`      the next `window.open` is a sheet
    //   window.open  → (not a message) the sheet's web view is made, off screen
    //   presentSheet → `{ reason }`  shown now; answered when it is gone:
    //                                "user" (swiped away), "closed" (the page
    //                                asked) or "failed"
    //   updateSheet  → `{ ok }`      new height or lock while it is up
    //   dismissSheet → `{ ok }`      slide it away, or drop an unused arm
    //
    // Every call carries the same `token`, a name the page gives one opening.

    private func armSheet(_ body: [String: Any], callbackId: String) {
        // One sheet at a time; a second one stays a web drawer.
        guard let webView = webView, sheetHost == nil, topPresenter() != nil else {
            resolve(callbackId, ["ok": false])
            return
        }
        if windowDelegate == nil || webView.uiDelegate !== windowDelegate {
            let delegate = SheetWindowDelegate(original: webView.uiDelegate)
            delegate.makeSheetWebView = { [weak self] configuration in
                self?.makeSheetWebView(configuration)
            }
            windowDelegate = delegate
            webView.uiDelegate = delegate
        }
        armedSheet = body
        resolve(callbackId, ["ok": true])
    }

    /// The web view behind the window the page just opened, or nil when that
    /// window is not a sheet (then Capacitor handles it as before).
    private func makeSheetWebView(_ configuration: WKWebViewConfiguration) -> WKWebView? {
        guard let options = armedSheet, sheetHost == nil, let webView = webView else {
            return nil
        }
        armedSheet = nil
        // Sized like the page from the start, so the content can be measured
        // before the sheet is on screen.
        let host = WebSheetController(
            configuration: configuration, size: webView.bounds.size, options: options)
        host.onCloseRequest = { [weak self, weak host] in
            guard let self = self, self.sheetHost === host else { return }
            self.closeSheet()
        }
        host.onGone = { [weak self, weak host] byUser in
            guard let self = self, self.sheetHost === host else { return }
            self.finishSheet(reason: byUser ? "user" : "closed")
        }
        sheetHost = host
        return host.webView
    }

    private func presentSheet(_ body: [String: Any], callbackId: String) {
        guard let host = sheetHost, host.token == body["token"] as? String,
            host.presentingViewController == nil,
            pendingSheetCallback == nil, let presenter = topPresenter()
        else {
            resolve(callbackId, ["reason": "failed"])
            return
        }
        host.apply(body)
        pendingSheetCallback = callbackId
        presenter.present(host, animated: true)
    }

    /// Slide the sheet away, or drop one that was never shown.
    private func closeSheet() {
        guard let host = sheetHost else { return }
        if let presenter = host.presentingViewController {
            presenter.dismiss(animated: true) { [weak self, weak host] in
                guard let self = self, self.sheetHost === host else { return }
                self.finishSheet(reason: "closed")
            }
        } else {
            finishSheet(reason: "closed")
        }
    }

    private func finishSheet(reason: String) {
        sheetHost = nil
        guard let callbackId = pendingSheetCallback else { return }
        pendingSheetCallback = nil
        resolve(callbackId, ["reason": reason])
    }

    // MARK: - Helpers

    private func topPresenter() -> UIViewController? {
        var top = presentingViewController
        while let next = top?.presentedViewController, !next.isBeingDismissed {
            top = next
        }
        return top
    }

    private func resolve(_ callbackId: String, _ payload: [String: Any]) {
        // The id comes from the page; only our own counter format is accepted
        // because it is placed inside a script.
        guard callbackId.range(of: "^[A-Za-z0-9_]{1,64}$", options: .regularExpression) != nil,
            let data = try? JSONSerialization.data(withJSONObject: payload),
            let json = String(data: data, encoding: .utf8)
        else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(
                "window.__nativeUICallbacks && window.__nativeUICallbacks.get('\(callbackId)') && window.__nativeUICallbacks.get('\(callbackId)')(\(json))",
                completionHandler: nil)
        }
    }

    private func number(_ value: Any?) -> CGFloat {
        if let n = value as? NSNumber { return CGFloat(truncating: n) }
        return 0
    }
}

/// The clear button a menu hangs from. It reports when its menu goes away,
/// whether or not a row was picked.
@available(iOS 17.4, *)
private final class MenuAnchorButton: UIButton {
    var onMenuEnd: (() -> Void)?

    /// Never the target of a touch: the menu is opened from code, and a tap
    /// here while it closes must not open it again.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { false }

    override func contextMenuInteraction(
        _ interaction: UIContextMenuInteraction,
        willEndFor configuration: UIContextMenuConfiguration,
        animator: UIContextMenuInteractionAnimating?
    ) {
        super.contextMenuInteraction(interaction, willEndFor: configuration, animator: animator)
        let done = onMenuEnd
        if let animator = animator {
            animator.addCompletion { done?() }
        } else {
            done?()
        }
    }
}

/// A `UIDatePicker` in a sheet with Cancel and Done.
///
/// Dates cross the bridge as wall-clock parts (year, month, day, hour,
/// minute), so the picker runs in UTC and never shifts them: the web app owns
/// time zones.
private final class DatePickerSheet: UIViewController {
    private let picker = UIDatePicker()
    private let mode: String
    private let onFinish: ([String: Int]?) -> Void
    private var calendar = Calendar(identifier: .gregorian)
    private var finished = false

    init(request: [String: Any], onFinish: @escaping ([String: Int]?) -> Void) {
        self.mode = request["mode"] as? String ?? "date"
        self.onFinish = onFinish
        super.init(nibName: nil, bundle: nil)

        var locale = Locale(identifier: request["locale"] as? String ?? Locale.current.identifier)
        if #available(iOS 16.0, *), let cycle = request["hourCycle"] as? String {
            var parts = Locale.Components(locale: locale)
            parts.hourCycle = cycle == "h12" ? .oneToTwelve : .zeroToTwentyThree
            locale = Locale(components: parts)
        }
        if let name = request["calendar"] as? String,
            let identifier = DatePickerSheet.calendars[name]
        {
            calendar = Calendar(identifier: identifier)
        }
        calendar.locale = locale
        calendar.timeZone = TimeZone(identifier: "UTC")!
        if let first = request["firstWeekday"] as? Int, (0...6).contains(first) {
            calendar.firstWeekday = first + 1
        }

        picker.locale = locale
        picker.calendar = calendar
        picker.timeZone = calendar.timeZone
        switch mode {
        case "time":
            picker.datePickerMode = .time
            picker.preferredDatePickerStyle = .wheels
        case "datetime":
            picker.datePickerMode = .dateAndTime
            picker.preferredDatePickerStyle = .inline
        default:
            picker.datePickerMode = .date
            picker.preferredDatePickerStyle = .inline
        }
        if let min = date(from: request["min"]) { picker.minimumDate = min }
        if let max = date(from: request["max"]) { picker.maximumDate = max }
        if let value = date(from: request["value"]) { picker.date = value }
        // The app's green, unless the caller names another colour.
        if let hex = request["tint"] as? String, let tint = UIColor(hex: hex) {
            picker.tintColor = tint
        } else if let brand = UIColor(named: "Primary") {
            picker.tintColor = brand
        }
        if Locale.characterDirection(forLanguage: locale.identifier) == .rightToLeft {
            picker.semanticContentAttribute = .forceRightToLeft
        }

        title = request["title"] as? String
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            title: request["cancelTitle"] as? String, style: .plain,
            target: self, action: #selector(cancel))
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            title: request["doneTitle"] as? String, style: .done,
            target: self, action: #selector(done))
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    private static let calendars: [String: Calendar.Identifier] = [
        "gregory": .gregorian,
        "islamic": .islamic,
        "islamic-umalqura": .islamicUmmAlQura,
        "islamic-civil": .islamicCivil,
        "persian": .persian,
    ]

    /// Height the sheet needs to show the picker under its bar. Before the
    /// first layout, a guess.
    private(set) var fittingHeight: CGFloat = 420

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard picker.frame.height > 0 else { return }
        let needed = (picker.frame.minY + contentBottom() + 16).rounded(.up)
        guard abs(needed - fittingHeight) > 0.5 else { return }
        fittingHeight = needed
        if #available(iOS 16.0, *),
            let sheet = navigationController?.sheetPresentationController
        {
            sheet.animateChanges { sheet.invalidateDetents() }
        }
    }

    /// Where the picker's last line of content ends, in its own coordinates.
    ///
    /// An inline picker asks for more room than it draws in (about 120 points
    /// of blank below the time row), so its frame is no measure. The labels
    /// and buttons inside it are; if none are found, the frame is used.
    private func contentBottom() -> CGFloat {
        var bottom: CGFloat = 0
        func visit(_ view: UIView) {
            guard !view.isHidden, view.alpha > 0.01 else { return }
            if view is UILabel || view is UIButton {
                let frame = view.convert(view.bounds, to: picker)
                if frame.height > 0 { bottom = max(bottom, frame.maxY) }
            }
            view.subviews.forEach(visit)
        }
        picker.subviews.forEach(visit)
        return bottom > 0 ? min(bottom, picker.bounds.height) : picker.bounds.height
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        picker.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(picker)
        let guide = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            picker.topAnchor.constraint(equalTo: guide.topAnchor, constant: 8),
            picker.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 16),
            picker.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -16),
        ])
    }

    @objc private func cancel() {
        finish(nil)
        dismiss(animated: true)
    }

    @objc private func done() {
        let parts = calendar.dateComponents(
            [.year, .month, .day, .hour, .minute], from: picker.date)
        finish([
            "year": parts.year ?? 0, "month": parts.month ?? 0, "day": parts.day ?? 0,
            "hour": parts.hour ?? 0, "minute": parts.minute ?? 0,
        ])
        dismiss(animated: true)
    }

    private func finish(_ value: [String: Int]?) {
        guard !finished else { return }
        finished = true
        onFinish(value)
    }

    private func date(from value: Any?) -> Date? {
        guard let parts = value as? [String: Any] else { return nil }
        func int(_ key: String) -> Int? { (parts[key] as? NSNumber)?.intValue }
        // Parts are always Gregorian, whatever calendar the picker shows.
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = calendar.timeZone
        let now = gregorian.dateComponents([.year, .month, .day], from: Date())
        var components = DateComponents()
        components.year = int("year") ?? now.year
        components.month = int("month") ?? now.month
        components.day = int("day") ?? now.day
        components.hour = int("hour") ?? 0
        components.minute = int("minute") ?? 0
        return gregorian.date(from: components)
    }
}

/// Hands the sheet's web view to a `window.open` the page armed, and passes
/// every other UI-delegate call on to the delegate that was there before
/// (Capacitor's), so nothing else changes.
private final class SheetWindowDelegate: NSObject, WKUIDelegate {
    private weak var original: WKUIDelegate?
    var makeSheetWebView: ((WKWebViewConfiguration) -> WKWebView?)?

    init(original: WKUIDelegate?) {
        self.original = original
        super.init()
    }

    // WebKit asks once, when the delegate is set, which calls it answers.
    override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || (original?.responds(to: aSelector) ?? false)
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        if let original = original, original.responds(to: aSelector) { return original }
        return super.forwardingTarget(for: aSelector)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let sheet = makeSheetWebView?(configuration) { return sheet }
        return original?.webView?(
            webView, createWebViewWith: configuration, for: navigationAction,
            windowFeatures: windowFeatures)
    }
}

/// A system sheet with one web view filling it. The page draws the content;
/// the grabber, the detents, the drag and the dimming are UIKit's.
private final class WebSheetController: UIViewController, WKUIDelegate,
    UIAdaptivePresentationControllerDelegate
{
    let webView: WKWebView
    /// The page called `window.close()` on the sheet's window.
    var onCloseRequest: (() -> Void)?
    /// The sheet left the screen; true when the person swiped it away.
    var onGone: ((Bool) -> Void)?

    /// The page's name for this opening.
    let token: String?
    /// Full height (an editor, a long list) instead of as tall as the content.
    private let tall: Bool
    /// Height of the content in points, without the home-indicator inset.
    private var contentHeight: CGFloat = 320
    /// The page's panel colour, behind the web view.
    private var background: UIColor?

    init(configuration: WKWebViewConfiguration, size: CGSize, options: [String: Any]) {
        // WebKit requires the configuration it passed in, unchanged.
        webView = WKWebView(frame: CGRect(origin: .zero, size: size), configuration: configuration)
        token = options["token"] as? String
        tall = options["tall"] as? Bool == true
        super.init(nibName: nil, bundle: nil)

        // Clear, so the sheet's own background shows until the page paints.
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.backgroundColor = .clear
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.scrollView.showsVerticalScrollIndicator = false
        webView.scrollView.showsHorizontalScrollIndicator = false
        webView.uiDelegate = self

        modalPresentationStyle = .pageSheet
        if let sheet = sheetPresentationController {
            if tall {
                sheet.detents = [.large()]
            } else if #available(iOS 16.0, *) {
                sheet.detents = [
                    .custom { [weak self] context in
                        min(self?.contentHeight ?? 320, context.maximumDetentValue)
                    }
                ]
            } else {
                sheet.detents = [.medium()]
            }
            sheet.prefersGrabberVisible = options["grabber"] as? Bool ?? true
        }
        presentationController?.delegate = self
        apply(options)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = background ?? UIColor(named: "Background") ?? .systemBackground
        // Edge to edge, under the home indicator too: the page pays that
        // inset itself, as it does in the main web view.
        webView.frame = view.bounds
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(webView)
    }

    /// Take whichever of `height`, `locked`, `background` and `cornerRadius`
    /// the request carries.
    func apply(_ options: [String: Any]) {
        if let locked = options["locked"] as? Bool {
            // Work is running: a swipe must not hide it.
            isModalInPresentation = locked
        }
        if let hex = options["background"] as? String, let color = UIColor(hex: hex) {
            background = color
            if isViewLoaded { view.backgroundColor = color }
        }
        if let radius = options["cornerRadius"] as? NSNumber, radius.doubleValue > 0 {
            sheetPresentationController?.preferredCornerRadius = CGFloat(truncating: radius)
        }
        if let height = options["height"] as? NSNumber, height.doubleValue > 0 {
            let needed = CGFloat(truncating: height).rounded(.up)
            guard abs(needed - contentHeight) > 0.5 else { return }
            contentHeight = needed
            if #available(iOS 16.0, *), !tall, let sheet = sheetPresentationController {
                if presentingViewController != nil {
                    sheet.animateChanges { sheet.invalidateDetents() }
                } else {
                    sheet.invalidateDetents()
                }
            }
        }
    }

    func webViewDidClose(_ webView: WKWebView) {
        onCloseRequest?()
    }

    /// Swiped away.
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        onGone?(true)
    }
}

private extension UIColor {
    /// `#RGB` or `#RRGGBB`; anything else is nil.
    convenience init?(hex: String) {
        var text = hex.trimmingCharacters(in: .whitespaces)
        guard text.hasPrefix("#") else { return nil }
        text.removeFirst()
        if text.count == 3 { text = text.map { "\($0)\($0)" }.joined() }
        guard text.count == 6, let value = UInt32(text, radix: 16) else { return nil }
        self.init(
            red: CGFloat((value >> 16) & 0xFF) / 255,
            green: CGFloat((value >> 8) & 0xFF) / 255,
            blue: CGFloat(value & 0xFF) / 255,
            alpha: 1)
    }
}
