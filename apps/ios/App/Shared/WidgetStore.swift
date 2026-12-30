import Foundation

/// What the app saves for its widgets, and where.
///
/// A widget runs in its own process and cannot open the app's documents, so
/// the web app builds a short list of what is coming up (`WidgetAgenda` in
/// `apps/web/src/widgets/agenda.ts`) and the shell writes it into the shared
/// app-group container, where the widget extension reads it. This file is
/// compiled into both targets.
enum WidgetStore {
    /// Must match `com.apple.security.application-groups` in both targets'
    /// entitlements.
    static let appGroup = "group.app.tasfer"

    static let agendaKind = "TasferAgenda"
    static let captureKind = "TasferCapture"

    /// The list is at most a few dozen short rows; anything far larger did not
    /// come from the app.
    private static let maxBytes = 256 * 1024

    private static var agendaURL: URL? {
        FileManager.default
            .containerURL(forSecurityApplicationGroupIdentifier: appGroup)?
            .appendingPathComponent("widget-agenda.json")
    }

    /// Save the list. Returns whether it differs from what was saved, so the
    /// caller reloads the widgets only when there is something new to draw.
    static func writeAgenda(json: String) -> Bool {
        guard let url = agendaURL, let data = json.data(using: .utf8),
            data.count <= maxBytes,
            (try? JSONDecoder().decode(WidgetAgenda.self, from: data)) != nil
        else { return false }
        if let old = try? Data(contentsOf: url), old == data { return false }
        do {
            try data.write(to: url, options: .atomic)
            return true
        } catch {
            return false
        }
    }

    /// The saved list, or nil before the app has saved one.
    static func readAgenda() -> WidgetAgenda? {
        guard let url = agendaURL, let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(WidgetAgenda.self, from: data)
    }
}

/// Mirror of `WidgetAgenda` in `apps/web/src/widgets/agenda.ts`.
struct WidgetAgenda: Codable, Hashable {
    struct Entry: Codable, Hashable, Identifiable {
        var id: String
        var title: String
        /// Instants, in milliseconds since 1970.
        var start: Double
        var end: Double
        var allDay: Bool
        var task: Bool
        /// `#RRGGBB`, or nil for the default colour.
        var color: String?
        var place: String?
        /// Where a tap lands, as an in-app route.
        var route: String

        var startDate: Date { Date(timeIntervalSince1970: start / 1000) }
        var endDate: Date { Date(timeIntervalSince1970: end / 1000) }
    }

    var v: Int
    /// The IANA zone the app shows dates in.
    var timeZone: String
    /// The clock the app shows: true 12-hour, false 24-hour, nil the device's.
    var hour12: Bool?
    var entries: [Entry]
}
