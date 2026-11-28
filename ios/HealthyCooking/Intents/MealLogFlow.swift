import Foundation
import Synchronization

/// The voice logging sequence behind the Siri intent, with every side effect
/// injected so the ordering is unit-testable:
/// read today (in the background) → ask what was eaten → /prepare → confirm
/// → /commit once. Nothing but the write happens after confirmation: Siri
/// gives up on slow intents, and a 31 s commit-then-read already hit that.
struct MealLogFlow: Sendable {
    var ask: @Sendable () async throws -> String
    var prepare: @Sendable (String) async throws -> PrepareResponse
    /// Throws if the user declines; nothing is written in that case.
    var confirm: @Sendable (String) async throws -> Void
    var commit: @Sendable ([MealRow]) async throws -> Void
    /// Started first, so it also absorbs a Cloud Run cold start (~11 s) while
    /// the user is still answering. The spoken running total is this plus
    /// the meal just logged.
    var today: @Sendable () async throws -> TodayResponse

    enum Outcome: Equatable, Sendable {
        case logged(String)
        case nothingToLog
    }

    func run(meal initial: String?) async throws -> Outcome {
        // Whatever the read has produced by the time the write finishes; it is
        // never awaited after confirmation.
        let before = Mutex<TodayResponse?>(nil)
        let reading = Task { [today] in
            if let day = try? await today() { before.withLock { $0 = day } }
        }
        defer { reading.cancel() }

        let said = initial?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let transcript = said.isEmpty ? try await ask() : said
        let prepared = try await prepare(transcript)
        guard !prepared.rows.isEmpty else { return .nothingToLog }

        try await confirm(Self.confirmation(for: prepared))
        // One attempt only: /commit isn't idempotent.
        try await commit(prepared.rows)
        return .logged(Self.logged(prepared, before: before.withLock { $0 }))
    }

    // MARK: Spoken text

    static func confirmation(for prepared: PrepareResponse) -> String {
        let meal = prepared.rows.first?.mealType.rawValue.capitalized ?? "Meal"
        let items = prepared.rows
            .map { row in
                let said = "\(row.item), \(Int(row.grams.rounded())) grams"
                // Read the USDA food aloud only when it isn't obviously the
                // same thing, so a bad match can be declined.
                guard row.matchDiffersFromItem, let usda = row.fdcDescription else { return said }
                return "\(said), matched to \(usda)"
            }
            .joined(separator: "; ")
        let kcal = Int(prepared.rows.reduce(0) { $0 + ($1.kcal ?? 0) }.rounded())
        let protein = Int(prepared.rows.reduce(0) { $0 + ($1.proteinG ?? 0) }.rounded())
        var text = "\(meal): \(items). \(kcal) calories, \(protein) grams of protein."
        if !prepared.misses.isEmpty {
            text += " No nutrition match for \(prepared.misses.joined(separator: ", ")), so it logs blank."
        }
        return text + " Log it?"
    }

    /// `before` is today as read before this meal was logged; nil if that
    /// read failed or hadn't finished, in which case only the count is said.
    static func logged(_ prepared: PrepareResponse, before: TodayResponse?) -> String {
        let count = prepared.rows.count
        let head = "Logged \(count) item\(count == 1 ? "" : "s")."
        guard let before else { return head }
        let mealKcal = prepared.rows.reduce(0) { $0 + ($1.kcal ?? 0) }
        let mealProtein = prepared.rows.reduce(0) { $0 + ($1.proteinG ?? 0) }
        let kcal = Int((before.totals.kcal + mealKcal).rounded())
        let kcalTarget = Int(before.targets.kcal.rounded())
        let protein = Int((before.totals.proteinG + mealProtein).rounded())
        let proteinTarget = Int(before.targets.proteinG.rounded())
        return "\(head) Today: \(kcal) of \(kcalTarget) calories, \(protein) of \(proteinTarget) grams of protein."
    }
}
