import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { stdin, stdout } from 'node:process';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { normalizeProse, type Normalization, type NormalizedLine } from './normalize.js';
import { slugify } from './inbox.js';
import { parsePaprikaExport, type ParsedPaprikaRecipe } from './paprika.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
// discovery/src → discovery → repo root → content/recipes/<subtype>
const RECIPES_DIR = resolve(__dirname, '..', '..', 'content', 'recipes');
const DIR_BY_SUBTYPE = {
  original: join(RECIPES_DIR, 'original'),
  adapted: join(RECIPES_DIR, 'adapted'),
  found: join(RECIPES_DIR, 'found'),
} as const;

export type ImportSubtype = 'original' | 'found';

export interface ImportPlanItem {
  recipe: ParsedPaprikaRecipe;
  subtype: ImportSubtype;
  slug: string;
  dir: string;
}

export interface ImportSkip {
  name: string;
  reason: string;
}

export interface ImportPlan {
  items: ImportPlanItem[];
  skipped: ImportSkip[];
}

/** Slugs must be unique across all three recipe subcollections (the tracker
 * and site both resolve a recipe by bare slug, searching original/adapted/
 * found). Reads all three dirs once up front. */
async function loadExistingSlugs(): Promise<Set<string>> {
  const slugs = new Set<string>();
  for (const dir of Object.values(DIR_BY_SUBTYPE)) {
    let files: string[];
    try {
      files = await readdir(dir);
    } catch {
      continue;
    }
    for (const f of files) {
      if (f.endsWith('.md')) slugs.add(f.slice(0, -3));
    }
  }
  return slugs;
}

function pickUniqueSlug(baseSlug: string, taken: Set<string>): string {
  if (!taken.has(baseSlug)) {
    taken.add(baseSlug);
    return baseSlug;
  }
  for (let i = 2; i < 1000; i++) {
    const cand = `${baseSlug}-${i}`;
    if (!taken.has(cand)) {
      taken.add(cand);
      return cand;
    }
  }
  throw new Error(`Too many slug collisions for "${baseSlug}".`);
}

/** A recipe with a source URL was clipped from somewhere else — import as
 * `found` (credit + link, no reproduced method). No source URL means it was
 * typed up in Paprika directly — import as `original`, carrying the full
 * method into the body since it isn't someone else's copyrighted text. */
function determineSubtype(r: ParsedPaprikaRecipe): ImportSubtype {
  return r.sourceUrl.length > 0 ? 'found' : 'original';
}

/** Plan the import: classify + slug every recipe, and separate out ones with
 * no ingredient lines at all (nothing for the tracker to log, and the site
 * schema requires at least one). Pure and synchronous other than the
 * existing-slugs lookup the caller passes in. */
export function planImport(recipes: ParsedPaprikaRecipe[], existingSlugs: Set<string>): ImportPlan {
  const taken = new Set(existingSlugs);
  const items: ImportPlanItem[] = [];
  const skipped: ImportSkip[] = [];
  for (const recipe of recipes) {
    if (recipe.ingredients.length === 0) {
      skipped.push({ name: recipe.name, reason: 'no ingredient lines in Paprika export' });
      continue;
    }
    const subtype = determineSubtype(recipe);
    const slug = pickUniqueSlug(slugify(recipe.name), taken);
    items.push({ recipe, subtype, slug, dir: DIR_BY_SUBTYPE[subtype] });
  }
  return { items, skipped };
}

export interface BuiltRecipe {
  item: ImportPlanItem;
  mealType: string;
  rowCount: number;
  skipCount: number;
  content: string;
}

const s = (v: string): string => JSON.stringify(v);

function hostFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function frontmatterCommon(item: ImportPlanItem, today: string): string[] {
  return [
    '---',
    `title: ${s(item.recipe.name)}`,
    `type: recipe`,
    `subtype: ${item.subtype}`,
    `published: false`,
    `date: ${today}`,
    `tags: []`,
  ];
}

function ingredientsBlock(rows: Extract<NormalizedLine, { kind: 'row' }>[]): string[] {
  const lines = ['ingredients:'];
  for (const row of rows) {
    lines.push(`  - name: ${s(row.name)}`);
    lines.push(`    qty: ${row.qty}`);
    lines.push(`    unit: ${s(row.unit)}`);
    lines.push(`    grams: ${row.grams}`);
  }
  return lines;
}

function provenanceBlock(item: ImportPlanItem, prop: Normalization): string[] {
  const r = item.recipe;
  const lines: string[] = [];
  if (r.servings) lines.push(`recipe_yield: ${s(r.servings)}`);
  if (r.categories.length > 0) lines.push(`category: ${s(r.categories.join(', '))}`);
  if (item.subtype === 'found') lines.push(`source_host: ${s(hostFromUrl(r.sourceUrl))}`);
  lines.push(`ingredients_prose:`);
  for (const line of r.ingredients) lines.push(`  - ${s(line)}`);
  const skips = prop.lines
    .map((l, i) => ({ idx: i, line: l }))
    .filter((x): x is { idx: number; line: Extract<NormalizedLine, { kind: 'skip' }> } => x.line.kind === 'skip');
  if (skips.length > 0) {
    lines.push(`normalize_skipped:`);
    for (const { idx, line } of skips) {
      lines.push(`  - prose: ${s(r.ingredients[idx] ?? '')}`);
      lines.push(`    reason: ${s(line.reason)}`);
    }
  }
  return lines;
}

function buildFoundContent(item: ImportPlanItem, prop: Normalization, today: string): string {
  const r = item.recipe;
  const rows = prop.lines.filter((l): l is Extract<NormalizedLine, { kind: 'row' }> => l.kind === 'row');
  const host = hostFromUrl(r.sourceUrl);
  const frontmatter = [
    ...frontmatterCommon(item, today),
    `source:`,
    `  author: ${s(r.source || host)}`,
    `  url: ${s(r.sourceUrl)}`,
    `  license: ""`,
    `summary: ""`,
    `meal_type: ${prop.meal_type}`,
    ...provenanceBlock(item, prop),
    ...ingredientsBlock(rows),
    '---',
  ].join('\n');

  const body = r.notes
    ? `\n${r.notes}\n`
    : `\nA recipe from ${host || 'your Paprika library'}. _Write a few lines here about why` +
      ` you make it, any tweaks, and how it turned out._\n\n` +
      `<!-- Do NOT paste the source's instructions or headnote here. The page links out` +
      ` for the full method, and renders the ingredient list (facts) from the structured` +
      ` frontmatter above. -->\n`;

  return frontmatter + '\n' + body;
}

function buildOriginalContent(item: ImportPlanItem, prop: Normalization, today: string): string {
  const r = item.recipe;
  const rows = prop.lines.filter((l): l is Extract<NormalizedLine, { kind: 'row' }> => l.kind === 'row');
  const frontmatter = [
    ...frontmatterCommon(item, today),
    `summary: ""`,
    `meal_type: ${prop.meal_type}`,
    ...provenanceBlock(item, prop),
    ...ingredientsBlock(rows),
    '---',
  ].join('\n');

  const steps = r.directions.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const bodyLines: string[] = ['', '_Imported from Paprika._', ''];
  if (r.servings) bodyLines.push(`**Serves ${r.servings}.**`, '');
  bodyLines.push('## Ingredients', '', ...r.ingredients.map((line) => `- ${line}`), '');
  bodyLines.push(
    '## Method',
    '',
    ...(steps.length > 0
      ? steps.map((step, i) => `${i + 1}. ${step}`)
      : ['<!-- no directions in the Paprika export -->']),
    '',
  );
  if (r.notes) bodyLines.push('## Notes', '', r.notes, '');
  return frontmatter + '\n' + bodyLines.join('\n');
}

export interface BuildDeps {
  normalize?: typeof normalizeProse;
  /** Fixed "today" for deterministic tests; defaults to the real date. */
  today?: string;
  /** Retries on a normalize failure (the AI occasionally returns a different
   * line count than it was given — a transient, non-deterministic parsing
   * slip, not a deterministic rejection). Defaults to 3 attempts. */
  maxAttempts?: number;
}

/** Run the AI ingredient-structuring step and build the final file content
 * for one planned recipe. Network-touching (Haiku) unless a fake `normalize`
 * is injected. Retries transient normalize failures before giving up. */
export async function buildImportedRecipe(item: ImportPlanItem, deps: BuildDeps = {}): Promise<BuiltRecipe> {
  const normalize = deps.normalize ?? normalizeProse;
  const today = deps.today ?? new Date().toISOString().slice(0, 10);
  const maxAttempts = deps.maxAttempts ?? 3;

  let prop: Normalization | undefined;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      prop = await normalize({
        title: item.recipe.name,
        recipe_yield: item.recipe.servings || undefined,
        category: item.recipe.categories.join(', ') || undefined,
        prose: item.recipe.ingredients,
        ref: item.slug,
      });
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!prop) throw lastErr;
  const rowCount = prop.lines.filter((l) => l.kind === 'row').length;
  const skipCount = prop.lines.length - rowCount;
  const content =
    item.subtype === 'found'
      ? buildFoundContent(item, prop, today)
      : buildOriginalContent(item, prop, today);
  return { item, mealType: prop.meal_type, rowCount, skipCount, content };
}

export function formatImportReport(built: BuiltRecipe[], skipped: ImportSkip[], failed: Array<{ name: string; error: string }>): string {
  const lines: string[] = [];
  lines.push(`\n${built.length} recipe(s) ready to import:`);
  for (const b of built) {
    lines.push(
      `  [${b.item.subtype.padEnd(8)}] ${b.item.slug.padEnd(45)} ${b.mealType.padEnd(9)} ` +
        `${b.rowCount} ingredient(s), ${b.skipCount} skipped`,
    );
  }
  if (failed.length > 0) {
    lines.push(`\n${failed.length} recipe(s) failed to normalize (not imported):`);
    for (const f of failed) lines.push(`  · ${f.name} — ${f.error}`);
  }
  if (skipped.length > 0) {
    lines.push(`\n${skipped.length} recipe(s) skipped (no ingredients in the Paprika export):`);
    for (const sk of skipped) lines.push(`  · ${sk.name} — ${sk.reason}`);
  }
  const foundCount = built.filter((b) => b.item.subtype === 'found').length;
  const originalCount = built.length - foundCount;
  lines.push(`\n${originalCount} original, ${foundCount} found.`);
  return lines.join('\n');
}

export interface RunImportOptions {
  dryRun?: boolean;
  yes?: boolean;
  limit?: number;
}

export interface RunImportResult {
  written: BuiltRecipe[];
  skipped: ImportSkip[];
  failed: Array<{ name: string; error: string }>;
}

/** Full orchestration: parse the export, plan + normalize every recipe,
 * print a summary, confirm once (unless --yes or --dry-run), then write. */
export async function runImportPaprika(filePath: string, opts: RunImportOptions = {}): Promise<RunImportResult> {
  const buf = await readFile(filePath);
  const recipes = parsePaprikaExport(buf);
  const limited = opts.limit ? recipes.slice(0, opts.limit) : recipes;
  console.error(`Parsed ${recipes.length} recipe(s) from ${filePath}` + (opts.limit ? ` (limited to ${limited.length})` : '') + '.');

  const existingSlugs = await loadExistingSlugs();
  const { items, skipped } = planImport(limited, existingSlugs);

  const built: BuiltRecipe[] = [];
  const failed: Array<{ name: string; error: string }> = [];
  for (const [i, item] of items.entries()) {
    console.error(`  [${i + 1}/${items.length}] normalizing "${item.recipe.name}"...`);
    try {
      built.push(await buildImportedRecipe(item));
    } catch (err) {
      failed.push({ name: item.recipe.name, error: err instanceof Error ? err.message : String(err) });
    }
  }

  console.log(formatImportReport(built, skipped, failed));

  if (opts.dryRun) {
    console.error('\n(dry run — nothing written)');
    return { written: [], skipped, failed };
  }
  if (built.length === 0) {
    console.error('\nNothing to write.');
    return { written: [], skipped, failed };
  }

  if (!opts.yes) {
    const rl = readline.createInterface({ input: stdin, output: stdout });
    let answer: string;
    try {
      answer = (await rl.question(`\nWrite ${built.length} file(s) to content/recipes/? [y/N] `)).trim().toLowerCase();
    } finally {
      rl.close();
    }
    if (answer !== 'y' && answer !== 'yes') {
      console.error('Aborted. Nothing written.');
      return { written: [], skipped, failed };
    }
  }

  for (const b of built) {
    await mkdir(b.item.dir, { recursive: true });
    await writeFile(join(b.item.dir, `${b.item.slug}.md`), b.content, 'utf8');
  }
  console.error(`\n✓ Wrote ${built.length} recipe(s). All published: false — review before publishing.`);
  return { written: built, skipped, failed };
}
