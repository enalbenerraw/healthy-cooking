import Foundation

/// One prepared row plus the user's amount edit. Nutrition is always derived
/// from the row exactly as /prepare returned it, never from a previously
/// edited row, so repeated edits can't compound rounding.
struct RowEdit: Identifiable, Hashable, Sendable {
    let id = UUID()
    let original: MealRow
    /// Multiplier on the original amount. 1 means unchanged.
    var factor: Double = 1

    /// Recipe rows (from buildRecipeRow) have no USDA entry and are counted in
    /// servings; everything else is an FDC row counted in grams.
    var isRecipe: Bool { original.fdcId == nil && original.unit == "serving" }

    /// Editable only if there is a positive base to scale from.
    var isEditable: Bool { isRecipe ? original.qty > 0 : original.grams > 0 }

    /// The amount shown in the editor: servings for recipes, grams otherwise.
    var amount: Double {
        get { (isRecipe ? original.qty : original.grams) * factor }
        set {
            let base = isRecipe ? original.qty : original.grams
            guard base > 0, newValue > 0 else { return }
            factor = newValue / base
        }
    }

    var amountUnit: String { isRecipe ? "servings" : "g" }

    /// The row to commit. qty and grams move together so the Sheet never says
    /// "2 piece, 300 g" after an edit. Null nutrients stay null.
    var row: MealRow {
        guard factor != 1 else { return original }
        var r = original
        r.qty = Self.round1(original.qty * factor)
        r.grams = Self.round1(original.grams * factor)
        // Same precision the tracker writes: FDC rows round every nutrient to
        // 0.1 (fdc.ts scale); recipe rows round kcal to a whole number.
        r.kcal = original.kcal.map { isRecipe ? ($0 * factor).rounded() : Self.round1($0 * factor) }
        r.proteinG = original.proteinG.map { Self.round1($0 * factor) }
        r.carbsG = original.carbsG.map { Self.round1($0 * factor) }
        r.fatG = original.fatG.map { Self.round1($0 * factor) }
        r.fiberG = original.fiberG.map { Self.round1($0 * factor) }
        return r
    }

    static func round1(_ value: Double) -> Double { (value * 10).rounded() / 10 }
}

extension MealRow {
    /// Where the nutrition came from, so a wrong USDA match ("potato salad"
    /// matched to "Salad dressing, coleslaw") is visible before logging.
    var nutritionSource: String {
        if let fdcDescription { return "USDA: \(fdcDescription)" }
        if fdcId == nil && unit == "serving" { return "Your recipe" }
        return "No USDA match"
    }

    /// True when some word of what was said is missing from the USDA
    /// description, which is when the match is worth a double check. USDA
    /// names are comma-inverted ("Chicken, broiler, breast"), so this compares
    /// words, not the whole phrase, and ignores a plural in either direction
    /// ("eggs" vs "Egg", "banana" vs "Bananas").
    var matchDiffersFromItem: Bool {
        guard let fdcDescription else { return false }
        let stems = { (s: String) in
            s.lowercased().split { !$0.isLetter }.map { word in
                word.count > 3 && word.hasSuffix("s") ? String(word.dropLast()) : String(word)
            }
        }
        let usda = Set(stems(fdcDescription))
        return stems(item).contains { !usda.contains($0) }
    }
}

/// The batch being reviewed before /commit.
struct PreparedMeal: Sendable {
    var transcript: String
    var edits: [RowEdit]
    var misses: [String]
    /// One meal type for the whole batch. The parser falls back to "snack"
    /// when it can't tell, so the user can correct it once here.
    var mealType: MealType
    /// From the gate's cap; nil on your own server.
    var parsesLeft: Int?

    init(transcript: String, response: PrepareResponse) {
        self.transcript = transcript
        edits = response.rows.map { RowEdit(original: $0) }
        misses = response.misses
        parsesLeft = response.parsesLeft
        mealType = response.rows.first?.mealType ?? .snack
    }

    var rowsToCommit: [MealRow] {
        edits.map { edit in
            var r = edit.row
            r.mealType = mealType
            return r
        }
    }

    var totalKcal: Double { rowsToCommit.reduce(0) { $0 + ($1.kcal ?? 0) } }
    var totalProtein: Double { rowsToCommit.reduce(0) { $0 + ($1.proteinG ?? 0) } }
}
