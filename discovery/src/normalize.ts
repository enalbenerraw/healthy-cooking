import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { INBOX_DIR } from './inbox.js';
import { ask, editJson } from './prompt.js';
import { requireEnv } from './secrets.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
// discovery/src → discovery → repo root → content/recipes/<subtype>
const RECIPES_DIR = resolve(__dirname, '..', '..', 'content', 'recipes');
const ADAPTED_DIR = join(RECIPES_DIR, 'adapted');
const FOUND_DIR = join(RECIPES_DIR, 'found');

// --- Inbox parsing -----------------------------------------------------------

// Subset of inbox frontmatter we actually consume. Anything else in the file
// (image, tags, source_host, etc.) is carried through verbatim by re-reading
// the raw frontmatter; this schema is just for the fields normalize needs to
// reason about.
const InboxFrontmatterSchema = z.object({
  title: z.string(),
  subtype: z.enum(['original', 'adapted', 'found']).default('adapted'),
  source: z
    .object({
      author: z.string().default(''),
      url: z.string(),
      license: z.string().default(''),
    })
    .optional(),
  recipe_yield: z.union([z.string(), z.number()]).optional(),
  category: z.string().optional(),
  cuisine: z.string().optional(),
  ingredients_prose: z.array(z.string()).min(1, 'Inbox file has no ingredients_prose to normalize.'),
});

export interface InboxRecipe {
  slug: string;
  frontmatter: z.infer<typeof InboxFrontmatterSchema>;
  /** Raw frontmatter YAML block (between the two `---` fences), used to
   * carry over fields not in InboxFrontmatterSchema when we write the
   * adapted file. */
  rawFrontmatter: string;
}

export async function readInbox(slug: string): Promise<InboxRecipe> {
  const path = join(INBOX_DIR, `${slug}.md`);
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    throw new Error(
      `Inbox file not found: ${path}\n` +
        `  Run \`pnpm discover ... --save\` to save a candidate first, or` +
        ` list available slugs with \`pnpm discover:normalize\` (no args).`,
    );
  }
  const match = raw.match(/^---\n([\s\S]*?)\n---/);
  if (!match) {
    throw new Error(`Inbox file ${slug}: missing frontmatter block.`);
  }
  const rawFrontmatter = match[1]!;
  const parsed = InboxFrontmatterSchema.safeParse(parseYaml(rawFrontmatter));
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((iss) => `  - ${iss.path.join('.') || '(root)'}: ${iss.message}`)
      .join('\n');
    throw new Error(`Inbox file ${slug}: invalid frontmatter.\n${issues}`);
  }
  return { slug, frontmatter: parsed.data, rawFrontmatter };
}

/** List slugs in the inbox dir (basename minus .md). Returns [] if the dir
 * doesn't exist yet. */
export async function listInbox(): Promise<string[]> {
  try {
    const files = await readdir(INBOX_DIR);
    return files
      .filter((f) => f.endsWith('.md'))
      .map((f) => f.slice(0, -3))
      .sort();
  } catch {
    return [];
  }
}

// --- AI proposal -------------------------------------------------------------

const RowProposal = z.object({
  kind: z.literal('row'),
  name: z
    .string()
    .min(1)
    .describe(
      'Generic whole-food name suitable for USDA FoodData Central search. ' +
        'Strip preparation ("chopped"), brand names, and parenthetical notes. ' +
        'Examples: "chicken thigh", "lentils", "olive oil", "kale".',
    ),
  qty: z
    .number()
    .positive()
    .describe('Numeric quantity for the WHOLE recipe, as written in the line. Use 1 when not stated.'),
  unit: z
    .string()
    .min(1)
    .describe('Unit: piece | slice | cup | tbsp | tsp | oz | g | ml | fl oz | can | clove.'),
  grams: z
    .number()
    .positive()
    .describe(
      'Grams of this ingredient in the WHOLE recipe, as written in the line (do not divide). ' +
        'Use common averages when the source gives volumes: 1 cup lentils dry ≈ 200g, ' +
        '1 cup beans canned drained ≈ 165g, 1 cup leafy greens ≈ 30g, 1 tbsp olive oil ≈ 14g, ' +
        '1 tsp ≈ 5g, 1 clove garlic ≈ 4g, 1 chicken thigh bone-in ≈ 225g, ' +
        '1 chicken breast ≈ 170g, 1 cup cooked rice ≈ 158g, 1 cup pasta dry ≈ 100g.',
    ),
});

const SkipProposal = z.object({
  kind: z.literal('skip'),
  reason: z
    .string()
    .min(1)
    .describe(
      'Why this line is skipped. Skip seasonings (salt, pepper, herbs), ' +
        'garnishes ("for serving", "to taste"), and minimal-calorie ' +
        'flavorings. Surface uncertain cases as rows instead of skips.',
    ),
});

const NormalizedLine = z.discriminatedUnion('kind', [RowProposal, SkipProposal]);

const NormalizationSchema = z.object({
  servings: z
    .number()
    .positive()
    .describe(
      'How many servings the whole recipe makes, from the Yield. For a range ' +
        '("6 to 8") use the first number. Breads and loaves: slices, 12 per loaf. ' +
        'Cakes, bars, muffins, scones, cookies: pieces. Sauces, dressings, salsas, ' +
        'and preserves: 2-tablespoon servings (a cup is 8). With no yield, ' +
        'estimate from the amounts.',
    ),
  meal_type: z
    .enum(['breakfast', 'lunch', 'dinner', 'snack'])
    .describe(
      'Best inference from category/cuisine/title. "dinner" for hearty mains, ' +
        '"lunch" for lighter mains, "breakfast" for morning foods, ' +
        '"snack" for sides, appetizers, or anything that doesn\'t fit.',
    ),
  lines: z
    .array(NormalizedLine)
    .describe(
      'One entry per input prose line, in the same order as the input. ' +
        'Same count, no reordering.',
    ),
});

export type Normalization = z.infer<typeof NormalizationSchema>;
export type NormalizedLine = z.infer<typeof NormalizedLine>;

const SYSTEM_PROMPT = `You normalize prose recipe ingredient lines into structured data for a food-logging app.

Rules:
- Output one entry per input line, in the same order, with the same count.
- Each entry is either kind:"row" (with name/qty/unit/grams) or kind:"skip" (with reason).
- qty and grams are for the WHOLE recipe, exactly as the line says. Never divide by the yield: report servings separately and the app divides.
- Skip pure seasonings, garnishes, and "for serving"/"to taste" lines.
- For "row" entries, name should be the generic whole-food USDA search term, not the dressed-up source phrasing.
- Pick meal_type from category/cuisine/title; default to "dinner" when the recipe has substantial protein + sides.`;

let client: Anthropic | undefined;
function getClient(): Anthropic {
  if (!client) {
    client = new Anthropic({ apiKey: requireEnv('ANTHROPIC_API_KEY') });
  }
  return client;
}

/** The prose-recipe facts `normalizeProse` reasons over, decoupled from any
 * inbox file. Both the inbox flow and the planner's discovery gap-fill build
 * one of these. */
export interface NormalizeInput {
  title: string;
  recipe_yield?: string | number;
  category?: string;
  cuisine?: string;
  /** Raw ingredient prose lines, one structured entry returned per line. */
  prose: string[];
  /** Label for error messages (inbox slug or source URL). */
  ref?: string;
}

/** Ask Claude Haiku to convert prose ingredient lines into per-serving
 * structured rows + a meal_type. File-free core shared by the inbox normalize
 * flow and the planner's discovery gap-fill. */
export async function normalizeProse(input: NormalizeInput): Promise<Normalization> {
  const yieldStr = input.recipe_yield !== undefined ? String(input.recipe_yield) : '4 servings (assume)';
  const userMsg =
    `Recipe: ${JSON.stringify(input.title)}\n` +
    `Yield: ${yieldStr}` +
    (input.category ? `\nCategory: ${input.category}` : '') +
    (input.cuisine ? `\nCuisine: ${input.cuisine}` : '') +
    `\n\nIngredient lines (normalize one entry per line, same order):\n` +
    input.prose.map((line, i) => `${i + 1}. ${line}`).join('\n');

  const res = await getClient().messages.parse({
    model: 'claude-haiku-4-5',
    max_tokens: 2048,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: userMsg }],
    output_config: { format: zodOutputFormat(NormalizationSchema) },
  });

  if (!res.parsed_output) {
    throw new Error(
      `Could not parse normalization (stop_reason=${res.stop_reason})` +
        (input.ref ? ` for ${input.ref}` : '') + '.',
    );
  }
  const out = res.parsed_output as Normalization;
  if (out.lines.length !== input.prose.length) {
    throw new Error(
      `AI returned ${out.lines.length} lines for ${input.prose.length} inputs. Aborting.`,
    );
  }
  return toPerServing(out);
}

/**
 * Divide whole-recipe rows by the recipe's servings. Done here, not by the
 * model: asked to divide, Haiku often returned whole-batch amounts (a 1,548 g
 * "serving" of rye bread) or divided some lines and not others.
 */
export function toPerServing(batch: Normalization): Normalization {
  const n = batch.servings;
  return {
    ...batch,
    lines: batch.lines.map((line) =>
      line.kind === 'row'
        ? {
            ...line,
            qty: Math.round((line.qty / n) * 100) / 100,
            grams: Math.round((line.grams / n) * 10) / 10,
          }
        : line,
    ),
  };
}

export async function proposeNormalization(inbox: InboxRecipe): Promise<Normalization> {
  const fm = inbox.frontmatter;
  return normalizeProse({
    title: fm.title,
    recipe_yield: fm.recipe_yield,
    category: fm.category,
    cuisine: fm.cuisine,
    prose: fm.ingredients_prose,
    ref: `inbox ${inbox.slug}`,
  });
}

// --- Presentation ------------------------------------------------------------

export function formatProposal(inbox: InboxRecipe, prop: Normalization): string {
  const lines: string[] = [];
  lines.push(`\nNormalization proposal for "${inbox.frontmatter.title}"`);
  lines.push(`  meal_type: ${prop.meal_type}`);
  if (inbox.frontmatter.recipe_yield !== undefined) {
    lines.push(`  yield:     ${inbox.frontmatter.recipe_yield} (grams below are per serving)`);
  }
  lines.push('');
  const proseLines = inbox.frontmatter.ingredients_prose;
  for (const [i, line] of prop.lines.entries()) {
    const prose = proseLines[i] ?? '';
    if (line.kind === 'row') {
      lines.push(
        `  [${i + 1}] ${line.name.padEnd(20)} qty=${String(line.qty).padStart(4)} unit=${line.unit.padEnd(6)} grams=${line.grams}`,
      );
      lines.push(`      ↳ "${prose}"`);
    } else {
      lines.push(`  [${i + 1}] SKIP — ${line.reason}`);
      lines.push(`      ↳ "${prose}"`);
    }
  }
  const rowCount = prop.lines.filter((l) => l.kind === 'row').length;
  lines.push('');
  lines.push(`  → ${rowCount} structured ingredient(s) will be written; ${prop.lines.length - rowCount} skipped.`);
  return lines.join('\n');
}

// --- Adapted file writing ----------------------------------------------------

function escapeYamlString(v: string): string {
  return JSON.stringify(v);
}

function buildAdaptedFrontmatter(inbox: InboxRecipe, prop: Normalization): string {
  const fm = inbox.frontmatter;
  const today = new Date().toISOString().slice(0, 10);
  const rows = prop.lines.filter((l): l is z.infer<typeof RowProposal> => l.kind === 'row');

  const s = escapeYamlString;
  // summary is carried through verbatim because it's already a YAML-quoted
  // value in the inbox; re-encoding it via JSON.stringify would double-quote.
  // For `found` recipes we deliberately DROP the source's description — it's
  // the source's prose, and a found write-up's summary should be the user's
  // own words (the no-reproduction rule). They fill it in before publishing.
  const summaryRaw =
    fm.subtype === 'found' ? '""' : (extractFromRaw(inbox.rawFrontmatter, 'summary') ?? '""');
  const lines: string[] = [
    '---',
    `title: ${s(fm.title)}`,
    `type: recipe`,
    `subtype: ${fm.subtype}`,
    `published: false`,
    `date: ${today}`,
    `tags: []`,
    `summary: ${summaryRaw ?? '""'}`,
  ];
  if (fm.source) {
    lines.push('source:');
    lines.push(`  author: ${s(fm.source.author)}`);
    lines.push(`  url: ${s(fm.source.url)}`);
    lines.push(`  license: ${s(fm.source.license)}`);
  }
  lines.push(`meal_type: ${prop.meal_type}`);
  // Carry through optional provenance fields if present in the inbox.
  for (const key of ['recipe_yield', 'category', 'cuisine', 'image', 'date_published', 'source_host'] as const) {
    const v = extractFromRaw(inbox.rawFrontmatter, key);
    if (v) lines.push(`${key}: ${v}`);
  }
  lines.push(`ingredients:`);
  for (const row of rows) {
    lines.push(`  - name: ${s(row.name)}`);
    lines.push(`    qty: ${row.qty}`);
    lines.push(`    unit: ${s(row.unit)}`);
    lines.push(`    grams: ${row.grams}`);
  }
  // Preserve the original prose as provenance — survives in the file but
  // is stripped by the strict site schema, so it doesn't render anywhere.
  lines.push(`ingredients_prose:`);
  for (const line of fm.ingredients_prose) lines.push(`  - ${s(line)}`);
  // Record the skipped lines + reasons too, for the same audit trail.
  const skips = prop.lines
    .map((l, i) => ({ idx: i, line: l }))
    .filter((x): x is { idx: number; line: z.infer<typeof SkipProposal> } => x.line.kind === 'skip');
  if (skips.length > 0) {
    lines.push(`normalize_skipped:`);
    for (const { idx, line } of skips) {
      lines.push(`  - prose: ${s(fm.ingredients_prose[idx] ?? '')}`);
      lines.push(`    reason: ${s(line.reason)}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

/** Pull a single top-level scalar value from the raw frontmatter text by key
 * name. Returns the raw (still-quoted) value or null if absent. Used to
 * carry through fields that aren't in InboxFrontmatterSchema without having
 * to re-encode them. */
function extractFromRaw(rawFrontmatter: string, key: string): string | null {
  const re = new RegExp(`^${key}:\\s*(.+)$`, 'm');
  const m = rawFrontmatter.match(re);
  return m ? m[1]!.trim() : null;
}

function buildAdaptedBody(inbox: InboxRecipe): string {
  const fm = inbox.frontmatter;
  const today = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    '',
    `Adapted from ${extractFromRaw(inbox.rawFrontmatter, 'source_host')?.replace(/^"|"$/g, '') ?? 'unknown source'}, normalized ${today}.`,
    fm.source ? `Source: ${fm.source.url}` : '',
    '',
    '## Ingredients (as imported)',
    '',
    ...fm.ingredients_prose.map((l) => `- ${l}`),
    '',
    '## Notes',
    '',
    '_Add your adaptation notes here. The original prose body from the source',
    'is NOT copied — only the factual ingredient list is fair game._',
    '',
  ];
  return lines.filter((l) => l !== undefined).join('\n');
}

/** Body for a `found` write-up. Unlike adapted, it has NO ingredient prose
 * dump and NO method — the page renders the structured ingredients (facts)
 * and a prominent link to the source for the method. The body is a scaffold
 * for the user's own write-up. */
function buildFoundBody(inbox: InboxRecipe): string {
  const host = extractFromRaw(inbox.rawFrontmatter, 'source_host')?.replace(/^"|"$/g, '');
  const lines: string[] = [
    '',
    `A recipe I keep coming back to${host ? `, from ${host}` : ''}. _Write a few`,
    'lines here about why you make it, any tweaks, and how it turned out._',
    '',
    '<!-- Do NOT paste the source\'s instructions or headnote here. The page',
    'links out for the full method, and renders the ingredient list (facts)',
    'from the structured frontmatter above. -->',
    '',
  ];
  return lines.join('\n');
}

export interface WriteNormalizedOptions {
  /** Override the output dir. Tests pass a tmpdir; the CLI derives it from
   * the inbox subtype (adapted → ADAPTED_DIR, found → FOUND_DIR). */
  outDir?: string;
}

/** Write the normalized recipe into its destination collection, chosen by
 * the inbox's subtype: `found` → content/recipes/found/ with a write-up
 * body; anything else → content/recipes/adapted/ with the adaptation body.
 * Refuses to overwrite an existing file. Returns the path written. */
export async function writeNormalized(
  inbox: InboxRecipe,
  prop: Normalization,
  opts: WriteNormalizedOptions = {},
): Promise<string> {
  const isFound = inbox.frontmatter.subtype === 'found';
  const dir = opts.outDir ?? (isFound ? FOUND_DIR : ADAPTED_DIR);
  const path = join(dir, `${inbox.slug}.md`);
  try {
    await readFile(path, 'utf8');
    throw new Error(
      `Refusing to overwrite existing recipe: ${path}\n` +
        `  Delete it first if you really want to re-normalize.`,
    );
  } catch (err: unknown) {
    // ENOENT is the happy path — only re-throw on other errors.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const body = isFound ? buildFoundBody(inbox) : buildAdaptedBody(inbox);
  const content = buildAdaptedFrontmatter(inbox, prop) + '\n' + body;
  await writeFile(path, content, 'utf8');
  return path;
}

export async function deleteInbox(slug: string): Promise<void> {
  const path = join(INBOX_DIR, `${slug}.md`);
  await rm(path, { force: true });
}

// --- Orchestration -----------------------------------------------------------

export interface NormalizeOptions {
  yes?: boolean;
}

export async function normalizeInbox(slug: string, opts: NormalizeOptions = {}): Promise<string> {
  const inbox = await readInbox(slug);
  const dest =
    inbox.frontmatter.subtype === 'found'
      ? 'content/recipes/found/'
      : 'content/recipes/adapted/';
  let proposal = await proposeNormalization(inbox);

  if (!opts.yes) {
    while (true) {
      console.log(formatProposal(inbox, proposal));
      const answer = (await ask(`\nWrite this to ${dest}? [y/n/edit] `)).toLowerCase();
      if (answer === 'y' || answer === 'yes') break;
      if (answer === 'n' || answer === 'no') {
        throw new Error('Aborted by user. Inbox file untouched.');
      }
      if (answer === 'e' || answer === 'edit') {
        proposal = await editJson(proposal);
        const reparsed = NormalizationSchema.safeParse(proposal);
        if (!reparsed.success) {
          console.error('\nEdited proposal failed schema validation:');
          for (const iss of reparsed.error.issues) {
            console.error(`  - ${iss.path.join('.') || '(root)'}: ${iss.message}`);
          }
          console.error('Please try again.');
          continue;
        }
        proposal = reparsed.data;
        continue;
      }
      console.log("Please answer 'y', 'n', or 'edit'.");
    }
  }

  const writtenPath = await writeNormalized(inbox, proposal);
  await deleteInbox(slug);
  return writtenPath;
}
