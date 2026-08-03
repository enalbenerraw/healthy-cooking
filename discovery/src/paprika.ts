import { gunzipSync } from 'node:zlib';
import AdmZip from 'adm-zip';

// A Paprika 3 `.paprikarecipes` export is a zip archive containing one
// `<name>.paprikarecipe` entry per recipe; each entry is itself gzip-compressed
// JSON. Field presence varies across Paprika versions, so every field here is
// read defensively — only `name` is truly required.
interface RawPaprikaJson {
  name?: string;
  ingredients?: string;
  directions?: string;
  notes?: string;
  source?: string;
  source_url?: string;
  servings?: string;
  categories?: unknown;
}

export interface ParsedPaprikaRecipe {
  name: string;
  /** One entry per non-blank ingredient line, in source order. */
  ingredients: string[];
  directions: string;
  notes: string;
  source: string;
  sourceUrl: string;
  servings: string;
  categories: string[];
}

function splitLines(raw: string | undefined): string[] {
  return (raw ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function toStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
}

function mapRecipe(raw: RawPaprikaJson, ref: string): ParsedPaprikaRecipe {
  const name = raw.name?.trim();
  if (!name) throw new Error(`Paprika entry ${ref} has no "name" field.`);
  return {
    name,
    ingredients: splitLines(raw.ingredients),
    directions: (raw.directions ?? '').trim(),
    notes: (raw.notes ?? '').trim(),
    source: (raw.source ?? '').trim(),
    sourceUrl: (raw.source_url ?? '').trim(),
    servings: (raw.servings ?? '').trim(),
    categories: toStringArray(raw.categories),
  };
}

/** Parse a `.paprikarecipes` export into recipe records. Accepts a file path
 * or an in-memory Buffer (tests build a fixture zip without touching disk).
 * Throws on a genuinely unreadable archive; skips individual entries that
 * aren't `.paprikarecipe` files rather than failing the whole import. */
export function parsePaprikaExport(input: string | Buffer): ParsedPaprikaRecipe[] {
  const zip = new AdmZip(input);
  const recipes: ParsedPaprikaRecipe[] = [];
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory || !entry.entryName.endsWith('.paprikarecipe')) continue;
    const gzipped = entry.getData();
    const json = gunzipSync(gzipped).toString('utf8');
    const raw = JSON.parse(json) as RawPaprikaJson;
    recipes.push(mapRecipe(raw, entry.entryName));
  }
  return recipes;
}
