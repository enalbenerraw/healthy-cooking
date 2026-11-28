import Foundation
import Testing
@testable import HealthyCooking

/// The app decodes the live API's JSON; these fixtures match the shapes in
/// endpoint/src/server.ts so a contract change fails here first.
struct ModelsTests {
    static let todayJSON = Data("""
    {
      "date": "2026-11-28",
      "rows": [
        {
          "timestamp": "2026-11-28T17:00:00.000Z",
          "meal_type": "lunch",
          "item": "chicken breast",
          "qty": 1,
          "unit": "breast",
          "grams": 200,
          "kcal": 330,
          "protein_g": 62,
          "carbs_g": 0,
          "fat_g": 7.2,
          "fiber_g": 0,
          "fdc_id": 171477,
          "fdc_description": "Chicken, broiler, breast",
          "raw_transcript": "chicken for lunch"
        },
        {
          "timestamp": "2026-11-28T17:00:00.000Z",
          "meal_type": "lunch",
          "item": "mystery sauce",
          "qty": 2,
          "unit": "tbsp",
          "grams": 30,
          "kcal": null,
          "protein_g": null,
          "carbs_g": null,
          "fat_g": null,
          "fiber_g": null,
          "fdc_id": null,
          "fdc_description": null,
          "raw_transcript": "chicken for lunch"
        }
      ],
      "totals": { "kcal": 330, "protein_g": 62, "carbs_g": 0, "fat_g": 7.2, "fiber_g": 0, "itemCount": 2, "missingNutrition": 1 },
      "targets": { "kcal": 2400, "protein_g": 100, "carbs_g": 320, "fat_g": 80, "fiber_g": 34 },
      "text": "📅 Sat, Nov 28, 2026"
    }
    """.utf8)

    @Test func decodesTodayResponse() throws {
        let today = try JSONCoding.decoder.decode(TodayResponse.self, from: Self.todayJSON)
        #expect(today.date == "2026-11-28")
        #expect(today.rows.count == 2)
        #expect(today.rows[0].mealType == .lunch)
        #expect(today.rows[0].proteinG == 62)
        #expect(today.rows[0].fdcId == 171477)
        #expect(today.rows[1].kcal == nil)
        #expect(today.totals.itemCount == 2)
        #expect(today.totals.missingNutrition == 1)
        #expect(today.targets.kcal == 2400)
    }

    @Test func mealRowRoundTripsToSnakeCase() throws {
        let today = try JSONCoding.decoder.decode(TodayResponse.self, from: Self.todayJSON)
        let encoded = try JSONCoding.encoder.encode(today.rows[0])
        let object = try #require(try JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        // /commit validates these exact keys (isMealRow in server.ts).
        #expect(object["meal_type"] as? String == "lunch")
        #expect(object["timestamp"] as? String == "2026-11-28T17:00:00.000Z")
        #expect(object["protein_g"] as? Double == 62)
        #expect(object["raw_transcript"] as? String == "chicken for lunch")
    }

    @Test func connectionRequiresHTTPSAndToken() {
        #expect(ConnectionSettings(baseURLString: "https://x.run.app", token: "t").isComplete)
        #expect(!ConnectionSettings(baseURLString: "http://x.run.app", token: "t").isComplete)
        #expect(!ConnectionSettings(baseURLString: "https://x.run.app", token: "  ").isComplete)
        #expect(!ConnectionSettings(baseURLString: "not a url", token: "t").isComplete)
    }

    @Test func headingFormatsCalendarDate() {
        #expect(TodayView.heading(for: "2026-11-28").contains("28"))
        #expect(TodayView.heading(for: "garbage") == "garbage")
    }
}

/// The amount-edit math: scale from the original prepared row, keep qty and
/// grams together, keep nulls null, and match the tracker's rounding.
struct RowEditTests {
    static func fdcRow() -> MealRow {
        MealRow(timestamp: "2026-11-28T17:00:00.000Z", mealType: .lunch, item: "chicken breast",
                qty: 1, unit: "breast", grams: 200, kcal: 330, proteinG: 62, carbsG: 0, fatG: 7.2,
                fiberG: nil, fdcId: 171477, fdcDescription: "Chicken, broiler, breast", rawTranscript: "chicken")
    }

    static func recipeRow() -> MealRow {
        MealRow(timestamp: "2026-11-28T17:00:00.000Z", mealType: .dinner, item: "Lentil bowl",
                qty: 1, unit: "serving", grams: 412.5, kcal: 523, proteinG: 24.3, carbsG: 70.1, fatG: 14.8,
                fiberG: 18.2, fdcId: nil, fdcDescription: nil, rawTranscript: "my lentil bowl")
    }

    @Test func unchangedRowIsReturnedAsIs() {
        #expect(RowEdit(original: Self.fdcRow()).row == Self.fdcRow())
    }

    @Test func gramsEditScalesNutrientsAndQty() {
        var edit = RowEdit(original: Self.fdcRow())
        edit.amount = 300
        let r = edit.row
        #expect(r.grams == 300)
        #expect(r.qty == 1.5)
        #expect(r.kcal == 495)
        #expect(r.proteinG == 93)
        #expect(r.fatG == 10.8)
        #expect(r.fiberG == nil)
        #expect(r.fdcId == 171477)
    }

    @Test func repeatedEditsDoNotCompoundRounding() {
        var edit = RowEdit(original: Self.fdcRow())
        edit.amount = 133
        edit.amount = 77
        edit.amount = 200
        #expect(edit.row == Self.fdcRow())
    }

    @Test func recipeRowsScaleByServings() {
        var edit = RowEdit(original: Self.recipeRow())
        #expect(edit.isRecipe)
        #expect(edit.amountUnit == "servings")
        edit.amount = 1.5
        let r = edit.row
        #expect(r.qty == 1.5)
        #expect(r.grams == 618.8)
        #expect(r.kcal == 785) // whole kcal, like buildRecipeRow
        #expect(r.proteinG == 36.5)
    }

    @Test func zeroGramRowIsNotEditable() {
        var row = Self.fdcRow()
        row.grams = 0
        var edit = RowEdit(original: row)
        #expect(!edit.isEditable)
        edit.amount = 100
        #expect(edit.factor == 1)
    }

    @Test func batchMealTypeOverridesEveryRow() throws {
        let response = PrepareResponse(rows: [Self.fdcRow(), Self.recipeRow()], misses: [], summary: "")
        var meal = PreparedMeal(transcript: "chicken and lentils", response: response)
        #expect(meal.mealType == .lunch)
        meal.mealType = .dinner
        #expect(meal.rowsToCommit.allSatisfy { $0.mealType == .dinner })
    }

    @Test func commitBodyWritesExplicitNulls() throws {
        let body = CommitRequest(rows: [Self.fdcRow()], test: true)
        let json = try #require(String(data: try JSONCoding.encoder.encode(body), encoding: .utf8))
        #expect(json.contains("\"fiber_g\":null"))
        #expect(json.contains("\"test\":true"))
        #expect(json.contains("\"meal_type\":\"lunch\""))
    }
}
