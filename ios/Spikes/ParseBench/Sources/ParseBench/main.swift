// A line-oriented server over Apple's on-device model. Each stdin line is a
// JSON request; each stdout line is the JSON reply with the same id.
//
//   {"id":1,"op":"parse","system":"...","prompt":"..."}
//   {"id":2,"op":"select","system":"...","prompt":"...","ids":["123","456"]}
//
// The prompts come from the tracker verbatim (run.ts imports them), so the
// only difference from the Claude path is the model and its schema encoding.
import Foundation
import FoundationModels

@Generable
enum MealType: String {
  case breakfast, lunch, dinner, snack
}

// Guide text mirrors tracker/src/parse.ts MealSchema.
@Generable
struct Item {
  @Guide(description: """
    Food item name in singular, common form (e.g. "egg", "whole wheat bread", "banana"). No brand names. \
    Spell out shorthand as the full food name ("mayo" → "mayonnaise", "PB" → "peanut butter", "OJ" → "orange juice"): the name is searched literally in USDA FoodData Central. \
    Name grains, rice, pasta, oats, beans, lentils, meat, poultry, and fish in the state they were eaten, because USDA lists raw and cooked separately and their calories per gram differ up to 3x: "brown rice" → "cooked brown rice", "oatmeal" → "cooked oatmeal", "salmon" → "cooked salmon". Keep a method or form the speaker said ("grilled chicken breast", "canned black beans", "smoked salmon").
    """)
  var name: String
  @Guide(description: "Numeric quantity. Use 1 when not stated. Treat \"a\"/\"an\" as 1.")
  var qty: Double
  @Guide(description: "Unit of measure: \"piece\" (default for countable foods like eggs, apples), \"slice\" (bread, cheese, deli meat), \"cup\", \"tbsp\", \"tsp\", \"oz\", \"g\", \"ml\", \"fl oz\".")
  var unit: String
  @Guide(description: """
    REQUIRED. Total weight in grams for this row (qty × per-unit weight). \
    Use common averages: large egg ≈ 50g, slice sandwich bread ≈ 28g, \
    slice sourdough/artisan ≈ 36g, bagel ≈ 105g, slice cheese ≈ 28g, \
    tbsp butter/oil ≈ 14g, tsp ≈ 5g, cup cooked rice ≈ 158g, \
    cup cooked pasta ≈ 140g, small apple ≈ 150g, medium banana ≈ 118g, \
    chicken breast ≈ 170g, fish fillet ≈ 113g, cup leafy greens ≈ 30g, \
    cup beverage ≈ 240g. Multiply by qty. For vague "a bowl of X" use a \
    reasonable typical serving (e.g., bowl of pasta ≈ 200g cooked). \
    For a recipe reference (recipe_slug set), still give your best \
    estimate of the served weight so the row has a grams value.
    """)
  var grams: Double
  @Guide(description: """
    If this food names one of the user's library recipes listed in the \
    prompt, the EXACT slug of that recipe (copy it verbatim from the list). \
    Otherwise null. Only set this when the food clearly refers to a listed \
    recipe (e.g. "my lentil bowl" → its slug); never invent a slug, and \
    leave it null if no recipe list was provided.
    """)
  var recipe_slug: String?
}

@Generable
struct Meal {
  @Guide(description: "Type of meal. Infer from time-of-day cues (\"had for breakfast\"), or content. Default to \"snack\" if unclear.")
  var meal_type: MealType
  @Guide(description: "Each food item the user actually said they ate.")
  var items: [Item]
}

// Variant 2: written for a small model. No example foods in the guides (the
// model copied them into meals), and weight per unit, so code multiplies.
@Generable
struct ItemV2 {
  @Guide(description: "The food exactly as described, keeping every describing word (type, variety, cooking method). No quantity or unit words.")
  var name: String
  @Guide(description: "How many units were eaten. 1 when not stated.")
  var qty: Double
  @Guide(description: "The unit spoken: piece, slice, cup, tbsp, tsp, oz, g, lb, ml, fl oz, or serving.")
  var unit: String
  @Guide(description: "Weight in grams of ONE unit of this food.")
  var grams_per_unit: Double
  @Guide(description: "The exact slug from the recipe list when the food clearly names one of those recipes, otherwise null.")
  var recipe_slug: String?
}

@Generable
struct MealV2 {
  @Guide(description: "breakfast, lunch, dinner, or snack. snack if unclear.")
  var meal_type: MealType
  @Guide(description: "One entry per food named in the description, in the order said.")
  var items: [ItemV2]
}

// Units whose weight is a fact, not an estimate.
let exactGrams: [String: Double] = ["g": 1, "gram": 1, "grams": 1, "oz": 28.35, "ounce": 28.35, "ounces": 28.35, "lb": 453.6, "pound": 453.6]

func parseV2(_ r: Request) async throws -> [String: Any] {
  let session = LanguageModelSession(instructions: r.system)
  let meal = try await session.respond(to: r.prompt, generating: MealV2.self, options: options).content
  return [
    "meal_type": meal.meal_type.rawValue,
    "items": meal.items.map { item -> [String: Any] in
      let perUnit = exactGrams[item.unit.lowercased()] ?? item.grams_per_unit
      return [
        "name": item.name, "qty": item.qty, "unit": item.unit,
        "grams": (item.qty * perUnit * 10).rounded() / 10,
        "recipe_slug": item.recipe_slug as Any? ?? NSNull(),
      ]
    },
  ]
}

struct Request: Decodable {
  let id: Int
  let op: String
  let system: String
  let prompt: String
  let ids: [String]?
}

// Greedy decoding: the shipped app would want the same answer every time.
let options = GenerationOptions(sampling: .greedy)

func parse(_ r: Request) async throws -> [String: Any] {
  let session = LanguageModelSession(instructions: r.system)
  let meal = try await session.respond(to: r.prompt, generating: Meal.self, options: options).content
  return [
    "meal_type": meal.meal_type.rawValue,
    "items": meal.items.map { item -> [String: Any] in
      [
        "name": item.name, "qty": item.qty, "unit": item.unit, "grams": item.grams,
        "recipe_slug": item.recipe_slug as Any? ?? NSNull(),
      ]
    },
  ]
}

// Mirrors tracker/src/fdc-select.ts selectionSchema: the id is constrained to
// the candidates (or "none"), so the model selects USDA data, never invents it.
func select(_ r: Request) async throws -> [String: Any] {
  let idSchema = DynamicGenerationSchema(
    name: "FdcId",
    description: "The id of the candidate that is the food that was said, or \"none\".",
    anyOf: ["none"] + (r.ids ?? []))
  let root = DynamicGenerationSchema(
    name: "Selection",
    properties: [
      .init(name: "fdc_id", description: "The id of the candidate that is the food that was said, or \"none\".", schema: idSchema),
      .init(
        name: "usda_name",
        description: "Only when fdc_id is \"none\": the USDA name to search for instead, or null.",
        schema: DynamicGenerationSchema(type: String.self), isOptional: true),
    ])
  let schema = try GenerationSchema(root: root, dependencies: [])
  let session = LanguageModelSession(instructions: r.system)
  let content = try await session.respond(to: r.prompt, schema: schema, options: options).content
  let id = try content.value(String.self, forProperty: "fdc_id")
  let name = try? content.value(String?.self, forProperty: "usda_name")
  return ["fdc_id": id, "usda_name": (name ?? nil) as Any? ?? NSNull()]
}

func reply(_ object: [String: Any]) {
  let data = try! JSONSerialization.data(withJSONObject: object)
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}

guard case .available = SystemLanguageModel.default.availability else {
  FileHandle.standardError.write("On-device model unavailable: \(SystemLanguageModel.default.availability)\n".data(using: .utf8)!)
  exit(1)
}

while let line = readLine() {
  guard let request = try? JSONDecoder().decode(Request.self, from: Data(line.utf8)) else {
    reply(["id": -1, "ok": false, "error": "bad request line"])
    continue
  }
  let start = Date()
  do {
    let result =
      request.op == "parse" ? try await parse(request)
      : request.op == "parse2" ? try await parseV2(request) : try await select(request)
    reply(["id": request.id, "ok": true, "result": result, "ms": Int(Date().timeIntervalSince(start) * 1000)])
  } catch {
    reply(["id": request.id, "ok": false, "error": String(describing: error), "ms": Int(Date().timeIntervalSince(start) * 1000)])
  }
}
