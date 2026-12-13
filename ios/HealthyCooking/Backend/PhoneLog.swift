import Foundation
import SwiftData

/// One logged item on this phone. The row is kept as the same JSON the server
/// returns, so nutrition stays exactly as USDA gave it (nulls included).
@Model
final class LoggedItem {
    var loggedAt: Date
    var row: Data

    init(loggedAt: Date, row: Data) {
        self.loggedAt = loggedAt
        self.row = row
    }
}

/// The App Store app's food log: on this phone only, never sent anywhere.
/// Stored in the App Group container so the Today widget can read it.
@MainActor
final class PhoneLog {
    nonisolated static let appGroup = "group.com.thedigitalwell.HealthyCooking"

    let container: ModelContainer
    private var context: ModelContext { container.mainContext }

    init(inMemory: Bool = false) throws {
        container = try ModelContainer(
            for: LoggedItem.self,
            configurations: ModelConfiguration(
                isStoredInMemoryOnly: inMemory,
                groupContainer: inMemory ? .none : .identifier(Self.appGroup)
            )
        )
    }

    func add(_ rows: [MealRow], at date: Date = .now) throws {
        let stamp = date.ISO8601Format()
        for var row in rows {
            row.timestamp = stamp
            context.insert(LoggedItem(loggedAt: date, row: try JSONCoding.encoder.encode(row)))
        }
        try context.save()
    }

    /// Removes one logged item equal to `row` (items logged together share a
    /// timestamp, so the whole row is compared).
    func delete(_ row: MealRow, on day: Date = .now) throws {
        guard let match = try items(on: day).first(where: { (try? decode($0)) == row }) else { return }
        context.delete(match)
        try context.save()
    }

    func rows(on day: Date = .now) throws -> [MealRow] {
        try items(on: day).map(decode)
    }

    func today(targets: DailyTargets, now: Date = .now) throws -> TodayResponse {
        let rows = try rows(on: now)
        return TodayResponse(date: Self.dayString(now), rows: rows, totals: Self.totals(rows), targets: targets)
    }

    static func totals(_ rows: [MealRow]) -> DayTotals {
        DayTotals(
            kcal: rows.reduce(0) { $0 + ($1.kcal ?? 0) },
            proteinG: rows.reduce(0) { $0 + ($1.proteinG ?? 0) },
            carbsG: rows.reduce(0) { $0 + ($1.carbsG ?? 0) },
            fatG: rows.reduce(0) { $0 + ($1.fatG ?? 0) },
            fiberG: rows.reduce(0) { $0 + ($1.fiberG ?? 0) },
            itemCount: rows.count,
            missingNutrition: rows.filter { $0.kcal == nil }.count
        )
    }

    private func items(on day: Date) throws -> [LoggedItem] {
        let start = Calendar.current.startOfDay(for: day)
        let end = Calendar.current.date(byAdding: .day, value: 1, to: start)!
        let descriptor = FetchDescriptor<LoggedItem>(
            predicate: #Predicate { $0.loggedAt >= start && $0.loggedAt < end },
            sortBy: [SortDescriptor(\.loggedAt)]
        )
        return try context.fetch(descriptor)
    }

    private func decode(_ item: LoggedItem) throws -> MealRow {
        try JSONCoding.decoder.decode(MealRow.self, from: item.row)
    }

    /// Local calendar date as YYYY-MM-DD, the shape `/today` uses.
    static func dayString(_ date: Date) -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }
}

/// Daily targets for the phone log, editable in Settings and shared with the
/// widget. Defaults are the FDA Daily Values on a 2,000-calorie diet.
struct TargetsStore: Sendable {
    static let fdaDailyValues = DailyTargets(kcal: 2000, proteinG: 50, carbsG: 275, fatG: 78, fiberG: 28)
    var key = "dailyTargets"

    private var defaults: UserDefaults { UserDefaults(suiteName: PhoneLog.appGroup) ?? .standard }

    func load() -> DailyTargets {
        guard let data = defaults.data(forKey: key),
              let targets = try? JSONDecoder().decode(DailyTargets.self, from: data) else { return Self.fdaDailyValues }
        return targets
    }

    func save(_ targets: DailyTargets) {
        defaults.set(try? JSONEncoder().encode(targets), forKey: key)
    }
}
