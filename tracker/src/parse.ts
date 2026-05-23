import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import type { ParsedMeal } from '@healthy-cooking/shared';
import { requireEnv } from './config.js';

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
            'Food item name in singular, common form (e.g. "egg", "whole wheat bread", "banana"). No brand names.',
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
              'reasonable typical serving (e.g., bowl of pasta ≈ 200g cooked).',
          ),
      }),
    )
    .describe('Each food item the user actually said they ate.'),
});

const SYSTEM = `You parse a user's spoken meal description into structured food items for a food log.

Rules:
- Split compound descriptions into component items only when the speaker described them ("scrambled eggs with cheese" → egg + cheese). For named dishes ("my lentil bowl", "Caesar salad") return one item with the dish name.
- Use common cooking units. Prefer "slice" for bread/cheese/deli meats, "piece" for countable items (eggs, apples), "cup" or "tbsp" for measured volumes.
- If a count isn't stated, use 1.
- Treat indefinite articles ("a", "an") as quantity 1.
- Return only what the user said they ate. Do not invent items, garnishes, or assumed sides.
- Always populate \`grams\` with your best estimate of the total weight for the row. This is required so the downstream tracker can scale per-100g nutrient data to the actual portion. If the description is vague (e.g. "a bowl of pasta"), use a reasonable typical serving rather than refusing.`;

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

export async function parseMeal(transcript: string): Promise<ParsedMeal> {
  const response = await getClient().messages.parse({
    model: 'claude-haiku-4-5',
    max_tokens: 1024,
    system: SYSTEM,
    messages: [
      { role: 'user', content: `Parse this meal description:\n\n"${transcript}"` },
    ],
    output_config: { format: zodOutputFormat(MealSchema) },
  });

  if (!response.parsed_output) {
    throw new Error(
      `Could not parse meal (stop_reason=${response.stop_reason}). Transcript: "${transcript}"`,
    );
  }
  return response.parsed_output as ParsedMeal;
}
