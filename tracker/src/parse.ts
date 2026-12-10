import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import type { ParsedMeal } from '@healthy-cooking/shared';
import { modelParams, requireEnv } from './config.js';
import type { RecipeRef } from './recipe.js';

// Zod schema mirroring the ParsedMeal shape from shared.
// Descriptions become part of the JSON schema sent to Claude and are
// load-bearing — they're the model's primary signal for unit/qty defaults.
const MealSchema = z.object({
  meal_type: z
    .enum(['breakfast', 'lunch', 'dinner', 'snack'])
    .describe(
      'Type of meal. Infer from time-of-day cues ("had for breakfast"), or content. Default to "snack" if unclear.',
    ),
  items: z
    .array(
      z.object({
        name: z
          .string()
          .describe(
            'Food item name in singular, common form (e.g. "egg", "whole wheat bread", "banana"). No brand names. ' +
              'Spell out shorthand as the full food name ("mayo" → "mayonnaise", "PB" → "peanut butter", "OJ" → "orange juice"): the name is searched literally in USDA FoodData Central. ' +
              'Name grains, rice, pasta, oats, beans, lentils, meat, poultry, and fish in the state they were eaten, because USDA lists raw and cooked separately and their calories per gram differ up to 3x: "brown rice" → "cooked brown rice", "oatmeal" → "cooked oatmeal", "salmon" → "cooked salmon". Keep a method or form the speaker said ("grilled chicken breast", "canned black beans", "smoked salmon").',
          ),
        qty: z
          .number()
          .describe('Numeric quantity. Use 1 when not stated. Treat "a"/"an" as 1.'),
        unit: z
          .string()
          .describe(
            'Unit of measure: "piece" (default for countable foods like eggs, apples), "slice" (bread, cheese, deli meat), "cup", "tbsp", "tsp", "oz", "g", "ml", "fl oz".',
          ),
        grams: z
          .number()
          .positive()
          .describe(
            'REQUIRED. Total weight in grams for this row (qty × per-unit weight). ' +
              'Use common averages: large egg ≈ 50g, slice sandwich bread ≈ 28g, ' +
              'slice sourdough/artisan ≈ 36g, bagel ≈ 105g, slice cheese ≈ 28g, ' +
              'tbsp butter/oil ≈ 14g, tsp ≈ 5g, cup cooked rice ≈ 158g, ' +
              'cup cooked pasta ≈ 140g, small apple ≈ 150g, medium banana ≈ 118g, ' +
              'chicken breast ≈ 170g, fish fillet ≈ 113g, cup leafy greens ≈ 30g, ' +
              'cup beverage ≈ 240g. Multiply by qty. For vague "a bowl of X" use a ' +
              'reasonable typical serving (e.g., bowl of pasta ≈ 200g cooked). ' +
              'For a recipe reference (recipe_slug set), still give your best ' +
              'estimate of the served weight so the row has a grams value.',
          ),
        recipe_slug: z
          .string()
          .nullable()
          .describe(
            'If this food names one of the user\'s library recipes listed in the ' +
              'prompt, the EXACT slug of that recipe (copy it verbatim from the list). ' +
              'Otherwise null. Only set this when the food clearly refers to a listed ' +
              'recipe (e.g. "my lentil bowl" → its slug); never invent a slug, and ' +
              'leave it null if no recipe list was provided.',
          ),
      }),
    )
    .describe('Each food item the user actually said they ate.'),
});

export const SYSTEM = `You parse a user's spoken meal description into structured food items for a food log.

Rules:
- Split compound descriptions into component items only when the speaker described them ("scrambled eggs with cheese" → egg + cheese). For named dishes ("my lentil bowl", "Caesar salad") return one item with the dish name.
- Name grains, rice, pasta (spaghetti, penne, noodles), oats, beans, lentils, meat, poultry, and fish in the state they were eaten, which is cooked unless the speaker said otherwise: "spaghetti" → "cooked spaghetti", "oatmeal" → "cooked oatmeal". USDA lists raw and dry entries separately, at up to 3x the calories per gram. Keep a method or form that was said ("grilled chicken breast", "canned black beans").
- Use common cooking units. Prefer "slice" for bread/cheese/deli meats, "piece" for countable items (eggs, apples), "cup" or "tbsp" for measured volumes.
- If a count isn't stated, use 1.
- Treat indefinite articles ("a", "an") as quantity 1.
- Return only what the user said they ate. Do not invent items, garnishes, or assumed sides.
- Always populate \`grams\` with your best estimate of the total weight for the row. This is required so the downstream tracker can scale per-100g nutrient data to the actual portion. If the description is vague (e.g. "a bowl of pasta"), use a reasonable typical serving rather than refusing.
- Recipe references: if the prompt provides a list of the user's library recipes and a food clearly names one of them ("my lentil bowl", "the lemon herb chicken"), set that item's \`recipe_slug\` to the exact slug from the list and \`qty\` to the number of servings eaten (default 1). Keep \`recipe_slug\` null for ordinary foods and when no list is given. Copy slugs verbatim — never guess or invent one.`;

let client: Anthropic | undefined;

function getClient(): Anthropic {
  if (!client) {
    // Pass apiKey explicitly so the Keychain fallback in requireEnv() is
    // honored — `new Anthropic()` with no arg would auto-read process.env
    // and miss the Keychain-only path.
    client = new Anthropic({ apiKey: requireEnv('ANTHROPIC_API_KEY') });
  }
  return client;
}

/** Render the recipe library as a slug→title menu for the parser to match
 * against. Empty list → empty string (no recipe-reference context added). */
export function recipeMenu(recipes: RecipeRef[]): string {
  if (recipes.length === 0) return '';
  const lines = recipes.map((r) => `- ${r.slug}: "${r.title}"`).join('\n');
  return (
    `\n\nThe user's library recipes (set recipe_slug to the exact slug when a ` +
    `food names one of these):\n${lines}`
  );
}

export async function parseMeal(
  transcript: string,
  recipes: RecipeRef[] = [],
): Promise<ParsedMeal> {
  const { effort, ...params } = modelParams(1024);
  const response = await getClient().messages.parse({
    ...params,
    system: SYSTEM,
    messages: [
      {
        role: 'user',
        content: `Parse this meal description:\n\n"${transcript}"${recipeMenu(recipes)}`,
      },
    ],
    output_config: { format: zodOutputFormat(MealSchema), ...(effort && { effort }) },
  });

  if (!response.parsed_output) {
    throw new Error(
      `Could not parse meal (stop_reason=${response.stop_reason}). Transcript: "${transcript}"`,
    );
  }
  return response.parsed_output as ParsedMeal;
}
