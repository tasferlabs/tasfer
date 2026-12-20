import Foundation

/// The links a tapped widget opens the app with, and the hand-over of one to
/// the app. Compiled into both targets: the widget extension builds the
/// links, the app receives them.
///
///   tasfer://open?route=<in-app route>   open a page or an event
///   tasfer://new?kind=page|event         the quick-capture buttons
///
/// A link reaches the app two ways: iOS opens it (a widget's `widgetURL` or
/// `Link`), or a quick-capture button's intent leaves it here. The system may
/// run that intent in the widget's process instead of the app's, so the link
/// is left in the shared app-group container, where either process can put it
/// and the app picks it up.
enum WidgetLinks {
    static let scheme = "tasfer"

    /// Posted in the app, on the main queue, when a link may be waiting.
    static let arrived = Notification.Name("TasferWidgetLinkArrived")

    /// The cross-process signal behind `arrived`.
    static let darwinSignal = "app.tasfer.widget-link"

    /// A link nobody picked up is a tap from an earlier run: drop it rather
    /// than act on it the next time the app opens.
    private static let freshFor: TimeInterval = 60

    static func open(route: String) -> URL {
        var parts = URLComponents()
        parts.scheme = scheme
        parts.host = "open"
        parts.queryItems = [URLQueryItem(name: "route", value: route)]
        return parts.url ?? URL(string: "\(scheme)://open")!
    }

    static let newPage = URL(string: "\(scheme)://new?kind=page")!
    static let newEvent = URL(string: "\(scheme)://new?kind=event")!
    static let calendar = open(route: "/calendar")

    static func isWidgetLink(_ url: URL) -> Bool {
        url.scheme?.lowercased() == scheme
    }

    private static var pendingFile: URL? {
        FileManager.default
            .containerURL(forSecurityApplicationGroupIdentifier: WidgetStore.appGroup)?
            .appendingPathComponent("widget-link.txt")
    }

    /// Leave a link for the app and tell it one is waiting.
    static func deliver(_ url: URL) {
        guard isWidgetLink(url), let file = pendingFile else { return }
        // The time goes in the file itself: reading a file's dates is an API
        // Apple wants a declared reason for.
        let line = "\(Date().timeIntervalSince1970)\n\(url.absoluteString)"
        try? Data(line.utf8).write(to: file, options: .atomic)
        CFNotificationCenterPostNotification(
            CFNotificationCenterGetDarwinNotifyCenter(),
            CFNotificationName(darwinSignal as CFString), nil, nil, true)
    }

    /// The waiting link, taken: a second call returns nil.
    static func takePending() -> URL? {
        guard let file = pendingFile, let data = try? Data(contentsOf: file) else { return nil }
        try? FileManager.default.removeItem(at: file)
        let lines = String(decoding: data, as: UTF8.self).split(separator: "\n", maxSplits: 1)
        guard lines.count == 2, let written = TimeInterval(lines[0]),
            abs(Date().timeIntervalSince1970 - written) <= freshFor,
            let url = URL(string: String(lines[1])), isWidgetLink(url)
        else { return nil }
        return url
    }
}
