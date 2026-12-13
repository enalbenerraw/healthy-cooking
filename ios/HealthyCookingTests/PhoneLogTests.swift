import Foundation
import Testing
@testable import HealthyCooking

@MainActor
struct PhoneLogTests {
    @Test func todayTotalsOnlyTodaysRowsAndFlagsMisses() throws {
        let log = try PhoneLog(inMemory: true)
        var miss = RowEditTests.fdcRow()
        miss.item = "mystery tea"
        miss.kcal = nil
        miss.proteinG = nil
        try log.add([RowEditTests.fdcRow(), RowEditTests.recipeRow(), miss])
        try log.add([RowEditTests.fdcRow()], at: .now.addingTimeInterval(-2 * 86_400))

        let today = try log.today(targets: TargetsStore.fdaDailyValues)
        #expect(today.rows.count == 3)
        #expect(today.totals.itemCount == 3)
        #expect(today.totals.missingNutrition == 1)
        #expect(today.totals.kcal == 330 + 523)
        #expect(today.targets.kcal == 2000)
        #expect(today.date == PhoneLog.dayString(.now))
    }

    @Test func keepsNullNutritionNull() throws {
        let log = try PhoneLog(inMemory: true)
        try log.add([RowEditTests.recipeRow()])
        let row = try #require(try log.rows().first)
        #expect(row.fdcId == nil)
        #expect(row.kcal == 523)
    }

    @Test func deleteRemovesOneMatchingItem() throws {
        let log = try PhoneLog(inMemory: true)
        try log.add([RowEditTests.fdcRow(), RowEditTests.fdcRow(), RowEditTests.recipeRow()])
        let rows = try log.rows()
        try log.delete(rows[0])
        #expect(try log.rows().count == 2)
    }

    @Test func targetsDefaultToFDADailyValuesAndPersist() {
        let store = TargetsStore(key: "test-targets-\(UUID())")
        #expect(store.load() == TargetsStore.fdaDailyValues)
        var mine = store.load()
        mine.proteinG = 120
        store.save(mine)
        #expect(store.load().proteinG == 120)
        UserDefaults(suiteName: PhoneLog.appGroup)?.removeObject(forKey: store.key)
    }
}
