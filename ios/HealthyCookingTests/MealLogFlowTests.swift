import Foundation
import Testing
@testable import HealthyCooking

/// Ordering and safety of the Siri logging sequence, with fake side effects.
struct MealLogFlowTests {
    actor Recorder {
        var events: [String] = []
        var committed: [[MealRow]] = []
        func log(_ e: String) { events.append(e) }
        func commit(_ rows: [MealRow]) { committed.append(rows); events.append("commit") }
    }

    struct Declined: Error {}

    static func prepared(_ rows: [MealRow] = [RowEditTests.fdcRow()], misses: [String] = []) -> PrepareResponse {
        PrepareResponse(rows: rows, misses: misses, summary: "")
    }

    static func todayResponse() throws -> TodayResponse {
        try JSONCoding.decoder.decode(TodayResponse.self, from: ModelsTests.todayJSON)
    }

    func flow(_ r: Recorder, prepared: PrepareResponse = prepared(), confirms: Bool = true) -> MealLogFlow {
        MealLogFlow(
            // A person takes seconds to answer; the background read lands first.
            ask: { await r.log("ask"); try await Task.sleep(for: .milliseconds(100)); return "chicken for lunch" },
            prepare: { await r.log("prepare:\($0)"); return prepared },
            confirm: { _ in await r.log("confirm"); if !confirms { throw Declined() } },
            commit: { await r.commit($0) },
            today: { await r.log("today"); return try Self.todayResponse() }
        )
    }

    @Test func asksWhenNoMealWasSpokenThenCommitsOnce() async throws {
        let r = Recorder()
        let outcome = try await flow(r).run(meal: nil)
        let events = await r.events
        #expect(events.contains("ask"))
        #expect(events.contains("prepare:chicken for lunch"))
        #expect(events.firstIndex(of: "confirm")! < events.firstIndex(of: "commit")!)
        #expect(await r.committed.count == 1)
        guard case let .logged(text) = outcome else { Issue.record("expected logged"); return }
        // 330 already logged + 330 from this meal: the total is computed from
        // the read taken before confirming, not a second read afterwards.
        #expect(text.contains("Today: 660 of 2400 calories, 124 of 100 grams of protein."))
        #expect(events.filter { $0 == "today" }.count == 1)
        #expect(events.last == "commit", "nothing may run after the write")
    }

    @Test func skipsAskingWhenMealWasGiven() async throws {
        let r = Recorder()
        _ = try await flow(r).run(meal: "  two eggs  ")
        let events = await r.events
        #expect(!events.contains("ask"))
        #expect(events.contains("prepare:two eggs"))
    }

    @Test func declineNeverWrites() async throws {
        let r = Recorder()
        await #expect(throws: Declined.self) { try await flow(r, confirms: false).run(meal: "eggs") }
        #expect(await r.committed.isEmpty)
    }

    @Test func emptyPrepareNeverConfirmsOrWrites() async throws {
        let r = Recorder()
        let outcome = try await flow(r, prepared: Self.prepared([])).run(meal: "hmm")
        #expect(outcome == .nothingToLog)
        #expect(!(await r.events).contains("confirm"))
        #expect(await r.committed.isEmpty)
    }

    @Test func confirmationReadsItemsMacrosAndMisses() {
        let text = MealLogFlow.confirmation(for: Self.prepared(misses: ["mystery sauce"]))
        #expect(text.hasPrefix("Lunch: chicken breast, 200 grams."))
        #expect(text.contains("330 calories, 62 grams of protein."))
        #expect(text.contains("No nutrition match for mystery sauce"))
        #expect(text.hasSuffix("Log it?"))
    }

    @Test func failedTodayReadStillLogs() async throws {
        let r = Recorder()
        var f = flow(r)
        f.today = { throw URLError(.timedOut) }
        let outcome = try await f.run(meal: "eggs")
        #expect(outcome == .logged("Logged 1 item."))
        #expect(await r.committed.count == 1)
    }

    @Test func slowTodayReadIsNeverAwaitedAfterTheWrite() async throws {
        let r = Recorder()
        var f = flow(r)
        f.today = { try await Task.sleep(for: .seconds(60)); return try Self.todayResponse() }
        let clock = ContinuousClock()
        let start = clock.now
        let outcome = try await f.run(meal: "eggs")
        #expect(clock.now - start < .seconds(2))
        #expect(outcome == .logged("Logged 1 item."))
    }

    @Test func readsBackMatchesThatDontLookLikeWhatWasSaid() {
        var potato = RowEditTests.fdcRow()
        potato.item = "potato salad"
        potato.fdcDescription = "Salad dressing, coleslaw"
        var mayo = RowEditTests.fdcRow()
        mayo.item = "mayonnaise"
        mayo.fdcDescription = "Mayonnaise dressing, no cholesterol"
        let text = MealLogFlow.confirmation(for: Self.prepared([potato, mayo]))
        #expect(text.contains("potato salad, 200 grams, matched to Salad dressing, coleslaw"))
        #expect(text.contains("mayonnaise, 200 grams."))
        #expect(!text.contains("matched to Mayonnaise"))
    }

    @Test func nutritionSourceLabels() {
        #expect(RowEditTests.fdcRow().nutritionSource == "USDA: Chicken, broiler, breast")
        #expect(RowEditTests.recipeRow().nutritionSource == "Your recipe")
        var miss = RowEditTests.fdcRow()
        miss.fdcId = nil
        miss.fdcDescription = nil
        #expect(miss.nutritionSource == "No USDA match")
        #expect(!RowEditTests.fdcRow().matchDiffersFromItem) // "chicken breast" vs "Chicken, broiler, breast"
        var eggs = RowEditTests.fdcRow()
        eggs.item = "eggs"
        eggs.fdcDescription = "Egg, whole, cooked, scrambled"
        #expect(!eggs.matchDiffersFromItem)
        var banana = RowEditTests.fdcRow()
        banana.item = "banana"
        banana.fdcDescription = "Bananas, raw"
        #expect(!banana.matchDiffersFromItem)
        var aspic = RowEditTests.fdcRow()
        aspic.item = "tomato aspic"
        aspic.fdcDescription = "Tomato, roma"
        #expect(aspic.matchDiffersFromItem)
    }
}
