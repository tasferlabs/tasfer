import UIKit
import WebKit
import WidgetKit

/// The app's side of its widgets (see `apps/web/src/widgets`).
///
/// Two jobs. It saves the list of upcoming entries the web app hands over, so
/// the widgets have something to draw while the app is closed. And it passes
/// a tapped widget's link to the web app — once the web app says it is ready,
/// because a tap can launch the app before the web view has loaded anything.
class WidgetBridge: NSObject, WKScriptMessageHandler {
    weak var webView: WKWebView?

    /// Whether the web app is listening for links.
    private var ready = false

    override init() {
        super.init()
        let center = NotificationCenter.default
        center.addObserver(
            self, selector: #selector(linkArrived), name: WidgetLinks.arrived, object: nil)
        // A quick-capture button leaves its link and then opens the app, in
        // either order, so look both when told and when the app comes forward.
        center.addObserver(
            self, selector: #selector(linkArrived),
            name: UIApplication.didBecomeActiveNotification, object: nil)
        CFNotificationCenterAddObserver(
            CFNotificationCenterGetDarwinNotifyCenter(),
            Unmanaged.passUnretained(self).toOpaque(),
            { _, _, _, _, _ in
                DispatchQueue.main.async {
                    NotificationCenter.default.post(name: WidgetLinks.arrived, object: nil)
                }
            },
            WidgetLinks.darwinSignal as CFString, nil, .deliverImmediately)
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        CFNotificationCenterRemoveEveryObserver(
            CFNotificationCenterGetDarwinNotifyCenter(),
            Unmanaged.passUnretained(self).toOpaque())
    }

    func userContentController(
        _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
    ) {
        guard let body = message.body as? [String: Any],
            let action = body["action"] as? String
        else { return }

        switch action {
        case "setAgenda":
            guard let json = body["json"] as? String else { return }
            // Off the main thread: it is a file write on every calendar change.
            DispatchQueue.global(qos: .utility).async {
                if WidgetStore.writeAgenda(json: json) {
                    WidgetCenter.shared.reloadTimelines(ofKind: WidgetStore.agendaKind)
                }
            }
        case "ready":
            ready = true
            flush()
        default:
            break
        }
    }

    @objc private func linkArrived() {
        flush()
    }

    /// Hand the waiting link to the web app, if it is listening.
    private func flush() {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.ready, let webView = self.webView,
                let url = WidgetLinks.takePending()
            else { return }
            // JSON-encode the link so no character in it can end the string.
            guard let data = try? JSONEncoder().encode(url.absoluteString),
                let literal = String(data: data, encoding: .utf8)
            else { return }
            // The page may have reloaded since it said `ready` (iOS ended it in
            // the background, an update was applied). The listener cancels the
            // event to say it took the link; if nobody did, keep the link for
            // the page's next `ready`.
            webView.evaluateJavaScript(
                "!window.dispatchEvent(new CustomEvent('tasfer:widget-action', { detail: \(literal), cancelable: true }));"
            ) { [weak self] taken, _ in
                guard let self, (taken as? Bool) != true else { return }
                self.ready = false
                WidgetLinks.deliver(url)
            }
        }
    }
}
