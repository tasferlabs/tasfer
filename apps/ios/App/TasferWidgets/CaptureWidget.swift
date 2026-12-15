import AppIntents
import SwiftUI
import WidgetKit

/// "Quick capture": start a page or an event without opening the app first.
/// Two buttons on the home screen, a single New page button on the lock screen.
struct CaptureWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetStore.captureKind, provider: CaptureProvider()) { _ in
            CaptureWidgetView()
                .containerBackground(for: .widget) { Palette.surface }
        }
        .configurationDisplayName(Text("widget.capture.name"))
        .description(Text("widget.capture.description"))
        .supportedFamilies([.systemSmall, .accessoryCircular])
    }
}

struct CaptureEntry: TimelineEntry {
    let date: Date
}

/// Nothing here changes over time: one entry, never reloaded.
struct CaptureProvider: TimelineProvider {
    func placeholder(in context: Context) -> CaptureEntry { CaptureEntry(date: Date()) }

    func getSnapshot(in context: Context, completion: @escaping (CaptureEntry) -> Void) {
        completion(CaptureEntry(date: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<CaptureEntry>) -> Void) {
        completion(Timeline(entries: [CaptureEntry(date: Date())], policy: .never))
    }
}

struct CaptureWidgetView: View {
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch family {
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                Image(systemName: "square.and.pencil")
                    .font(.system(size: 24, weight: .medium))
            }
            .accessibilityLabel(Text("widget.newPage"))
            .widgetURL(WidgetLinks.newPage)
        default:
            VStack(spacing: 12) {
                Button(intent: NewPageIntent()) {
                    CaptureLabel(title: "widget.newPage", symbol: "square.and.pencil")
                }
                Button(intent: NewEventIntent()) {
                    CaptureLabel(title: "widget.newEvent", symbol: "calendar")
                }
            }
            .buttonStyle(.plain)
        }
    }
}

private struct CaptureLabel: View {
    let title: LocalizedStringKey
    let symbol: String

    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: symbol)
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(Palette.tint)
                .widgetAccentable()
            Text(title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Palette.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Palette.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}
