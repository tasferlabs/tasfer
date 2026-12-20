import SwiftUI
import WidgetKit

/// "Up next": what is coming up in the calendar, on the home screen (small,
/// medium, large) and the lock screen (beside the date, a three-line box, a
/// count in a circle).
struct AgendaWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetStore.agendaKind, provider: AgendaProvider()) { entry in
            AgendaWidgetView(moment: AgendaMoment(agenda: entry.agenda, now: entry.date))
                .containerBackground(for: .widget) { Palette.surface }
        }
        .configurationDisplayName(Text("widget.agenda.name"))
        .description(Text("widget.agenda.description"))
        .supportedFamilies([
            .systemSmall, .systemMedium, .systemLarge,
            .accessoryInline, .accessoryRectangular, .accessoryCircular,
        ])
    }
}

struct AgendaEntry: TimelineEntry {
    let date: Date
    let agenda: WidgetAgenda?
}

/// Draws from the list the app saved. The widget never loads anything itself:
/// the app reloads it when the list changes, and in between the timeline
/// below carries the countdown and drops entries as they end.
struct AgendaProvider: TimelineProvider {
    func placeholder(in context: Context) -> AgendaEntry {
        AgendaEntry(date: Date(), agenda: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (AgendaEntry) -> Void) {
        completion(AgendaEntry(date: Date(), agenda: WidgetStore.readAgenda()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<AgendaEntry>) -> Void) {
        let now = Date()
        let agenda = WidgetStore.readAgenda()
        let entries = AgendaMoment.ticks(agenda: agenda, from: now).map {
            AgendaEntry(date: $0, agenda: agenda)
        }
        // Ask again well before the ticks run out, so a late reload still has
        // a current picture to show.
        completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(4 * 3600))))
    }
}

struct AgendaWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let moment: AgendaMoment

    var body: some View {
        switch family {
        case .systemMedium: AgendaMedium(moment: moment)
        case .systemLarge: AgendaLarge(moment: moment)
        case .accessoryInline: AgendaInline(moment: moment)
        case .accessoryRectangular: AgendaRectangular(moment: moment)
        case .accessoryCircular: AgendaCircular(moment: moment)
        default: AgendaSmall(moment: moment)
        }
    }
}

// MARK: - Home screen

/// The next entry, and how many more today.
private struct AgendaSmall: View {
    let moment: AgendaMoment

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let day = moment.days.first, let row = day.rows.first {
                DayHeading(title: day.title, tinted: true)
                NextBlock(row: row, showPlace: false).padding(.top, 10)
                Spacer(minLength: 0)
                if let today = moment.today, today.rows.count > 1 {
                    // The specifier spells out the key ("widget.moreToday %lld").
                    // Without it Xcode's own source scan cannot tell the value
                    // is a number and adds a stray "%@" entry to the catalog.
                    Text("widget.moreToday \(today.rows.count - 1, specifier: "%lld")")
                        .font(.system(size: 12))
                        .foregroundStyle(Palette.dim)
                        .lineLimit(1)
                }
            } else {
                NothingAhead(moment: moment, hint: false)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL(moment.next?.link ?? WidgetLinks.calendar)
    }
}

/// The next entry on the left, the two after it on the right.
private struct AgendaMedium: View {
    let moment: AgendaMoment

    var body: some View {
        if let day = moment.days.first, let row = day.rows.first {
            let later = laterRows(after: day)
            HStack(alignment: .top, spacing: 10) {
                Link(destination: row.link) {
                    VStack(alignment: .leading, spacing: 0) {
                        DayHeading(title: day.title, tinted: true)
                        NextBlock(row: row, showPlace: true).padding(.top, 10)
                        Spacer(minLength: 0)
                    }
                    .frame(
                        maxWidth: later.isEmpty ? .infinity : 122, maxHeight: .infinity,
                        alignment: .topLeading)
                }
                if !later.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        DayHeading(title: String(localized: "widget.later"), tinted: false)
                        ForEach(later, id: \.row.id) { item in
                            AgendaRow(row: item.row, titleSize: 14, dayNote: item.dayNote)
                        }
                        Spacer(minLength: 0)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                }
            }
        } else {
            NothingAhead(moment: moment, hint: true)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .widgetURL(WidgetLinks.calendar)
        }
    }

    /// The two entries after the next one. One on a later day says which day
    /// in place of where it is filed, since the heading above cannot.
    private func laterRows(after first: AgendaMoment.Day) -> [(row: AgendaMoment.Row, dayNote: String?)] {
        var out: [(row: AgendaMoment.Row, dayNote: String?)] = []
        for day in moment.days {
            for row in day.rows where row.id != first.rows.first?.id {
                out.append((row, day.id == first.id ? nil : day.title))
                if out.count == 2 { return out }
            }
        }
        return out
    }
}

/// As many days as fit, each under its own heading.
private struct AgendaLarge: View {
    let moment: AgendaMoment

    private static let headingHeight: CGFloat = 18
    private static let headingGap: CGFloat = 6
    private static let rowGap: CGFloat = 6
    private static let dayGap: CGFloat = 16

    var body: some View {
        if moment.days.isEmpty {
            NothingAhead(moment: moment, hint: true)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .widgetURL(WidgetLinks.calendar)
        } else {
            GeometryReader { box in
                VStack(alignment: .leading, spacing: Self.dayGap) {
                    ForEach(fitting(height: box.size.height), id: \.day.id) { group in
                        VStack(alignment: .leading, spacing: Self.headingGap) {
                            DayHeading(
                                title: group.day.title, tinted: group.day.date.isEmpty,
                                trailing: group.day.date)
                            VStack(alignment: .leading, spacing: Self.rowGap) {
                                ForEach(group.rows) { row in
                                    AgendaRow(row: row, titleSize: 15, dayNote: nil)
                                }
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
    }

    /// Fill from the top: a day is shown only if its heading and one row fit.
    private func fitting(height: CGFloat) -> [(day: AgendaMoment.Day, rows: [AgendaMoment.Row])] {
        var out: [(day: AgendaMoment.Day, rows: [AgendaMoment.Row])] = []
        var used: CGFloat = 0
        for day in moment.days {
            var cost = Self.headingHeight + Self.headingGap + (out.isEmpty ? 0 : Self.dayGap)
            var rows: [AgendaMoment.Row] = []
            for row in day.rows {
                let add = AgendaRow.height + (rows.isEmpty ? 0 : Self.rowGap)
                if used + cost + add > height { break }
                cost += add
                rows.append(row)
            }
            if rows.isEmpty { break }
            out.append((day, rows))
            used += cost
            if rows.count < day.rows.count { break }
        }
        return out
    }
}

// MARK: - Lock screen

/// Beside the date: "Meeting notes at 10:00".
private struct AgendaInline: View {
    let moment: AgendaMoment

    var body: some View {
        Group {
            if let row = moment.next {
                if row.startClock.isEmpty {
                    Text(row.entry.title)
                } else {
                    Text(
                        String(
                            format: String(localized: "widget.inline"), row.entry.title,
                            row.startClock))
                }
            } else {
                Text(moment.hasData ? "widget.empty" : "widget.openApp")
            }
        }
        .privacySensitive()
        .widgetURL(moment.next?.link ?? WidgetLinks.calendar)
    }
}

/// The next entry in three lines.
private struct AgendaRectangular: View {
    let moment: AgendaMoment

    var body: some View {
        Group {
            if let row = moment.next {
                HStack(spacing: 8) {
                    RoundedRectangle(cornerRadius: 1.5)
                        .frame(width: 3)
                        .opacity(0.55)
                        .widgetAccentable()
                    VStack(alignment: .leading, spacing: 0) {
                        Text(row.entry.title)
                            .font(.headline)
                            .lineLimit(1)
                            .privacySensitive()
                        Text(row.time).lineLimit(1)
                        if let last = row.entry.place ?? row.countdown {
                            Text(last)
                                .lineLimit(1)
                                .opacity(0.7)
                                .privacySensitive(row.entry.place != nil)
                        }
                    }
                    Spacer(minLength: 0)
                }
            } else {
                Text(moment.hasData ? "widget.empty" : "widget.openApp")
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .widgetURL(moment.next?.link ?? WidgetLinks.calendar)
    }
}

/// How many entries are left today.
private struct AgendaCircular: View {
    let moment: AgendaMoment

    var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            VStack(spacing: -2) {
                Text(verbatim: String(moment.today?.rows.count ?? 0))
                    .font(.system(size: 26, weight: .bold))
                    .minimumScaleFactor(0.6)
                Text("widget.todayCount")
                    .font(.system(size: 11))
                    .minimumScaleFactor(0.6)
            }
            .lineLimit(1)
            .padding(.horizontal, 6)
        }
        .widgetURL(WidgetLinks.calendar)
    }
}

// MARK: - Parts

private struct DayHeading: View {
    let title: String
    let tinted: Bool
    var trailing: String = ""

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title)
                .fontWeight(tinted || !trailing.isEmpty ? .semibold : .regular)
                .foregroundStyle(tinted ? Palette.tint : trailing.isEmpty ? Palette.dim : Palette.ink)
                .widgetAccentable(tinted)
            Spacer(minLength: 8)
            if !trailing.isEmpty {
                Text(trailing).foregroundStyle(Palette.dim)
            }
        }
        .font(.system(size: 13))
        .lineLimit(1)
        .frame(height: 18)
    }
}

private struct ColorBar: View {
    let color: String?

    var body: some View {
        RoundedRectangle(cornerRadius: 2)
            .fill(Palette.page(color))
            .frame(width: 4)
            .padding(.vertical, 2)
            .widgetAccentable()
    }
}

/// The next entry, large: countdown, title, time, and where it is filed.
private struct NextBlock: View {
    let row: AgendaMoment.Row
    let showPlace: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            ColorBar(color: row.entry.color)
            VStack(alignment: .leading, spacing: 0) {
                if let countdown = row.countdown {
                    Text(countdown)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Palette.countdown(row.entry.color))
                        .lineLimit(1)
                }
                Text(row.entry.title)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Palette.ink)
                    .lineLimit(2)
                Group {
                    Text(row.time)
                    if showPlace, let place = row.entry.place {
                        Text(place)
                    }
                }
                .font(.system(size: 13))
                .foregroundStyle(Palette.dim)
                .lineLimit(1)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// One entry in a list: title, then time and where it is filed. A tap opens it.
private struct AgendaRow: View {
    static let height: CGFloat = 38

    let row: AgendaMoment.Row
    let titleSize: CGFloat
    /// "Tomorrow" — said in place of where the entry is filed.
    let dayNote: String?

    var body: some View {
        Link(destination: row.link) {
            HStack(spacing: 8) {
                ColorBar(color: row.entry.color)
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 5) {
                        if row.entry.task {
                            RoundedRectangle(cornerRadius: 4)
                                .strokeBorder(Palette.ink.opacity(0.55), lineWidth: 1.5)
                                .frame(width: 13, height: 13)
                        }
                        Text(row.entry.title)
                            .font(.system(size: titleSize, weight: .semibold))
                            .foregroundStyle(Palette.ink)
                    }
                    Text(detail).font(.system(size: 12))
                }
                .lineLimit(1)
                Spacer(minLength: 0)
            }
            .frame(height: Self.height)
        }
    }

    private var detail: AttributedString {
        var parts: [String] = []
        if let dayNote { parts.append(dayNote) }
        parts.append(row.time)
        if row.entry.task { parts.append(String(localized: "widget.task")) }
        if dayNote == nil, let place = row.entry.place { parts.append(place) }

        var rest = AttributedString(parts.joined(separator: " · "))
        rest.foregroundColor = Palette.dim
        guard let countdown = row.countdown else { return rest }

        var lead = AttributedString(countdown)
        lead.foregroundColor = Palette.countdown(row.entry.color)
        lead.font = .system(size: 12, weight: .semibold)
        var dot = AttributedString(" · ")
        dot.foregroundColor = Palette.dim
        return lead + dot + rest
    }
}

/// Nothing to list: either nothing is coming up, or the app has not run yet.
private struct NothingAhead: View {
    let moment: AgendaMoment
    let hint: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(moment.hasData ? "widget.empty" : "widget.openApp")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Palette.ink)
            if hint, moment.hasData {
                Text("widget.emptyHint")
                    .font(.system(size: 13))
                    .foregroundStyle(Palette.dim)
            }
        }
    }
}
