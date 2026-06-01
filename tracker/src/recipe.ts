import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { MealItem, MealType, ParsedMeal } from '@healthy-cooking/shared';
import { REPO_ROOT } from './config.js';

// The subset of recipe frontmatter the tracker cares about. The site's full
// recipeSchema in site/src/content.config.ts allows additional fields (tags,
// source, summary, etc.) — those are ignored here.
const RecipeFrontmatterSchema = z.object({
  title: z.string(),
  meal_type: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  ingredients: z
    .array(
      z.object({
        name: z.string().min(1),
        qty: z.number().positive(),
        unit: z.string().min(1),
        grams: z.number().positive(),
      }),
    )
    .min(1, 'Recipe must list at least one ingredient with grams.'),
});

export interface LoadedRecipe {
  slug: string;
  title: string;
  meal_type: MealType;
  ingredients: MealItem[];
}

// Every recipe subcollection is loggable, not just `original`. Discovery
// promotes recipes into `adapted`, and `found` write-ups land their own
// ingredient lists — all carry meal_type + structured ingredients, so all
// can drive the --recipe path.
const RECIPE_COLLECTIONS = ['original', 'adapted', 'found'] as const;

function recipesRoot(): string {
  return join(REPO_ROOT, 'content', 'recipes');
}

/**
 * Find the single file backing `slug` across the recipe subcollections.
 * Throws if the slug is in none (not found) or in more than one (ambiguous)
 * — a duplicate slug should fail loudly rather than silently resolve to
 * whichever collection happens to be checked first.
 */
async function resolveRecipePath(slug: string, root: string): Promise<string> {
  const matches: { collection: string; path: string }[] = [];
  for (const collection of RECIPE_COLLECTIONS) {
    const path = join(root, collection, `${slug}.md`);
    try {
      await access(path);
      matches.push({ collection, path });
    } catch {
      // Not in this collection; keep looking.
    }
  }
  if (matches.length === 0) {
    throw new Error(
      `Recipe not found: ${slug}.md\n` +
        `  Looked in: ${RECIPE_COLLECTIONS.map((c) => `content/recipes/${c}/`).join(', ')}\n` +
        `  Create one from content/_templates/recipe.md ` +
        `(hand-written recipes go in content/recipes/original/).`,
    );
  }
  if (matches.length > 1) {
    throw new Error(
      `Recipe slug "${slug}" is ambiguous — it exists in multiple collections:\n` +
        matches.map((m) => `  - content/recipes/${m.collection}/${slug}.md`).join('\n') +
        `\n  Rename one so the slug is unique across collections.`,
    );
  }
  return matches[0]!.path;
}

/**
 * Load a repeating-meal recipe by slug (filename without .md, in any of
 * content/recipes/{original,adapted,found}/). Validates that the frontmatter
 * has a usable ingredients block. Throws with a clear hint if not. `root` is
 * overridable for testing; it defaults to the repo's content/recipes/.
 */
export async function loadRecipe(slug: string, root: string = recipesRoot()): Promise<LoadedRecipe> {
  const path = await resolveRecipePath(slug, root);
  const raw = await readFile(path, 'utf8');

  const match = raw.match(/^---\n([\s\S]*?)\n---/);
  if (!match) {
    throw new Error(`Recipe ${slug}: missing frontmatter (no leading "---" block).`);
  }

  let parsedYaml: unknown;
  try {
    parsedYaml = parseYaml(match[1]!);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Recipe ${slug}: frontmatter YAML parse error.\n  ${msg}`);
  }

  const result = RecipeFrontmatterSchema.safeParse(parsedYaml);
  if (!result.success) {
    const issues = result.error.issues
      .map((iss) => `  - ${iss.path.join('.') || '(root)'}: ${iss.message}`)
      .join('\n');
    throw new Error(
      `Recipe ${slug}: invalid frontmatter.\n${issues}\n` +
        `  Check the structure against content/_templates/recipe.md.`,
    );
  }

  return {
    slug,
    title: result.data.title,
    meal_type: result.data.meal_type,
    ingredients: result.data.ingredients,
  };
}

/**
 * Convert a loaded recipe into the same ParsedMeal shape voice/text mode
 * produces, so the downstream FDC lookup + row build + sheet append all
 * work unchanged.
 */
export function recipeToParsedMeal(recipe: LoadedRecipe): ParsedMeal {
  return {
    meal_type: recipe.meal_type,
    items: recipe.ingredients,
  };
}
