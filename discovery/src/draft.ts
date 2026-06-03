import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { ask, editJson } from './prompt.js';
import { requireEnv } from './secrets.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
// discovery/src → discovery → repo root → content/recipes/original. Draft
// only handles `original` recipes (your own): found recipes never carry a
// method (they link out), and adapted has its own normalize flow.
const ORIGINAL_DIR = resolve(__dirname, '..', '..', 'content', 'recipes', 'original');

// --- File parsing ------------------------------------------------------------

const FrontmatterSchema = z.object({
  title: z.string(),
  subtype: z.enum(['original', 'adapted', 'found']).default('original'),
  summary: z.string().optional(),
  meal_type: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  ingredients: z
    .array(
      z.object({
        name: z.string().min(1),
        qty: z.number(),
        unit: z.string(),
        grams: z.number(),
      }),
    )
    .min(1),
});

export interface ParsedRecipe {
  slug: string;
  path: string;
  /** Raw frontmatter text between the `---` fences (preserved verbatim on
   * write so comments and field order survive). */
  frontmatterText: string;
  body: string;
  data: z.infer<typeof FrontmatterSchema>;
}

/** A body counts as empty when it has nothing but whitespace and HTML
 * comments — i.e. the scaffold/guidance but no real prose. */
export function bodyIsEmpty(body: string): boolean {
  return body.replace(/<!--[\s\S]*?-->/g, '').trim().length === 0;
}

export async function readOriginalRecipe(slug: string): Promise<ParsedRecipe> {
  const path = join(ORIGINAL_DIR, `${slug}.md`);
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    throw new Error(
      `Recipe not found: content/recipes/original/${slug}.md\n` +
        `  recipe:draft only handles original recipes. Create one from ` +
        `content/_templates/recipe.md first.`,
    );
  }
  const match = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) throw new Error(`Recipe ${slug}: missing frontmatter block.`);
  const frontmatterText = match[1]!;
  const body = match[2] ?? '';

  const parsed = FrontmatterSchema.safeParse(parseYaml(frontmatterText));
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((iss) => `  - ${iss.path.join('.') || '(root)'}: ${iss.message}`)
      .join('\n');
    throw new Error(`Recipe ${slug}: invalid frontmatter.\n${issues}`);
  }
  if (parsed.data.subtype !== 'original') {
    throw new Error(
      `Recipe ${slug} is subtype "${parsed.data.subtype}". recipe:draft only ` +
        `handles original recipes — adapted uses discover:normalize, and found ` +
        `recipes link out for the method (no drafting).`,
    );
  }
  return { slug, path, frontmatterText, body, data: parsed.data };
}

// --- AI proposal -------------------------------------------------------------

const DraftSchema = z.object({
  title: z
    .string()
    .min(1)
    .describe(
      'Polished recipe title. Keep personal/proper names intact (e.g. ' +
        '"Blane\'s Breakfast Smoothie" stays). Only tidy wording/capitalization; ' +
        'do not rename the dish.',
    ),
  summary: z
    .string()
    .min(1)
    .describe(
      'One concise, appetizing line for indexes and meta tags. No trailing period.',
    ),
  body_markdown: z
    .string()
    .min(1)
    .describe(
      'Markdown body for the page. Structure: a 1–2 sentence intro paragraph; ' +
        'then "## Ingredients" with one bullet per ingredient in reader-friendly ' +
        'prose (use the provided qty/unit); then "## Method" with numbered steps; ' +
        'optionally "## Notes". Do NOT include YAML frontmatter, an H1 title, or ' +
        'code fences. Only use the ingredients provided.',
    ),
});

export type Draft = z.infer<typeof DraftSchema>;

const SYSTEM_PROMPT = `You help an author flesh out their OWN original recipe's web page from its structured ingredient list.

- Write a short intro, a reader-friendly "## Ingredients" list, and a suggested "## Method".
- The method is a reasonable SUGGESTION based on the ingredients — the author will review and correct it. Keep steps simple and plausible; do not invent ingredients or equipment not implied by the list.
- Keep the author's voice neutral and concise. No marketing fluff.
- Never include nutrition numbers, frontmatter, an H1, or code fences.`;

let client: Anthropic | undefined;
function getClient(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: requireEnv('ANTHROPIC_API_KEY') });
  return client;
}

export async function proposeDraft(recipe: ParsedRecipe): Promise<Draft> {
  const { title, summary, meal_type, ingredients } = recipe.data;
  const userMsg =
    `Title: ${title}\n` +
    `Meal type: ${meal_type}\n` +
    (summary ? `Current summary: ${summary}\n` : '') +
    `\nIngredients (one serving):\n` +
    ingredients.map((i) => `- ${i.qty} ${i.unit} ${i.name}`).join('\n') +
    `\n\nDraft a polished title, a one-line summary, and the page body.`;

  const res = await getClient().messages.parse({
    model: 'claude-haiku-4-5',
    max_tokens: 1536,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: userMsg }],
    output_config: { format: zodOutputFormat(DraftSchema) },
  });
  if (!res.parsed_output) {
    throw new Error(`Could not parse draft (stop_reason=${res.stop_reason}) for ${recipe.slug}.`);
  }
  return res.parsed_output as Draft;
}

// --- Presentation + write ----------------------------------------------------

export function formatDraft(draft: Draft): string {
  return [
    '\nProposed draft:',
    `  title:   ${draft.title}`,
    `  summary: ${draft.summary}`,
    '',
    '  --- body ---',
    draft.body_markdown
      .split('\n')
      .map((l) => `  ${l}`)
      .join('\n'),
    '  ------------',
  ].join('\n');
}

/** Replace (or insert) a single top-level scalar in raw frontmatter text,
 * preserving every other line. The value is JSON-encoded for a safe YAML
 * quoted scalar. Exported for testing. */
export function setScalar(frontmatterText: string, key: string, value: string): string {
  const line = `${key}: ${JSON.stringify(value)}`;
  const re = new RegExp(`^${key}:.*$`, 'm');
  if (re.test(frontmatterText)) return frontmatterText.replace(re, line);
  return `${frontmatterText}\n${line}`;
}

export function applyDraft(recipe: ParsedRecipe, draft: Draft): string {
  let fm = setScalar(recipe.frontmatterText, 'title', draft.title);
  fm = setScalar(fm, 'summary', draft.summary);
  return `---\n${fm}\n---\n\n${draft.body_markdown.trim()}\n`;
}

export interface DraftOptions {
  yes?: boolean;
}

export async function draftRecipe(slug: string, opts: DraftOptions = {}): Promise<string> {
  const recipe = await readOriginalRecipe(slug);
  if (!bodyIsEmpty(recipe.body)) {
    throw new Error(
      `Recipe ${slug} already has a body — recipe:draft only fills empty ` +
        `bodies, so it won't overwrite your prose. Edit the file directly.`,
    );
  }

  let draft = await proposeDraft(recipe);
  if (!opts.yes) {
    while (true) {
      console.log(formatDraft(draft));
      console.log(
        '\n⚠️  The method is an AI suggestion from your ingredients — review it ' +
          'and fix any steps before publishing.',
      );
      const answer = (await ask('\nWrite this into the recipe? [y/n/edit] ')).toLowerCase();
      if (answer === 'y' || answer === 'yes') break;
      if (answer === 'n' || answer === 'no') throw new Error('Aborted. File untouched.');
      if (answer === 'e' || answer === 'edit') {
        draft = await editJson(draft);
        const reparsed = DraftSchema.safeParse(draft);
        if (!reparsed.success) {
          console.error('Edited draft failed validation; try again.');
          continue;
        }
        draft = reparsed.data;
        continue;
      }
      console.log("Please answer 'y', 'n', or 'edit'.");
    }
  }

  await writeFile(recipe.path, applyDraft(recipe, draft), 'utf8');
  return recipe.path;
}
