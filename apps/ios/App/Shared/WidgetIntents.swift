import AppIntents

// The quick-capture widget's buttons. A small widget has one tap target unless
// its buttons run intents, so each button is an intent that opens the app and
// leaves it a widget link (see `WidgetLinks`). Compiled into both targets, so
// the system can run `perform` in either process.
//
// The titles are never shown: the intents are hidden from Shortcuts and
// Spotlight, and the button labels come from the widget's own strings.

@available(iOS 17.0, *)
struct NewPageIntent: AppIntent {
    static var title: LocalizedStringResource = "New page"
    static var openAppWhenRun: Bool = true
    static var isDiscoverable: Bool = false

    @MainActor
    func perform() async throws -> some IntentResult {
        WidgetLinks.deliver(WidgetLinks.newPage)
        return .result()
    }
}

@available(iOS 17.0, *)
struct NewEventIntent: AppIntent {
    static var title: LocalizedStringResource = "New event"
    static var openAppWhenRun: Bool = true
    static var isDiscoverable: Bool = false

    @MainActor
    func perform() async throws -> some IntentResult {
        WidgetLinks.deliver(WidgetLinks.newEvent)
        return .result()
    }
}
