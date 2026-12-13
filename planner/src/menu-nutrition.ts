// Backfill per-meal nutrition into a published (or draft) menu file.
//
// Hand-authored menus carry planned dishes with null macros. This fills them
// from the same pipeline the tracker logs with: prepareLog() parses the dish
// title into foods + gram portions (Claude), and every nutrient comes from
// USDA FoodData Central. Library-recipe meals use the recipe's exact
// ingredient grams instead. An item FDC can't match contributes 0 and is
// recorded under `nutrition_misses` (the totals are then a floor), never
// guessed. Already-filled meals are left alone unless `force` is set.
//
// The YAML frontmatter is edited as a document, so comments, key order, and
// the markdown body survive the rewrite.

import { readFileSync, writeFileSync } from 'node:fs';
import type { MealRow } from '@healthy-cooking/shared';
import { prepareLog, type PreparedLog, type LogInput } from 'tracker/log-core';
import { isMap, isSeq, parseDocument, type YAMLMap } from 'yaml';

const NUTRIENTS = ['kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g'] as const;
type Totals = Record<(typeof NUTRIENTS)[number], number>;

export interface MealResult {
  day: string;
  meal_type: string;
  title: string;
  basis: 'recipe' | 'parsed';
  totals: Totals;
  items: { name: string; grams: number; fdc: string | null }[];
  misses: string[];
}

export interface MenuNutritionPlan {
  results: MealResult[];
  /** The rewritten file contents; write it to apply the plan. */
  content: string;
}

type Prepare = (input: LogInput) => Promise<PreparedLog>;

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/;
const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Sum log rows into per-meal totals; null nutrients (FDC misses) count as 0. */
export function sumRows(rows: MealRow[]): Totals {
  const t: Totals = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0 };
  for (const row of rows) for (const k of NUTRIENTS) t[k] += row[k] ?? 0;
  return {
    kcal: Math.round(t.kcal),
    protein_g: round1(t.protein_g),
    carbs_g: round1(t.carbs_g),
    fat_g: round1(t.fat_g),
    fiber_g: round1(t.fiber_g),
  };
}

/** The transcript handed to the meal parser for one planned dish. Framed as a
 * single adult serving eaten by the cook, so split plates ("salmon for me,
 * tofu for my wife") count only the cook's own plate, and spelled out as
 * ingredients so a composed dish ("lentil curry") is looked up per ingredient
 * rather than as a dish name USDA doesn't carry. */
export function mealTranscript(mealType: string, title: string): string {
  return (
    `For ${mealType} I ate one adult serving of: ${title}. Count only my own plate. ` +
    `I'm describing each ingredient of that serving separately, with its own amount, ` +
    `including the main ingredients of any soup, curry, stir-fry, sauce, or dressing.`
  );
}

/**
 * Compute nutrition for every meal in a menu file that lacks it and return the
 * rewritten file. Nothing is written here; the caller decides.
 */
export async function planMenuNutrition(
  source: string,
  opts: { force?: boolean; prepare?: Prepare } = {},
): Promise<MenuNutritionPlan> {
  const prepare = opts.prepare ?? ((input: LogInput) => prepareLog(input));
  const match = FRONTMATTER.exec(source);
  if (!match) throw new Error('Menu file has no YAML frontmatter.');
  const doc = parseDocument(match[1]);
  const days = doc.get('days');
  if (!isSeq(days)) throw new Error('Menu frontmatter has no `days:` list.');

  // Collect the meals to fill, then resolve them one at a time: each meal's
  // items already look up concurrently inside prepareLog, and resolving a
  // whole week at once bursts USDA into 503s.
  const jobs: { day: string; meal: YAMLMap }[] = [];
  for (const day of days.items) {
    if (!isMap(day)) continue;
    const meals = day.get('meals');
    if (!isSeq(meals)) continue;
    for (const meal of meals.items) {
      if (!isMap(meal)) continue;
      const kcal = meal.get('kcal');
      if (!opts.force && typeof kcal === 'number') continue;
      jobs.push({ day: String(day.get('label')), meal });
    }
  }

  const results: MealResult[] = [];
  for (const { day, meal } of jobs) {
    const title = String(meal.get('title'));
    const mealType = String(meal.get('meal_type'));
    const recipe = meal.get('recipe');
    const basis = typeof recipe === 'string' && recipe ? 'recipe' : 'parsed';
    const prepared = await prepare(
      basis === 'recipe'
        ? { kind: 'recipe', recipeSlug: String(recipe).replace(/^.*\//, '') }
        : { kind: 'text', transcript: mealTranscript(mealType, title) },
    );
    results.push({
      day,
      meal_type: mealType,
      title,
      basis,
      totals: sumRows(prepared.rows),
      items: prepared.rows.map((r) => ({ name: r.item, grams: r.grams, fdc: r.fdc_description })),
      misses: [
        ...prepared.misses,
        ...prepared.resolutions.flatMap((r) => (r.kind === 'recipe' ? r.misses : [])),
      ],
    });
  }

  results.forEach((result, i) => {
    const { meal } = jobs[i];
    for (const k of NUTRIENTS) meal.set(k, result.totals[k]);
    if (result.misses.length) meal.set('nutrition_misses', result.misses);
    else meal.delete('nutrition_misses');
  });

  const yaml = doc.toString({ lineWidth: 0 }).trimEnd();
  return { results, content: source.replace(FRONTMATTER, `---\n${yaml}\n---\n`) };
}

/** Read, plan, and (unless dryRun) write a menu file. */
export async function fillMenuFile(
  path: string,
  opts: { force?: boolean; prepare?: Prepare } = {},
): Promise<MenuNutritionPlan> {
  return planMenuNutrition(readFileSync(path, 'utf8'), opts);
}

export function writeMenuFile(path: string, plan: MenuNutritionPlan): void {
  writeFileSync(path, plan.content);
}
