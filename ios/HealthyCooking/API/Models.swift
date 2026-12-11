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

    private enum CodingKeys: String, CodingKey {
        case timestamp, mealType, item, qty, unit, grams, kcal, proteinG, carbsG, fatG, fiberG
        case fdcId, fdcDescription, rawTranscript
    }

    /// Writes missing nutrients as explicit `null` (synthesized Codable would
    /// drop the key). The Sheet stores a miss as an empty cell, never a guess.
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(timestamp, forKey: .timestamp)
        try c.encode(mealType, forKey: .mealType)
        try c.encode(item, forKey: .item)
        try c.encode(qty, forKey: .qty)
        try c.encode(unit, forKey: .unit)
        try c.encode(grams, forKey: .grams)
        try c.encode(kcal, forKey: .kcal)
        try c.encode(proteinG, forKey: .proteinG)
        try c.encode(carbsG, forKey: .carbsG)
        try c.encode(fatG, forKey: .fatG)
        try c.encode(fiberG, forKey: .fiberG)
        try c.encode(fdcId, forKey: .fdcId)
        try c.encode(fdcDescription, forKey: .fdcDescription)
        try c.encode(rawTranscript, forKey: .rawTranscript)
    }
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

/// `GET /today`: only the local day's rows, with totals and targets. The
/// phone log builds the same shape locally (`PhoneLog.today`).
struct TodayResponse: Codable, Sendable {
    var date: String
    var rows: [MealRow]
    var totals: DayTotals
    var targets: DailyTargets
}

/// `POST /prepare` (your own server) or the gate's `/v1/parse` (the phone):
/// parsed rows, no write.
struct PrepareResponse: Codable, Sendable {
    var rows: [MealRow]
    var misses: [String]
    /// Meals left today under the gate's per-device cap (its `X-Parses-Left`
    /// header); nil from your own server, which has no cap.
    var parsesLeft: Int?
}

struct CommitRequest: Encodable, Sendable {
    var rows: [MealRow]
    var test: Bool
}

/// `POST /commit`: rows appended to the Sheet.
struct CommitResponse: Codable, Sendable {
    var ok: Bool
    var rowsAppended: Int
    var target: String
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
