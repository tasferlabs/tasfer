import Foundation

/// The saved list as seen at one moment: what is still ahead, grouped by day
/// and worded for the rows. Everything a view needs, so the views only lay out.
struct AgendaMoment {
    struct Row: Identifiable, Hashable {
        let entry: WidgetAgenda.Entry
        /// "In 20 min" or "Now" — on the next entry only.
        let countdown: String?
        /// "10:00 – 11:30", "16:00", or "All day".
        let time: String
        /// "10:00" — the start alone; empty for an all-day entry.
        let startClock: String
        var id: String { entry.id }
        var link: URL { WidgetLinks.open(route: entry.route) }
    }

    struct Day: Identifiable, Hashable {
        let start: Date
        /// "Today", "Tomorrow", or the weekday.
        let title: String
        /// "Tue, Dec 8", or "Dec 10" under a weekday's name — empty for today.
        let date: String
        let rows: [Row]
        var id: Date { start }
    }

    let now: Date
    /// False before the app has saved a list.
    let hasData: Bool
    let days: [Day]

    var rows: [Row] { days.flatMap(\.rows) }
    var next: Row? { days.first?.rows.first }
    /// The day the next entry is on, when that day is today.
    var today: Day? {
        guard let first = days.first, calendar.isDate(first.start, inSameDayAs: now) else {
            return nil
        }
        return first
    }

    private let calendar: Calendar

    init(agenda: WidgetAgenda?, now: Date) {
        self.now = now
        self.hasData = agenda != nil

        // Gregorian whatever the phone is set to, as the app's calendar is.
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = agenda.flatMap { TimeZone(identifier: $0.timeZone) } ?? .current
        self.calendar = calendar
        let words = AgendaWords(calendar: calendar, hour12: agenda?.hour12)

        let ahead = (agenda?.entries ?? [])
            // A task or a zero-length event stays until its minute has passed.
            .filter { max($0.endDate, $0.startDate.addingTimeInterval(60)) > now }
            .sorted { ($0.start, $0.id) < ($1.start, $1.id) }

        // The countdown goes on the first entry with a time of its own.
        let counted = ahead.first { !$0.allDay }?.id

        var days: [Day] = []
        var bucket: [Row] = []
        var bucketDay: Date?
        func flush() {
            guard let day = bucketDay, !bucket.isEmpty else { return }
            days.append(
                Day(
                    start: day, title: words.dayTitle(day, now: now),
                    date: words.dayDate(day, now: now), rows: bucket))
            bucket = []
        }
        for entry in ahead {
            // An entry already under way belongs to today, not the day it began.
            let day = calendar.startOfDay(for: max(entry.startDate, now))
            if day != bucketDay {
                flush()
                bucketDay = day
            }
            bucket.append(
                Row(
                    entry: entry,
                    countdown: entry.id == counted ? words.countdown(entry, now: now) : nil,
                    time: words.time(entry),
                    startClock: entry.allDay ? "" : words.clock(entry.startDate)))
        }
        flush()
        self.days = days
    }

    /// The moments the picture changes over the next day: each minute of the
    /// hour before an entry starts (the countdown), each start and end, each
    /// midnight, and a slower tick in between.
    static func ticks(agenda: WidgetAgenda?, from now: Date) -> [Date] {
        let horizon = now.addingTimeInterval(24 * 3600)
        var dates: Set<Date> = [now]
        let firstMinute = Date(
            timeIntervalSince1970: (now.timeIntervalSince1970 / 60).rounded(.up) * 60)

        for step in stride(from: 0.0, to: 24 * 3600, by: 900) {
            dates.insert(firstMinute.addingTimeInterval(step))
        }
        for entry in agenda?.entries ?? [] {
            for date in [entry.startDate, entry.endDate] where date > now && date <= horizon {
                dates.insert(date)
            }
            guard !entry.allDay, entry.startDate > now, entry.startDate <= horizon else {
                continue
            }
            for minute in 1...60 {
                let date = entry.startDate.addingTimeInterval(Double(-minute) * 60)
                if date > now { dates.insert(date) }
            }
        }
        var calendar = Calendar.current
        calendar.timeZone = agenda.flatMap { TimeZone(identifier: $0.timeZone) } ?? .current
        if let midnight = calendar.date(
            byAdding: .day, value: 1, to: calendar.startOfDay(for: now))
        {
            dates.insert(midnight)
        }
        return Array(dates.sorted().prefix(400))
    }
}

/// The wording of days, times and countdowns, in the widget's language and the
/// app's own zone and clock.
struct AgendaWords {
    private let calendar: Calendar
    private let timeFormat: DateFormatter
    private let weekday: DateFormatter
    private let shortDate: DateFormatter
    private let monthDay: DateFormatter
    private let duration: DateComponentsFormatter

    init(calendar: Calendar, hour12: Bool?) {
        self.calendar = calendar
        // Western digits in every language, as the app writes them.
        // Set through components: the identifier may already carry keywords
        // (a region override, a calendar), and adding one by hand drops them all.
        var parts = Locale.Components(locale: .current)
        parts.numberingSystem = Locale.NumberingSystem("latn")
        parts.calendar = .gregorian
        let locale = Locale(components: parts)

        func formatter(_ template: String) -> DateFormatter {
            let f = DateFormatter()
            f.locale = locale
            f.calendar = calendar
            f.timeZone = calendar.timeZone
            f.setLocalizedDateFormatFromTemplate(template)
            return f
        }
        switch hour12 {
        case .some(true): timeFormat = formatter("hmma")
        case .some(false): timeFormat = formatter("HHmm")
        case .none: timeFormat = formatter("jmm")
        }
        weekday = formatter("EEEE")
        shortDate = formatter("EEEMMMd")
        monthDay = formatter("MMMd")

        var durationCalendar = calendar
        durationCalendar.locale = locale
        duration = DateComponentsFormatter()
        duration.calendar = durationCalendar
        duration.unitsStyle = .short
        duration.allowedUnits = [.hour, .minute]
    }

    private func isTomorrow(_ day: Date, now: Date) -> Bool {
        guard let tomorrow = calendar.date(byAdding: .day, value: 1, to: now) else { return false }
        return calendar.isDate(day, inSameDayAs: tomorrow)
    }

    func dayTitle(_ day: Date, now: Date) -> String {
        if calendar.isDate(day, inSameDayAs: now) { return String(localized: "widget.today") }
        if isTomorrow(day, now: now) { return String(localized: "widget.tomorrow") }
        return weekday.string(from: day)
    }

    /// The date beside a day's title. A title that is already the weekday
    /// gets the date without it.
    func dayDate(_ day: Date, now: Date) -> String {
        if calendar.isDate(day, inSameDayAs: now) { return "" }
        return (isTomorrow(day, now: now) ? shortDate : monthDay).string(from: day)
    }

    func clock(_ date: Date) -> String { timeFormat.string(from: date) }

    func time(_ entry: WidgetAgenda.Entry) -> String {
        if entry.allDay { return String(localized: "widget.allDay") }
        let start = clock(entry.startDate)
        guard entry.end > entry.start else { return start }
        return "\(start) – \(clock(entry.endDate))"
    }

    /// "Now" while the entry runs, "In 20 min" for the day before it starts.
    func countdown(_ entry: WidgetAgenda.Entry, now: Date) -> String? {
        if entry.startDate <= now { return String(localized: "widget.now") }
        let minutes = Int((entry.startDate.timeIntervalSince(now) / 60).rounded(.up))
        guard minutes <= 24 * 60, let text = duration.string(from: Double(minutes) * 60) else {
            return nil
        }
        return String(format: String(localized: "widget.startsIn"), text)
    }
}
