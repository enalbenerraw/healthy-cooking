import { readFile } from 'node:fs/promises';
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
  meal_type: z.enum(['breakfast', 'lunch', 'dinner', 'snack']).default('snack'),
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

const RECIPE_DIR = join(REPO_ROOT, 'content', 'recipes', 'original');

/**
 * Load a repeating-meal recipe by slug (filename without .md, under
 * /content/recipes/original/). Validates that the frontmatter has a
 * usable ingredients block. Throws with a clear hint if not.
 */
export async function loadRecipe(slug: string): Promise<LoadedRecipe> {
  const path = join(RECIPE_DIR, `${slug}.md`);
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    throw new Error(
      `Recipe not found: ${path}\n  Create one from content/_templates/repeating-meal.md ` +
        `and save it as content/recipes/original/${slug}.md.`,
    );
  }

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
        `  Check the structure against content/_templates/repeating-meal.md.`,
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
