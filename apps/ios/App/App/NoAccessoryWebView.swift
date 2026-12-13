import UIKit
import WebKit
import ObjectiveC

// ===========================================================================
// Native keyboard accessory toolbar
// ===========================================================================
// On iOS the formatting toolbar is a native `inputAccessoryView` glued to the
// keyboard by UIKit, instead of the in-webview React MobileKeyboardToolbar
// (which Android and the web still use). UIKit shows/hides it perfectly in sync
// with the keyboard — no JS timing — which is why it is reliable where the
// web-positioned bar was not.
//
// All of this lives in this single file (rather than new files) because the
// Xcode project references sources explicitly in project.pbxproj; keeping the
// new types here avoids touching that file. Swift has no per-file privacy, so
// `KeyboardAccessoryView` / `KeyboardToolbarBridge` are usable from
// TasferViewController.swift.
//
// Data flow:
//   • web → native: `window.webkit.messageHandlers.KeyboardToolbar.postMessage`
//     sends the standard MobileToolbarModel used by Android.
//   • native → web: button taps call `window.__tasferKeyboardAction(action)`
//     with the same action object emitted by the React toolbar.

// MARK: - WKWebView ↔ accessory association

private var tasferAccessoryKey: UInt8 = 0
private var tasferAccessoryEnabledKey: UInt8 = 0
private var tasferHomeIndicatorInsetKey: UInt8 = 0

extension WKWebView {
    /// The device's home-indicator bottom inset, captured by the hosting view
    /// controller while no keyboard is docked (see
    /// `TasferViewController.captureHomeIndicatorInset`).
    ///
    /// The accessory can't read this from any live safe area: once a hardware
    /// keyboard docks the bar over the home indicator, both the app window and
    /// the accessory's own `safeAreaInsets.bottom` collapse to 0 (the bar now
    /// occupies that region). This cached value is the only reliable source of
    /// the gap the docked bar must reserve.
    var tasferHomeIndicatorInset: CGFloat {
        get {
            (objc_getAssociatedObject(self, &tasferHomeIndicatorInsetKey) as? NSNumber)
                .map { CGFloat($0.doubleValue) } ?? 0
        }
        set {
            objc_setAssociatedObject(
                self, &tasferHomeIndicatorInsetKey, NSNumber(value: Double(newValue)),
                .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        }
    }

    /// Lazily-created native keyboard toolbar bound to this web view. Both the
    /// swizzled `inputAccessoryView` getter and the bridge resolve the same
    /// instance through this associated object.
    var tasferKeyboardAccessory: KeyboardAccessoryView {
        if let existing = objc_getAssociatedObject(self, &tasferAccessoryKey)
            as? KeyboardAccessoryView
        {
            return existing
        }
        let view = KeyboardAccessoryView(webView: self)
        objc_setAssociatedObject(
            self, &tasferAccessoryKey, view, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        return view
    }

    /// Whether the custom keyboard accessory should be attached to the current
    /// first responder. The web app sets this true only while the canvas
    /// editor's input surface is focused; every other field (find bar, dialogs,
    /// settings) leaves it false and gets the plain keyboard. Defaults to false.
    var tasferAccessoryEnabled: Bool {
        (objc_getAssociatedObject(self, &tasferAccessoryEnabledKey) as? NSNumber)?
            .boolValue ?? false
    }

    /// Update the accessory-enabled flag and, when it changes, ask UIKit to
    /// re-query `inputAccessoryView` so the bar attaches/detaches immediately.
    /// The first `inputAccessoryView` request can race ahead of the web app's
    /// focus message, so reloading here is what makes the toggle reliable.
    func setTasferAccessoryEnabled(_ enabled: Bool) {
        guard tasferAccessoryEnabled != enabled else { return }
        objc_setAssociatedObject(
            self, &tasferAccessoryEnabledKey, NSNumber(value: enabled),
            .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        tasferContentView?.reloadInputViews()
    }

    /// The private `WKContentView` that is the real first responder for web text
    /// input. `reloadInputViews()` only takes effect on the first responder, so
    /// the accessory toggle targets this view rather than the `WKWebView`.
    fileprivate var tasferContentView: UIView? {
        func find(_ view: UIView) -> UIView? {
            if String(describing: type(of: view)) == "WKContentView" { return view }
            for sub in view.subviews {
                if let match = find(sub) { return match }
            }
            return nil
        }
        return find(scrollView)
    }

    /// Tell the keyboard the caret moved, so it re-reads the text around it and
    /// refreshes the suggestion bar (e.g. offers corrections for the word the
    /// caret now touches). WebKit only does this for caret moves made by a
    /// finger inside the field; the canvas editor moves the caret with
    /// JavaScript, which a web page cannot signal to the keyboard itself.
    ///
    /// Both the selection and text notifications are sent: the selection pair
    /// alone may let the keyboard keep its cached context, while the text pair
    /// makes it re-read. The web app calls this for caret moves with no content
    /// change and after Backspace/Delete (which the editor applies itself), never
    /// while typing, so no in-flight autocorrect session is disturbed.
    func tasferNotifyKeyboardCaretMoved() {
        guard let contentView = tasferContentView, contentView.isFirstResponder,
            let input = contentView as? UITextInput,
            let delegate = input.inputDelegate
        else { return }
        delegate.textWillChange(input)
        delegate.selectionWillChange(input)
        delegate.selectionDidChange(input)
        delegate.textDidChange(input)
    }
}

extension UIView {
    /// Walk up the view hierarchy to the enclosing `WKWebView`. The actual first
    /// responder is a private `WKContentView` nested inside `WKWebView.scrollView`.
    func tasferEnclosingWebView() -> WKWebView? {
        var current: UIView? = self
        while let view = current {
            if let webView = view as? WKWebView { return webView }
            current = view.superview
        }
        return nil
    }
}

// MARK: - WKWebView subclass + swizzle

/// WKWebView subclass that replaces the default iOS input accessory bar (the
/// up/down/Done shortcuts row) with our custom `KeyboardAccessoryView`.
///
/// Overriding `inputAccessoryView` on WKWebView is not enough — the first
/// responder is an internal `WKContentView`, so we swizzle its
/// `inputAccessoryView` getter at load time.
class NoAccessoryWebView: WKWebView {

    override var inputAccessoryView: UIView? { nil }

    private static let swizzleOnce: Void = {
        guard let wkContentViewClass = NSClassFromString("WKContentView") else { return }
        let original = class_getInstanceMethod(
            wkContentViewClass, #selector(getter: UIResponder.inputAccessoryView))
        let replacement = class_getInstanceMethod(
            NoAccessoryWebView.self, #selector(tasferAccessoryView))
        if let original = original, let replacement = replacement {
            method_exchangeImplementations(original, replacement)
        }
    }()

    override func didMoveToWindow() {
        super.didMoveToWindow()
        _ = NoAccessoryWebView.swizzleOnce
    }

    /// Swizzled onto `WKContentView.inputAccessoryView` — at call time `self` is
    /// the `WKContentView`, not this subclass. Return the accessory only while
    /// the canvas editor surface is focused; every other input (find bar,
    /// dialogs, settings fields) returns nil and keeps the plain keyboard. The
    /// web app sets `tasferAccessoryEnabled` on focus and calls
    /// `reloadInputViews()`, so a stale first request self-corrects rather than
    /// leaving the toolbar permanently installed or missing.
    @objc private func tasferAccessoryView() -> UIView? {
        guard let webView = tasferEnclosingWebView(), webView.tasferAccessoryEnabled
        else { return nil }
        return webView.tasferKeyboardAccessory
    }
}

// MARK: - Accessory view

/// Existing native keyboard accessory backend. Its contents are built entirely
/// from the standard MobileToolbarModel supplied by the web app.
final class KeyboardAccessoryView: UIView {

    private weak var webView: WKWebView?
    /// The bar floats, as the redesign draws it: two glass capsules with a gap
    /// around them, not a strip glued to the keyboard. Same numbers as the
    /// in-webview bar (`MobileKeyboardToolbar`).
    private let capsuleHeight: CGFloat = 46
    private let topGap: CGFloat = 6
    private let bottomGap: CGFloat = 10
    private let sideGap: CGFloat = 10
    private let capsuleGap: CGFloat = 8
    /// `topGap` + `capsuleHeight` + `bottomGap`.
    private let barHeight: CGFloat = 62

    /// The long capsule: the scroll run, then the pinned overflow button.
    private let mainCapsule = GlassCapsuleView()
    /// The round capsule at the end: dismiss (and the matrix trigger in math).
    private let endCapsule = GlassCapsuleView()

    private let scrollView = LayoutReportingScrollView()
    private let row = UIStackView()
    /// Fades the scroll run's edges out, each only while controls are hidden
    /// past it, so a bar that looks full still reads as scrollable. A mask, not
    /// a painted strip: the capsule is see-through, so there is no colour to
    /// fade to.
    private let fadeMask = CAGradientLayer()
    private let fadeWidth: CGFloat = 40
    private let fixedRow = UIStackView()
    private let endRow = UIStackView()

    /// Home-indicator inset currently reserved below the controls. Non-zero only
    /// while the bar is docked at the screen bottom by a hardware keyboard (see
    /// `resolveBottomInset`). Drives both `intrinsicContentSize` and the content
    /// rows' bottom constant so the controls clear the home indicator.
    private var resolvedBottomInset: CGFloat = 0
    /// The content rows' bottom pins, held so their constant can track
    /// `resolvedBottomInset` without rebuilding the layout.
    private var contentBottomConstraints: [NSLayoutConstraint] = []

    private let normalTint = UIColor.label
    private let activeTint = UIColor(named: "Primary") ?? .label
    private let dividerColor = UIColor.label.withAlphaComponent(0.09)

    init(webView: WKWebView) {
        self.webView = webView
        super.init(
            frame: CGRect(x: 0, y: 0, width: UIScreen.main.bounds.width, height: barHeight))
        // `.flexibleHeight` is what makes UIKit's keyboard layout treat this
        // accessory as self-sizing and read `intrinsicContentSize`. Without it
        // the bar is locked to its initial `frame.height` and the intrinsic
        // size (and the docked home-indicator growth it carries) is ignored.
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        backgroundColor = .clear
        buildUI()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override var intrinsicContentSize: CGSize {
        // Grow the bar by the docked home-indicator inset so its controls clear
        // the home indicator. `resolvedBottomInset` is 0 while the bar floats
        // above the software keyboard (which already fills the safe area) and
        // the measured inset only when a hardware keyboard docks it at the
        // screen bottom — see `resolveBottomInset`.
        CGSize(width: UIView.noIntrinsicMetric, height: barHeight + resolvedBottomInset)
    }

    override func safeAreaInsetsDidChange() {
        super.safeAreaInsetsDidChange()
        refreshBottomInset()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        refreshBottomInset()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        // The bar's frame moves between "floating above the keyboard" and
        // "docked at the screen bottom" as the keyboard shows/hides or a
        // hardware keyboard connects; re-resolve the inset on every layout pass.
        refreshBottomInset()
        let fmaxY = window.map { convert(bounds, to: $0.screen.coordinateSpace).maxY } ?? -1
        let smaxY = window?.screen.bounds.maxY ?? -1
        NSLog("TASFERKBD layout ownSafeBottom=\(safeAreaInsets.bottom) cached=\(webView?.tasferHomeIndicatorInset ?? -1) resolved=\(resolvedBottomInset) intrinsic=\(intrinsicContentSize.height) frame=\(frame) fmaxY=\(fmaxY) smaxY=\(smaxY) window=\(window != nil)")
    }

    /// Re-measure the docked home-indicator inset and, when it changes, update
    /// both the content rows' bottom pins and the bar's intrinsic height.
    private func refreshBottomInset() {
        let inset = resolveBottomInset()
        guard inset != resolvedBottomInset else { return }
        resolvedBottomInset = inset
        for constraint in contentBottomConstraints {
            constraint.constant = -(bottomGap + inset)
        }
        invalidateIntrinsicContentSize()
        // UIKit derives the accessory's height (`_UIKBAutolayoutHeightConstraint`)
        // from `intrinsicContentSize` only when it installs the accessory, and
        // never re-reads it on `invalidateIntrinsicContentSize()` alone — so the
        // stale height would pin the bar and break the inset constraint. Re-install
        // the input views on the next runloop so the keyboard rebuilds that height
        // from the new intrinsic size. Coalesced so a single transition triggers
        // one reload rather than one per layout pass.
        scheduleInputViewReload()
    }

    private var inputViewReloadScheduled = false

    private func scheduleInputViewReload() {
        guard !inputViewReloadScheduled else { return }
        inputViewReloadScheduled = true
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.inputViewReloadScheduled = false
            self.webView?.tasferContentView?.reloadInputViews()
        }
    }

    /// Home-indicator inset to reserve below the controls.
    ///
    /// The accessory's own `safeAreaInsets.bottom` stays 0 even when a hardware
    /// keyboard docks it at the bottom of the screen — UIKit does not extend the
    /// keyboard host's safe area into a floating input accessory — so the
    /// controls would overlap the home indicator. Reserve the cached
    /// home-indicator inset (captured by the view controller before the bar
    /// docked), but only while the bar is actually docked on the screen's bottom
    /// edge. While it floats atop the software keyboard the keyboard already
    /// fills the safe area, so no growth is wanted.
    private func resolveBottomInset() -> CGFloat {
        guard let screen = window?.screen else { return 0 }
        let frameInScreen = convert(bounds, to: screen.coordinateSpace)
        let dockedAtBottom = frameInScreen.maxY >= screen.bounds.maxY - 0.5
        guard dockedAtBottom else { return 0 }
        // Use the home-indicator inset captured before the bar docked. Reading
        // any live safe area here returns 0, because the docked bar already
        // covers the home-indicator region.
        return webView?.tasferHomeIndicatorInset ?? 0
    }

    // MARK: Build

    private func buildUI() {
        configureRow(row)
        configureRow(fixedRow)
        configureRow(endRow)
        // Spread the controls across the capsule, as drawn. The row is at least
        // as wide as the capsule, so a short run spaces out and a long one
        // scrolls.
        row.distribution = .equalSpacing

        scrollView.alwaysBounceHorizontal = false
        scrollView.alwaysBounceVertical = false
        scrollView.showsHorizontalScrollIndicator = false
        scrollView.showsVerticalScrollIndicator = false
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.addSubview(row)

        fadeMask.startPoint = CGPoint(x: 0, y: 0.5)
        fadeMask.endPoint = CGPoint(x: 1, y: 0.5)
        scrollView.layer.mask = fadeMask

        addSubview(mainCapsule)
        addSubview(endCapsule)
        mainCapsule.contentView.addSubview(scrollView)
        mainCapsule.contentView.addSubview(fixedRow)
        endCapsule.contentView.addSubview(endRow)
        // A scroll view lays out on every scroll and every content change, so
        // this one hook keeps the fades current for both.
        scrollView.onLayout = { [weak self] in self?.updateEdgeFades() }

        // Pin the capsules to the view's own bottom, offset up by the gap and
        // the docked home-indicator inset. `safeAreaLayoutGuide.bottomAnchor`
        // can't be used here: the accessory's own bottom safe area reads 0
        // while a hardware keyboard docks it at the screen bottom, so the inset
        // is measured from the app window and applied through this constant
        // (see `refreshBottomInset`). Horizontal edges keep the safe-area guide
        // for the landscape notch.
        let mainBottom = mainCapsule.bottomAnchor.constraint(
            equalTo: bottomAnchor, constant: -bottomGap)
        let endBottom = endCapsule.bottomAnchor.constraint(
            equalTo: bottomAnchor, constant: -bottomGap)
        contentBottomConstraints = [mainBottom, endBottom]

        let main = mainCapsule.contentView
        let end = endCapsule.contentView
        // The row fills the capsule when it can; it gives way when the controls
        // need more room than that, and the run scrolls.
        let rowFill = row.widthAnchor.constraint(
            greaterThanOrEqualTo: scrollView.frameLayoutGuide.widthAnchor)
        let rowHug = row.widthAnchor.constraint(
            equalTo: scrollView.frameLayoutGuide.widthAnchor)
        rowHug.priority = .defaultLow

        NSLayoutConstraint.activate([
            mainBottom,
            mainCapsule.heightAnchor.constraint(equalToConstant: capsuleHeight),
            mainCapsule.leadingAnchor.constraint(
                equalTo: safeAreaLayoutGuide.leadingAnchor, constant: sideGap),
            mainCapsule.trailingAnchor.constraint(
                equalTo: endCapsule.leadingAnchor, constant: -capsuleGap),

            endBottom,
            endCapsule.heightAnchor.constraint(equalToConstant: capsuleHeight),
            endCapsule.trailingAnchor.constraint(
                equalTo: safeAreaLayoutGuide.trailingAnchor, constant: -sideGap),

            scrollView.topAnchor.constraint(equalTo: main.topAnchor),
            scrollView.bottomAnchor.constraint(equalTo: main.bottomAnchor),
            scrollView.leadingAnchor.constraint(equalTo: main.leadingAnchor, constant: 4),
            scrollView.trailingAnchor.constraint(equalTo: fixedRow.leadingAnchor),

            row.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor),
            row.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor),
            row.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor),
            row.trailingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.trailingAnchor),
            row.heightAnchor.constraint(equalTo: scrollView.frameLayoutGuide.heightAnchor),
            rowFill,
            rowHug,

            fixedRow.topAnchor.constraint(equalTo: main.topAnchor),
            fixedRow.bottomAnchor.constraint(equalTo: main.bottomAnchor),
            fixedRow.trailingAnchor.constraint(equalTo: main.trailingAnchor, constant: -4),

            endRow.topAnchor.constraint(equalTo: end.topAnchor),
            endRow.bottomAnchor.constraint(equalTo: end.bottomAnchor),
            // 3pt each side turns the 40pt dismiss button into a 46pt circle.
            endRow.leadingAnchor.constraint(equalTo: end.leadingAnchor, constant: 3),
            endRow.trailingAnchor.constraint(equalTo: end.trailingAnchor, constant: -3),
        ])
    }

    /// Fade each edge of the scroll run only while controls are hidden past it.
    private func updateEdgeFades() {
        let bounds = scrollView.bounds
        guard bounds.width > 0 else { return }
        let offset = scrollView.contentOffset.x
        let content = scrollView.contentSize.width
        let fadeLeft = offset > 1
        let fadeRight = offset + bounds.width < content - 1
        let stop = min(0.5, fadeWidth / bounds.width)
        let solid = UIColor.black.cgColor
        let clear = UIColor.clear.cgColor

        // The mask lives in the scroll view's own coordinates, which move with
        // the scroll offset, so re-seat it on every pass, without animating.
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        fadeMask.frame = bounds
        fadeMask.colors = [fadeLeft ? clear : solid, solid, solid, fadeRight ? clear : solid]
        fadeMask.locations = [0, NSNumber(value: Double(stop)), NSNumber(value: Double(1 - stop)), 1]
        CATransaction.commit()
    }

    private func configureRow(_ stack: UIStackView) {
        stack.axis = .horizontal
        stack.alignment = .center
        stack.spacing = 0
        stack.translatesAutoresizingMaskIntoConstraints = false
    }

    /// Bold and italic are drawn as the letters themselves, in the weight and
    /// slant they apply, not as stroked icons.
    private func letterGlyph(for icon: String) -> (String, UIFont)? {
        switch icon {
        case "bold":
            return ("B", .systemFont(ofSize: 17, weight: .bold))
        case "italic":
            return ("I", UIFont(name: "Georgia-Italic", size: 18) ?? .italicSystemFont(ofSize: 18))
        default:
            return nil
        }
    }

    private func makeButton(
        icon: String,
        text: String? = nil,
        label: String,
        enabled: Bool,
        active: Bool,
        action: [String: Any]
    ) -> UIButton {
        let button = UIButton(type: .system)
        if let text = text {
            // The current choice by name (the code block's language), styled
            // like the block switcher's name beside it.
            button.setTitle(text, for: .normal)
            button.titleLabel?.font = .systemFont(ofSize: 15, weight: .semibold)
            button.titleLabel?.lineBreakMode = .byTruncatingTail
            button.titleLabel?.adjustsFontSizeToFitWidth = true
            button.titleLabel?.minimumScaleFactor = 0.8
            button.contentEdgeInsets = UIEdgeInsets(top: 0, left: 6, bottom: 0, right: 6)
        } else if let (letter, font) = letterGlyph(for: icon) {
            button.setTitle(letter, for: .normal)
            button.titleLabel?.font = font
        } else {
            button.setImage(UIImage(named: icon)?.withRenderingMode(.alwaysTemplate), for: .normal)
        }
        button.accessibilityLabel = label
        button.isEnabled = enabled
        button.alpha = enabled ? 1.0 : 0.3
        button.tintColor = active ? activeTint : normalTint
        button.translatesAutoresizingMaskIntoConstraints = false
        if text != nil {
            button.widthAnchor.constraint(lessThanOrEqualToConstant: 100).isActive = true
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        } else {
            button.widthAnchor.constraint(equalToConstant: 40).isActive = true
        }
        button.heightAnchor.constraint(equalToConstant: capsuleHeight).isActive = true
        button.addAction(UIAction { [weak self] _ in self?.dispatch(action) }, for: .touchUpInside)
        return button
    }

    private func makeMenu(_ item: [String: Any]) -> UIButton? {
        guard let icon = item["icon"] as? String,
            let label = item["label"] as? String,
            let selected = item["selected"] as? String,
            let rawOptions = item["options"] as? [[String: Any]]
        else { return nil }

        let button = UIButton(type: .system)
        // A list to choose one from (block type) shows the current choice by
        // name, as drawn; a run of commands (the table's) and the overflow
        // menu keep their icon.
        let sticky = item["sticky"] as? Bool ?? false
        let current = sticky
            ? nil
            : rawOptions.first { $0["id"] as? String == selected }?["label"] as? String
        button.translatesAutoresizingMaskIntoConstraints = false
        if let current = current, item["id"] as? String != "more" {
            button.setTitle(current, for: .normal)
            button.titleLabel?.font = .systemFont(ofSize: 15, weight: .semibold)
            button.titleLabel?.lineBreakMode = .byTruncatingTail
            // A long name ("Numbered List") shrinks a little, then truncates,
            // so it never crowds the controls after it out of the capsule.
            button.titleLabel?.adjustsFontSizeToFitWidth = true
            button.titleLabel?.minimumScaleFactor = 0.8
            button.contentEdgeInsets = UIEdgeInsets(top: 0, left: 6, bottom: 0, right: 6)
            button.widthAnchor.constraint(lessThanOrEqualToConstant: 100).isActive = true
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        } else {
            button.setImage(UIImage(named: icon)?.withRenderingMode(.alwaysTemplate), for: .normal)
            button.imageView?.contentMode = .scaleAspectFit
            button.widthAnchor.constraint(equalToConstant: 40).isActive = true
        }
        button.accessibilityLabel = label
        // Light up the trigger (e.g. the overflow "more" menu) when the model
        // flags it active because one of its hidden controls is on.
        button.tintColor = (item["active"] as? Bool ?? false) ? activeTint : normalTint
        button.heightAnchor.constraint(equalToConstant: capsuleHeight).isActive = true
        button.showsMenuAsPrimaryAction = true
        // The accessory sits at the bottom of the screen, so this menu opens
        // upward. UIKit's default `.automatic` element order reverses the items
        // when a menu presents above its anchor — which flips the usage-ordered
        // options the web app sends (most- to least-common). The clean fix,
        // `preferredElementOrder = .fixed`, needs the iOS 16 SDK; this target
        // still builds against iOS 15, so instead pre-reverse the options here.
        // `.automatic` then reverses them back, leaving the menu reading
        // top-to-bottom in the same order as the in-webview bar.
        button.menu = UIMenu(
            title: "",
            children: rawOptions.reversed().compactMap { option -> UIAction? in
                guard let id = option["id"] as? String,
                    let label = option["label"] as? String,
                    let action = option["action"] as? [String: Any]
                else { return nil }
                // The icon is optional: language options are label-only.
                let image = (option["icon"] as? String).flatMap {
                    UIImage(named: $0)?.withRenderingMode(.alwaysTemplate)
                }
                return UIAction(
                    title: label,
                    image: image,
                    state: id == selected ? .on : .off
                ) { [weak self] _ in self?.dispatch(action) }
            })
        return button
    }

    private func makeDivider() -> UIView {
        let container = UIView()
        container.translatesAutoresizingMaskIntoConstraints = false
        let line = UIView()
        line.backgroundColor = dividerColor
        line.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(line)
        NSLayoutConstraint.activate([
            container.widthAnchor.constraint(equalToConstant: 9),
            line.widthAnchor.constraint(equalToConstant: 1),
            line.heightAnchor.constraint(equalToConstant: 22),
            line.centerXAnchor.constraint(equalTo: container.centerXAnchor),
            line.centerYAnchor.constraint(equalTo: container.centerYAnchor),
        ])
        return container
    }

    // MARK: Math chip row

    /// The contextual math row: the matching construct chips (pre-rendered glyph
    /// assets), or a clear "no match" when a typed command resolves to nothing.
    /// The toolbar is the only math picker on iOS, so it stays a plain palette —
    /// no `\`-query echo and no top-match highlight.
    private func addMathChips(_ mathRow: [String: Any], to stack: UIStackView) {
        let chips = mathRow["chips"] as? [[String: Any]] ?? []

        if chips.isEmpty {
            let text = mathRow["noMatchLabel"] as? String ?? ""
            stack.addArrangedSubview(makeMutedLabel(text))
            return
        }

        for chip in chips {
            guard let asset = chip["asset"] as? String,
                let latex = chip["latex"] as? String
            else { continue }
            stack.addArrangedSubview(
                makeChipButton(
                    asset: asset,
                    latex: latex,
                    name: chip["name"] as? String ?? ""))
        }
    }

    private func makeChipButton(
        asset: String,
        latex: String,
        name: String
    ) -> UIButton {
        let glyphHeight: CGFloat = 22
        let button = UIButton(type: .system)
        let image = UIImage(named: asset)?.withRenderingMode(.alwaysTemplate)
        button.setImage(image, for: .normal)
        button.accessibilityLabel = name
        button.tintColor = normalTint
        button.imageView?.contentMode = .scaleAspectFit
        button.contentEdgeInsets = UIEdgeInsets(top: 12, left: 10, bottom: 12, right: 10)
        button.translatesAutoresizingMaskIntoConstraints = false

        // Uniform glyph height; width follows the asset's aspect ratio so a tall
        // construct (a fraction) and a small one (a Greek letter) read alike.
        let size = image?.size ?? CGSize(width: glyphHeight, height: glyphHeight)
        let aspect = size.height > 0 ? size.width / size.height : 1
        NSLayoutConstraint.activate([
            button.heightAnchor.constraint(equalToConstant: capsuleHeight),
            button.widthAnchor.constraint(equalToConstant: max(44, glyphHeight * aspect + 20)),
        ])

        button.addAction(
            UIAction { [weak self] _ in
                self?.dispatch(["type": "insert-math-command", "latex": latex])
            }, for: .touchUpInside)
        return button
    }

    private func makeMutedLabel(_ text: String) -> UIView {
        let label = UILabel()
        label.text = text
        label.font = .systemFont(ofSize: 15)
        label.textColor = UIColor(named: "MutedForeground") ?? .secondaryLabel
        label.translatesAutoresizingMaskIntoConstraints = false
        label.setContentHuggingPriority(.defaultLow, for: .horizontal)
        let container = UIView()
        container.translatesAutoresizingMaskIntoConstraints = false
        container.addSubview(label)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: container.leadingAnchor, constant: 12),
            label.trailingAnchor.constraint(equalTo: container.trailingAnchor, constant: -12),
            label.centerYAnchor.constraint(equalTo: container.centerYAnchor),
            container.heightAnchor.constraint(equalToConstant: capsuleHeight),
        ])
        return container
    }

    /// Rebuild from the same renderer-neutral object used by Android.
    func applyModel(_ model: [String: Any]) {
        guard model["version"] as? Int == 1,
            let items = model["items"] as? [[String: Any]]
        else { return }

        removeArrangedSubviews(from: row)
        removeArrangedSubviews(from: fixedRow)
        removeArrangedSubviews(from: endRow)

        // Present in math context only. The native bar can't draw the web bar's
        // live SVG chip row, so it renders pre-baked glyph assets instead.
        let mathRow = model["mathRow"] as? [String: Any]

        var addRemainingItemsToFixedRow = false
        for item in items {
            guard let kind = item["kind"] as? String else { continue }
            if item["id"] as? String == "fixed-row-start" {
                addRemainingItemsToFixedRow = true
            }

            // Past the marker, the overflow menu stays at the end of the long
            // capsule and the rest (dismiss) gets the round capsule. The
            // separator between them is the gap between the capsules now.
            if item["id"] as? String == "more-divider" { continue }
            let destination: UIStackView
            if !addRemainingItemsToFixedRow {
                destination = row
            } else if item["id"] as? String == "more" {
                destination = fixedRow
            } else {
                destination = endRow
            }

            // The math-command button's slot becomes the contextual chip row.
            if item["id"] as? String == "math-command", let mathRow = mathRow {
                addMathChips(mathRow, to: destination)
                continue
            }

            switch kind {
            case "button":
                guard let icon = item["icon"] as? String,
                    let label = item["label"] as? String,
                    let action = item["action"] as? [String: Any]
                else { continue }
                destination.addArrangedSubview(
                    makeButton(
                        icon: icon,
                        text: item["text"] as? String,
                        label: label,
                        enabled: item["enabled"] as? Bool ?? true,
                        active: item["active"] as? Bool ?? false,
                        action: action))
            case "menu":
                if let button = makeMenu(item) { destination.addArrangedSubview(button) }
            case "divider":
                destination.addArrangedSubview(makeDivider())
            case "spacer":
                // A flexible spacer is useful in a non-scrolling toolbar, but
                // inside a scroll view it creates ambiguous content width.
                continue
            default:
                continue
            }
        }

        // iOS does not use model.visible to attach/detach the accessory. UIKit
        // owns that lifecycle and displays this view only with the keyboard.
    }

    private func removeArrangedSubviews(from stack: UIStackView) {
        stack.arrangedSubviews.forEach {
            stack.removeArrangedSubview($0)
            $0.removeFromSuperview()
        }
    }

    private func dispatch(_ action: [String: Any]) {
        guard JSONSerialization.isValidJSONObject(action),
            let data = try? JSONSerialization.data(withJSONObject: action),
            let json = String(data: data, encoding: .utf8)
        else { return }
        webView?.evaluateJavaScript(
            "window.__tasferKeyboardAction && window.__tasferKeyboardAction(\(json))",
            completionHandler: nil)
    }
}

// MARK: - Scroll edge fade

/// A scroll view that reports each layout pass — it lays out on every scroll
/// and whenever its content changes.
final class LayoutReportingScrollView: UIScrollView {
    var onLayout: (() -> Void)?

    override func layoutSubviews() {
        super.layoutSubviews()
        onLayout?()
    }
}

// MARK: - Glass capsule

/// A floating glass capsule: blurred, faintly tinted, with a hairline edge, a
/// shine along the top and a soft drop shadow. The web app's own floating
/// controls (`surface-bar`) are solid, so the two no longer match. Put
/// controls in `contentView`.
final class GlassCapsuleView: UIView {
    private let effectView = UIVisualEffectView(
        effect: UIBlurEffect(style: .systemUltraThinMaterial))
    private let tintView = UIView()
    private let shine = CAGradientLayer()

    var contentView: UIView { effectView.contentView }

    /// The page colour with a little of the text colour in it, see-through.
    private static let tint = UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0.14, green: 0.14, blue: 0.15, alpha: 0.55)
            : UIColor(red: 0.93, green: 0.93, blue: 0.93, alpha: 0.55)
    }
    private static let hairline = UIColor.label.withAlphaComponent(0.09)
    private static let shineColor = UIColor.label.withAlphaComponent(0.10)

    init() {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false

        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOpacity = 0.18
        layer.shadowRadius = 10
        layer.shadowOffset = CGSize(width: 0, height: 6)

        effectView.clipsToBounds = true
        effectView.layer.cornerCurve = .continuous
        effectView.layer.borderWidth = 1
        effectView.translatesAutoresizingMaskIntoConstraints = false
        addSubview(effectView)

        tintView.backgroundColor = GlassCapsuleView.tint
        tintView.isUserInteractionEnabled = false
        tintView.translatesAutoresizingMaskIntoConstraints = false
        effectView.contentView.addSubview(tintView)

        // The shine: a 1pt line along the top that dies out towards the ends,
        // where the capsule curves away.
        shine.startPoint = CGPoint(x: 0, y: 0.5)
        shine.endPoint = CGPoint(x: 1, y: 0.5)
        shine.locations = [0, 0.1, 0.9, 1]
        effectView.contentView.layer.addSublayer(shine)

        NSLayoutConstraint.activate([
            effectView.topAnchor.constraint(equalTo: topAnchor),
            effectView.bottomAnchor.constraint(equalTo: bottomAnchor),
            effectView.leadingAnchor.constraint(equalTo: leadingAnchor),
            effectView.trailingAnchor.constraint(equalTo: trailingAnchor),
            tintView.topAnchor.constraint(equalTo: effectView.contentView.topAnchor),
            tintView.bottomAnchor.constraint(equalTo: effectView.contentView.bottomAnchor),
            tintView.leadingAnchor.constraint(equalTo: effectView.contentView.leadingAnchor),
            tintView.trailingAnchor.constraint(equalTo: effectView.contentView.trailingAnchor),
        ])
        applyColors()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func layoutSubviews() {
        super.layoutSubviews()
        effectView.layer.cornerRadius = bounds.height / 2
        // Only along the straight stretch between the rounded ends; a round
        // button has none.
        let radius = bounds.height / 2
        shine.frame = CGRect(
            x: radius, y: 1, width: max(0, bounds.width - 2 * radius), height: 1)
        layer.shadowPath =
            UIBezierPath(roundedRect: bounds, cornerRadius: bounds.height / 2).cgPath
    }

    override func traitCollectionDidChange(_ previous: UITraitCollection?) {
        super.traitCollectionDidChange(previous)
        // Layer colors don't follow light/dark on their own.
        applyColors()
    }

    private func applyColors() {
        effectView.layer.borderColor =
            GlassCapsuleView.hairline.resolvedColor(with: traitCollection).cgColor
        let line = GlassCapsuleView.shineColor.resolvedColor(with: traitCollection)
        shine.colors = [
            line.withAlphaComponent(0).cgColor, line.cgColor, line.cgColor,
            line.withAlphaComponent(0).cgColor,
        ]
    }
}

// MARK: - Bridge

/// Receives the standard toolbar object and the editor focus signal. Registered
/// under both `KeyboardToolbar` (model) and `KeyboardToolbarFocus` (enable flag);
/// `message.name` selects which.
final class KeyboardToolbarBridge: NSObject, WKScriptMessageHandler {
    weak var webView: WKWebView?

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard let webView = webView else { return }
        switch message.name {
        case "KeyboardToolbarFocus":
            // The canvas editor surface gained or lost focus. Only while it is
            // focused does iOS attach the formatting accessory; other inputs
            // keep the plain keyboard.
            webView.setTasferAccessoryEnabled((message.body as? NSNumber)?.boolValue ?? false)
        case "KeyboardCaretMoved":
            // The editor moved the caret with JavaScript (a canvas tap) or
            // applied a Backspace/Delete itself. Give WebKit a beat to receive
            // the new text and selection from the web process before the
            // keyboard asks for them.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) { [weak webView] in
                webView?.tasferNotifyKeyboardCaretMoved()
            }
        default:
            guard let model = message.body as? [String: Any] else { return }
            webView.tasferKeyboardAccessory.applyModel(model)
        }
    }
}
