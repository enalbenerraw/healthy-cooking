#if DEBUG
import Foundation

/// Store screenshots only (debug builds): launch with `-demoMeals` to fill
/// today's phone log, or `-demoReview` to open the review screen. The rows are
/// real `/prepare` output (USDA FoodData Central matches), captured
/// 2026-12-11, so the screenshots show real lookups, not invented numbers.
enum DemoData {
    static var mealsRequested: Bool { ProcessInfo.processInfo.arguments.contains("-demoMeals") }
    static var reviewRequested: Bool { ProcessInfo.processInfo.arguments.contains("-demoReview") }

    /// Breakfast, lunch, snack, dinner.
    static let meals: [[MealRow]] = (try? JSONCoding.decoder.decode([[MealRow]].self, from: Data(json.utf8))) ?? []

    /// Replaces today's phone log with the demo day.
    @MainActor
    static func seed(_ log: PhoneLog) throws {
        for row in try log.rows() { try log.delete(row) }
        let start = Calendar.current.startOfDay(for: .now)
        for (meal, hour) in zip(meals, [8, 12, 15, 19]) {
            try log.add(meal, at: start.addingTimeInterval(Double(hour) * 3600))
        }
    }

    /// The lunch, as the review screen shows it after Prepare.
    static var review: PreparedMeal {
        var meal = PreparedMeal(
            transcript: "grilled chicken breast with a cup of brown rice and steamed broccoli for lunch",
            response: PrepareResponse(rows: meals[1], misses: [])
        )
        meal.parsesLeft = 5
        return meal
    }

    private static let json = #"""
[
 [
  {
   "timestamp": "2026-12-11T13:16:48.441Z",
   "meal_type": "breakfast",
   "item": "scrambled egg",
   "qty": 2,
   "unit": "piece",
   "grams": 100,
   "kcal": 149,
   "protein_g": 10,
   "carbs_g": 1.6,
   "fat_g": 11,
   "fiber_g": 0,
   "fdc_id": 172187,
   "fdc_description": "Egg, whole, cooked, scrambled",
   "raw_transcript": "two scrambled eggs and a slice of whole wheat toast for breakfast"
  },
  {
   "timestamp": "2026-12-11T13:16:48.441Z",
   "meal_type": "breakfast",
   "item": "whole wheat bread",
   "qty": 1,
   "unit": "slice",
   "grams": 28,
   "kcal": 70.6,
   "protein_g": 3.5,
   "carbs_g": 12,
   "fat_g": 1,
   "fiber_g": 1.7,
   "fdc_id": 172688,
   "fdc_description": "Bread, whole-wheat, commercially prepared",
   "raw_transcript": "two scrambled eggs and a slice of whole wheat toast for breakfast"
  }
 ],
 [
  {
   "timestamp": "2026-12-11T13:16:53.915Z",
   "meal_type": "lunch",
   "item": "grilled chicken breast",
   "qty": 1,
   "unit": "piece",
   "grams": 170,
   "kcal": 256.7,
   "protein_g": 51.9,
   "carbs_g": 0,
   "fat_g": 5.4,
   "fiber_g": 0,
   "fdc_id": 171534,
   "fdc_description": "Chicken, broiler or fryers, breast, skinless, boneless, meat only, cooked, grilled",
   "raw_transcript": "grilled chicken breast with a cup of brown rice and steamed broccoli for lunch"
  },
  {
   "timestamp": "2026-12-11T13:16:53.915Z",
   "meal_type": "lunch",
   "item": "cooked brown rice",
   "qty": 1,
   "unit": "cup",
   "grams": 158,
   "kcal": 194.3,
   "protein_g": 4.3,
   "carbs_g": 40.4,
   "fat_g": 1.5,
   "fiber_g": 2.5,
   "fdc_id": 169704,
   "fdc_description": "Rice, brown, long-grain, cooked (Includes foods for USDA's Food Distribution Program)",
   "raw_transcript": "grilled chicken breast with a cup of brown rice and steamed broccoli for lunch"
  },
  {
   "timestamp": "2026-12-11T13:16:53.915Z",
   "meal_type": "lunch",
   "item": "steamed broccoli",
   "qty": 1,
   "unit": "cup",
   "grams": 156,
   "kcal": 54.6,
   "protein_g": 3.7,
   "carbs_g": 11.2,
   "fat_g": 0.6,
   "fiber_g": 5.1,
   "fdc_id": 169967,
   "fdc_description": "Broccoli, cooked, boiled, drained, without salt",
   "raw_transcript": "grilled chicken breast with a cup of brown rice and steamed broccoli for lunch"
  }
 ],
 [
  {
   "timestamp": "2026-12-11T13:16:59.141Z",
   "meal_type": "snack",
   "item": "apple",
   "qty": 1,
   "unit": "piece",
   "grams": 150,
   "kcal": 87.3,
   "protein_g": 0.2,
   "carbs_g": 23.6,
   "fat_g": 0.2,
   "fiber_g": 3.1,
   "fdc_id": 1750340,
   "fdc_description": "Apples, fuji, with skin, raw",
   "raw_transcript": "an apple and a handful of almonds for a snack"
  },
  {
   "timestamp": "2026-12-11T13:16:59.141Z",
   "meal_type": "snack",
   "item": "almond",
   "qty": 1,
   "unit": "handful",
   "grams": 28,
   "kcal": 162.1,
   "protein_g": 5.9,
   "carbs_g": 6,
   "fat_g": 14,
   "fiber_g": 3.5,
   "fdc_id": 170567,
   "fdc_description": "Nuts, almonds",
   "raw_transcript": "an apple and a handful of almonds for a snack"
  }
 ],
 [
  {
   "timestamp": "2026-12-11T13:17:06.923Z",
   "meal_type": "dinner",
   "item": "lentil soup",
   "qty": 1,
   "unit": "cup",
   "grams": 240,
   "kcal": 127.2,
   "protein_g": 7,
   "carbs_g": 22.8,
   "fat_g": 2.5,
   "fiber_g": 7,
   "fdc_id": 171577,
   "fdc_description": "SMART SOUP, French Lentil",
   "raw_transcript": "a bowl of lentil soup for dinner"
  }
 ]
]
"""#
}
#endif
