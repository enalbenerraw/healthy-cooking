import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { modelParams, requireEnv } from './config.js';

/** One USDA search result, as offered to the selector. */
export interface FoodCandidate {
  fdcId: number;
  description: string;
}

/**
 * The selector's answer: one candidate's id, or null when none of them is
 * that food. With null, `usdaName` is the name USDA most likely lists the
 * food under ("Milk, whole" for "whole milk"), for one exact-phrase retry:
 * USDA's relevance search buries some plain foods under dozens of products
 * that merely contain the words.
 */
export interface Selection {
  fdcId: number | null;
  usdaName: string | null;
}

/**
 * Decide which USDA candidate is the food that was said. Injectable so the
 * selection rules in fdc.ts can be tested without a network call.
 */
export type SelectFn = (query: string, candidates: FoodCandidate[]) => Promise<Selection>;

export const SYSTEM = `You match a food a person said they ate to one entry from a USDA FoodData Central search. The entry's calories will be logged as theirs.

Rules:
- Pick the candidate that is the same food that was said. "potato salad" is "Potato salad, home-prepared", never "Salad dressing, coleslaw". "cherry tomatoes" are tomatoes, not cherries.
- A close variant of the same food is a good match: another preparation, variety, or cut with similar nutrition ("roasted cauliflower" → "Cauliflower, raw"; "sea salt" → "Salt, table"; "neutral oil" → a vegetable oil such as canola; "natural peanut butter" → "Peanut butter"; "cheddar jack cheese" → "Cheese, cheddar"; "unsalted butter" → "Butter, salted" when no unsalted butter is offered). Prefer the candidate closest to what was said.
- Among same-food candidates, prefer the plain, typical form over a specialty one (whole or regular over fat-free, reduced-fat, imitation, meatless, tofu-based, babyfood, dried, or powdered), unless the person said the specialty form.
- Raw (or dry, uncooked) and cooked entries of grains, rice, pasta, oats, beans, lentils, meat, poultry, and fish are NOT close variants: cooking adds or removes water, so calories per gram differ up to 3x. Match the state that was said ("cooked brown rice" → a cooked brown rice entry; "grilled salmon" → a cooked salmon entry). When no state was said, as in a recipe ingredient list, pick the raw or dry entry. If no candidate is in the right state, answer "none".
- Drinks are logged as drunk: tea, coffee, and drinks made from a mix or concentrate are the brewed or prepared drink, NOT the dry powder, leaves, grounds, or concentrate, whose calories per gram are up to 100x higher. "lemon ginger tea" → a brewed tea entry, never "tea, instant" powder. If only dry or concentrate entries are offered, answer "none".
- A light, reduced-fat, fat-free, sugar-free, or diet version is NOT a close variant of the regular food: its calories differ too much. Pick one only if the person said that version; if those are the only same-food candidates, answer "none".
- Answer "none" only when every candidate is a different food (for example, a dish USDA doesn't list, like "tomato aspic" with only fresh tomatoes offered). Different food means different calories, which is worse than logging a miss.
- Answer only with an id from the list or "none".
- When you answer "none" for a food USDA plausibly lists, give usda_name: the exact name it would most likely appear under, in USDA's comma-inverted style ("whole milk" → "Milk, whole"; "cooked brown rice" → "Rice, brown, cooked"; "cooked spaghetti" or "cooked penne" → "Pasta, cooked"; "cooked oatmeal" → "Cereals, oats, cooked with water"). It is searched both as an exact phrase and as plain words, so keep it short: the food and its main qualifier only. Otherwise usda_name is null.`;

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
    usda_name: z
      .string()
      .nullable()
      .describe('Only when fdc_id is "none": the USDA name to search for instead, or null.'),
  });
}

/** The real selector: Claude Haiku chooses, constrained to the candidate ids. */
export const haikuSelect: SelectFn = async (query, candidates) => {
  const schema = selectionSchema(candidates);
  const list = candidates.map((c) => `- ${c.fdcId}: ${c.description}`).join('\n');
  // Selection normally takes about a second. A stalled request must not hold
  // a Siri log for the SDK's 10-minute default: time out, and let chooseFood
  // fall back (uncached) instead.
  const { effort, ...params } = modelParams(256);
  const response = await getClient().messages.parse(
    {
      ...params,
      system: SYSTEM,
      messages: [{ role: 'user', content: `Food said: "${query}"\n\nUSDA candidates:\n${list}` }],
      output_config: { format: zodOutputFormat(schema), ...(effort && { effort }) },
    },
    { timeout: 15_000, maxRetries: 1 },
  );
  const parsed = response.parsed_output;
  if (!parsed) {
    throw new Error(`USDA match selection returned no choice (stop_reason=${response.stop_reason})`);
  }
  if (parsed.fdc_id !== 'none') return { fdcId: Number(parsed.fdc_id), usdaName: null };
  return { fdcId: null, usdaName: parsed.usda_name?.trim() || null };
};
