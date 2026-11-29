import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { requireEnv } from './config.js';

/** One USDA search result, as offered to the selector. */
export interface FoodCandidate {
  fdcId: number;
  description: string;
}

/**
 * Decide which USDA candidate is the food that was said. Returns one of the
 * candidates' ids, or null when none of them is that food. Injectable so the
 * selection rules in fdc.ts can be tested without a network call.
 */
export type SelectFn = (query: string, candidates: FoodCandidate[]) => Promise<number | null>;

const SYSTEM = `You match a food a person said they ate to one entry from a USDA FoodData Central search. The entry's calories will be logged as theirs.

Rules:
- Pick the candidate that is the same food that was said. "potato salad" is "Potato salad, home-prepared", never "Salad dressing, coleslaw". "cherry tomatoes" are tomatoes, not cherries.
- A close variant of the same food is a good match: another preparation, variety, or cut with similar nutrition ("roasted cauliflower" → "Cauliflower, raw"; "sea salt" → "Salt, table"; "neutral oil" → a vegetable oil such as canola; "natural peanut butter" → "Peanut butter"; "cheddar jack cheese" → "Cheese, cheddar"; "unsalted butter" → "Butter, salted" when no unsalted butter is offered). Prefer the candidate closest to what was said.
- Among same-food candidates, prefer the plain, typical form over a specialty one (whole or regular over fat-free, reduced-fat, imitation, meatless, tofu-based, babyfood, dried, or powdered), unless the person said the specialty form.
- A light, reduced-fat, fat-free, sugar-free, or diet version is NOT a close variant of the regular food: its calories differ too much. Pick one only if the person said that version; if those are the only same-food candidates, answer "none".
- Answer "none" only when every candidate is a different food (for example, a dish USDA doesn't list, like "tomato aspic" with only fresh tomatoes offered). Different food means different calories, which is worse than logging a miss.
- Answer only with an id from the list or "none".`;

let client: Anthropic | undefined;

function getClient(): Anthropic {
  // Explicit apiKey so the Keychain fallback in requireEnv() is honored,
  // the same as the meal parser.
  client ??= new Anthropic({ apiKey: requireEnv('ANTHROPIC_API_KEY') });
  return client;
}

/** The answer shape: exactly one candidate id, or "none". Exported for tests. */
export function selectionSchema(candidates: FoodCandidate[]) {
  const ids = candidates.map((c) => String(c.fdcId));
  return z.object({
    fdc_id: z
      .enum(['none', ...ids])
      .describe('The id of the candidate that is the food that was said, or "none".'),
  });
}

/** The real selector: Claude Haiku chooses, constrained to the candidate ids. */
export const haikuSelect: SelectFn = async (query, candidates) => {
  const schema = selectionSchema(candidates);
  const list = candidates.map((c) => `- ${c.fdcId}: ${c.description}`).join('\n');
  // Selection normally takes about a second. A stalled request must not hold
  // a Siri log for the SDK's 10-minute default: time out, and let chooseFood
  // fall back (uncached) instead.
  const response = await getClient().messages.parse(
    {
      model: 'claude-haiku-4-5',
      max_tokens: 256,
      system: SYSTEM,
      messages: [{ role: 'user', content: `Food said: "${query}"\n\nUSDA candidates:\n${list}` }],
      output_config: { format: zodOutputFormat(schema) },
    },
    { timeout: 15_000, maxRetries: 1 },
  );
  const pick = response.parsed_output?.fdc_id;
  if (pick === undefined) {
    throw new Error(`USDA match selection returned no choice (stop_reason=${response.stop_reason})`);
  }
  return pick === 'none' ? null : Number(pick);
};
