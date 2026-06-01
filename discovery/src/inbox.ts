import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RecipeCandidate } from '@healthy-cooking/shared';

const __dirname = dirname(fileURLToPath(import.meta.url));

// discovery/src → discovery → discovery/inbox. Sits outside /content/ on
// purpose: Astro's content collection enforces the strict tracker-ready
// schema, and inbox items are pre-normalization drafts that wouldn't pass.
export const INBOX_DIR = resolve(__dirname, '..', 'inbox');

/** Convert a title into a filesystem-safe kebab-case slug, capped to 60
 * characters so even verbose recipe titles stay tidy on disk. */
export function slugify(title: string): string {
  const cleaned = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return cleaned || 'untitled';
}

async function pickFilename(dir: string, baseSlug: string): Promise<string> {
  let existing: Set<string>;
  try {
    existing = new Set(await readdir(dir));
  } catch {
    return `${baseSlug}.md`;
  }
  if (!existing.has(`${baseSlug}.md`)) return `${baseSlug}.md`;
  for (let i = 2; i < 1000; i++) {
    const cand = `${baseSlug}-${i}.md`;
    if (!existing.has(cand)) return cand;
  }
  throw new Error(`Too many collisions for slug "${baseSlug}".`);
}

// JSON's string syntax is valid YAML, so JSON.stringify gives us a
// guaranteed-safe quoted scalar for arbitrary text — including titles
// with colons, quotes, or unicode.
const s = (v: string): string => JSON.stringify(v);

type RecipeSubtype = 'adapted' | 'found';

function buildFrontmatter(c: RecipeCandidate, subtype: RecipeSubtype): string {
  const today = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    '---',
    `title: ${s(c.title)}`,
    `type: recipe`,
    `subtype: ${subtype}`,
    `published: false`,
    `date: ${today}`,
    `tags: []`,
    `summary: ${s(c.description ?? '')}`,
    `source:`,
    `  author: ${s(c.author ?? '')}`,
    `  url: ${s(c.url)}`,
    `  license: ${s(c.license ?? '')}`,
  ];
  if (c.recipeYield) lines.push(`recipe_yield: ${s(c.recipeYield)}`);
  if (c.category) lines.push(`category: ${s(c.category)}`);
  if (c.cuisine) lines.push(`cuisine: ${s(c.cuisine)}`);
  if (c.image) lines.push(`image: ${s(c.image)}`);
  if (c.datePublished) lines.push(`date_published: ${s(c.datePublished)}`);
  lines.push(`source_host: ${s(c.sourceHost)}`);
  // Raw prose carry-through. The normalize step converts these into the
  // strict {name, qty, unit, grams} ingredients[] block the schema requires
  // before the draft can move to content/recipes/adapted/.
  lines.push(`ingredients_prose:`);
  for (const ing of c.ingredients) lines.push(`  - ${s(ing)}`);
  lines.push(`---`);
  return lines.join('\n');
}

function buildBody(c: RecipeCandidate, subtype: RecipeSubtype): string {
  const today = new Date().toISOString().slice(0, 10);
  const dest = subtype === 'found' ? 'content/recipes/found/' : 'content/recipes/adapted/';
  const lines: string[] = [
    '',
    `Imported from ${c.sourceHost} on ${today}.`,
    `Source: ${c.url}`,
    '',
    '## Ingredients (as imported)',
    '',
  ];
  if (c.ingredients.length === 0) {
    lines.push('_(none — JSON-LD recipe had no ingredient list)_');
  } else {
    for (const ing of c.ingredients) lines.push(`- ${ing}`);
  }
  lines.push('');
  lines.push('## Next step');
  lines.push('');
  lines.push(
    'Run `pnpm discover:normalize <slug>` to convert these prose lines into',
  );
  lines.push(
    'the structured `ingredients:` block the tracker needs, then the draft',
  );
  lines.push(`moves to \`${dest}\`.`);
  lines.push('');
  return lines.join('\n');
}

export interface SaveToInboxOptions {
  /** Override the inbox directory. Tests pass a tmpdir; the CLI uses INBOX_DIR. */
  dir?: string;
  /** Which recipe subcollection this draft is destined for after normalize.
   * Stored as `subtype` in the inbox frontmatter; normalize routes on it.
   * Defaults to 'adapted'. */
  subtype?: RecipeSubtype;
}

/** Write a RecipeCandidate to the inbox as a markdown draft. Returns the
 * absolute path of the file that was created. */
export async function saveToInbox(
  c: RecipeCandidate,
  opts: SaveToInboxOptions = {},
): Promise<string> {
  const dir = opts.dir ?? INBOX_DIR;
  const subtype = opts.subtype ?? 'adapted';
  await mkdir(dir, { recursive: true });
  const filename = await pickFilename(dir, slugify(c.title));
  const path = join(dir, filename);
  await writeFile(path, buildFrontmatter(c, subtype) + '\n' + buildBody(c, subtype), 'utf8');
  return path;
}
