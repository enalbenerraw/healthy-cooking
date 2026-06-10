import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { parseHTML } from 'linkedom';
import { z } from 'zod';
import type { RecipeCandidate } from '@healthy-cooking/shared';
import { requireEnv } from './secrets.js';

// LLM prose-extraction — the third rung of the extractor ladder, after JSON-LD
// (extract.ts) and microdata (scrape.ts). For pages that carry NO structured
// recipe data at all (e.g. free-form Squarespace prose), ask Claude to pull the
// ingredient list out of the page text. Facts only: we extract the title +
// ingredient lines + a few JSON-LD-equivalent fields, never the method — same
// posture as the structured extractors, and structurally enforced because
// RecipeCandidate has no instructions field.

/** Cap on page text sent to the model (~3k tokens) — keeps the per-page LLM
 * cost bounded and well under Haiku's context. */
const MAX_TEXT_CHARS = 12_000;

const ProseRecipeSchema = z.object({
  is_recipe: z
    .boolean()
    .describe('True only if this page is a cooking recipe with a real ingredient list. False for an article, index, or any page without one — in that case leave the other fields empty.'),
  title: z.string().describe('The recipe title. Empty string if is_recipe is false.'),
  ingredients: z
    .array(z.string())
    .describe('The ingredient lines, verbatim, one string each (e.g. "2 tbsp olive oil", "1 lb chicken thighs"). Ingredients ONLY — never cooking steps, method, or instructions. Empty if is_recipe is false.'),
  author: z.string().nullable().describe('Recipe author/site name if stated, else null.'),
  recipe_yield: z.string().nullable().describe('Yield/servings as written (e.g. "4 servings"), else null.'),
  description: z.string().nullable().describe('A one-line factual description if the page gives one, else null. Do not invent or copy editorial prose.'),
});

type ProseRecipe = z.infer<typeof ProseRecipeSchema>;

/** The model-call seam, injectable so the HTML reduction and candidate mapping
 * can be tested without a network round-trip. Returns null when the page has no
 * recipe. Defaults to the real Claude Haiku call. */
export type ProseCompleter = (text: string, sourceUrl: string) => Promise<ProseRecipe | null>;

/**
 * Reduce a raw HTML page to the main readable text the model reasons over.
 * Strips non-content elements, prefers <main>/<article> over the whole body,
 * collapses whitespace, and caps length. Exported for testing.
 */
export function htmlToText(html: string): string {
  const { document } = parseHTML(html);
  for (const sel of ['script', 'style', 'noscript', 'nav', 'header', 'footer', 'svg', 'form']) {
    for (const el of Array.from(document.querySelectorAll(sel))) el.remove();
  }
  const root =
    document.querySelector('main') ?? document.querySelector('article') ?? document.body;
  const text = (root?.textContent ?? '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.slice(0, MAX_TEXT_CHARS);
}

const SYSTEM_PROMPT = `You extract recipe facts from the text of a web page for a recipe-discovery tool.

Rules:
- Extract ONLY the ingredient list (facts) — the title, ingredient lines, yield, author. NEVER the cooking method, steps, instructions, or editorial prose. The tool credits and links the source; it does not reproduce it.
- Copy ingredient lines verbatim, one per array entry, in order.
- If the page is not a cooking recipe with a real ingredient list (an article, an index, a landing page), set is_recipe=false and leave the other fields empty. Do not invent a recipe.`;

let client: Anthropic | undefined;
function getClient(): Anthropic {
  if (!client) {
    client = new Anthropic({ apiKey: requireEnv('ANTHROPIC_API_KEY') });
  }
  return client;
}

const defaultCompleter: ProseCompleter = async (text, sourceUrl) => {
  const res = await getClient().messages.parse({
    model: 'claude-haiku-4-5',
    max_tokens: 2048,
    system: SYSTEM_PROMPT,
    messages: [
      { role: 'user', content: `Page URL: ${sourceUrl}\n\nPage text:\n${text}` },
    ],
    output_config: { format: zodOutputFormat(ProseRecipeSchema) },
  });
  return (res.parsed_output as ProseRecipe | null) ?? null;
};

/**
 * Extract a recipe from a page that carries no structured data, via an LLM.
 * Returns a RecipeCandidate (facts only) or null when the page has no recipe
 * (or the model couldn't find an ingredient list). `complete` is injectable
 * for tests; production uses Claude Haiku.
 */
export async function proseExtractRecipe(
  html: string,
  sourceUrl: string,
  complete: ProseCompleter = defaultCompleter,
): Promise<RecipeCandidate | null> {
  const text = htmlToText(html);
  if (text.length === 0) return null;

  const parsed = await complete(text, sourceUrl);
  if (!parsed || !parsed.is_recipe) return null;

  const ingredients = parsed.ingredients.map((s) => s.trim()).filter(Boolean);
  if (!parsed.title.trim() || ingredients.length === 0) return null;

  return {
    url: sourceUrl,
    sourceHost: new URL(sourceUrl).hostname.replace(/^www\./, ''),
    title: parsed.title.trim(),
    author: parsed.author?.trim() || null,
    ingredients,
    category: null,
    cuisine: null,
    recipeYield: parsed.recipe_yield?.trim() || null,
    description: parsed.description?.trim() || null,
    image: null,
    datePublished: null,
    license: null,
  };
}
