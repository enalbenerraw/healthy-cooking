import Foundation

// Local mirrors of the endpoint's JSON contract (endpoint/src/server.ts), the
// same way site/src/scripts/api.ts mirrors it for the browser. Decoded with
// `.convertFromSnakeCase`, so `protein_g` arrives as `proteinG`.

enum MealType: String, Codable, CaseIterable, Sendable {
    case breakfast, lunch, dinner, snack
}

struct MealRow: Codable, Hashable, Sendable {
    var timestamp: String
    var mealType: MealType
    var item: String
    var qty: Double
    var unit: String
    var grams: Double
    var kcal: Double?
    var proteinG: Double?
    var carbsG: Double?
    var fatG: Double?
    var fiberG: Double?
    var fdcId: Int?
    var fdcDescription: String?
    var rawTranscript: String
}

struct DayTotals: Codable, Hashable, Sendable {
    var kcal: Double
    var proteinG: Double
    var carbsG: Double
    var fatG: Double
    var fiberG: Double
    /// Rows counted in the totals.
    var itemCount: Int
    /// Rows with no FDC match, counted as 0 so the total is a floor.
    var missingNutrition: Int
}

struct DailyTargets: Codable, Hashable, Sendable {
    var kcal: Double
    var proteinG: Double
    var carbsG: Double
    var fatG: Double
    var fiberG: Double
}

/// `GET /today`: only the local day's rows, with totals and targets.
struct TodayResponse: Codable, Sendable {
    var date: String
    var rows: [MealRow]
    var totals: DayTotals
    var targets: DailyTargets
    var text: String
}

struct HealthResponse: Codable, Sendable {
    var ok: Bool
    var service: String
}

struct APIErrorBody: Codable, Sendable {
    var error: String
}

enum JSONCoding {
    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        return d
    }()

    static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.keyEncodingStrategy = .convertToSnakeCase
        return e
    }()
}
