import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { MealItem, MealType } from '@healthy-cooking/shared';
import { REPO_ROOT } from 'tracker/config';

/** A recipe from the on-disk library, with everything the planner needs to
 * slot it into a menu: its `refId` (the `<subtype>/<slug>` value the menu
 * schema's `recipe:` field expects), its loggable ingredient grams, and
 * whether it's published (an unpublished recipe still plans fine, but its
 * `/recipes/<refId>` link 404s on the public site until you publish it). */
export interface LibraryRecipe {
  slug: string;
  refId: string;
  subtype: Subtype;
  title: string;
  meal_type: MealType;
  ingredients: MealItem[];
  published: boolean;
  tags: string[];
}

type Subtype = (typeof SUBTYPES)[number];

const SUBTYPES = ['original', 'adapted', 'found'] as const;

// The subset of recipe frontmatter the planner reads. Mirrors the tracker's
// loader (tracker/src/recipe.ts) plus `published`/`tags` for menu linking.
const LibraryFrontmatterSchema = z.object({
  title: z.string(),
  meal_type: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  published: z.boolean().default(false),
  tags: z.array(z.string()).default([]),
  ingredients: z
    .array(
      z.object({
        name: z.string().min(1),
        qty: z.number().positive(),
        unit: z.string().min(1),
        grams: z.number().positive(),
      }),
    )
    .min(1),
});

function recipesRoot(): string {
  return join(REPO_ROOT, 'content', 'recipes');
}

async function listSlugs(dir: string): Promise<string[]> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return []; // a subcollection dir may not exist yet
  }
  return entries.filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -'.md'.length));
}

/**
 * Load every loggable recipe across content/recipes/{original,adapted,found}.
 * A file with frontmatter that doesn't satisfy the schema (no ingredients,
 * missing meal_type) is skipped with a warning rather than failing the whole
 * planning run — the same recipe would fail the site build, which is where it
 * gets fixed. `root` is overridable for testing.
 */
export async function loadLibrary(root: string = recipesRoot()): Promise<LibraryRecipe[]> {
  const recipes: LibraryRecipe[] = [];

  for (const subtype of SUBTYPES) {
    const dir = join(root, subtype);
    for (const slug of await listSlugs(dir)) {
      const raw = await readFile(join(dir, `${slug}.md`), 'utf8');
      const match = raw.match(/^---\n([\s\S]*?)\n---/);
      if (!match) {
        console.warn(`  ⚠️  ${subtype}/${slug}: no frontmatter block — skipped`);
        continue;
      }

      let parsed: unknown;
      try {
        parsed = parseYaml(match[1]!);
      } catch {
        console.warn(`  ⚠️  ${subtype}/${slug}: frontmatter YAML parse error — skipped`);
        continue;
      }

      const result = LibraryFrontmatterSchema.safeParse(parsed);
      if (!result.success) {
        console.warn(`  ⚠️  ${subtype}/${slug}: missing meal_type or ingredients — skipped`);
        continue;
      }

      recipes.push({
        slug,
        refId: `${subtype}/${slug}`,
        subtype,
        title: result.data.title,
        meal_type: result.data.meal_type,
        ingredients: result.data.ingredients,
        published: result.data.published,
        tags: result.data.tags,
      });
    }
  }

  return recipes;
}
