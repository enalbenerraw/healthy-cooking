import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { glob } from 'astro/loaders';

// Shared source/citation block. Required for research and for non-original
// recipes; optional otherwise.
const sourceSchema = z.object({
  author: z.string().default(''),
  url: z.string().url().or(z.literal('')).default(''),
  license: z.string().default(''),
});

const articleSchema = z.object({
  title: z.string(),
  type: z.literal('article'),
  published: z.boolean().default(false),
  date: z.coerce.date(),
  author: z.string().default('Blane Warrene'),
  tags: z.array(z.string()).default([]),
  source: sourceSchema.optional(),
  summary: z.string(),
  // Optional slug of a recipe this article is about. When set, the article
  // page renders a link to /recipes/<slug> — e.g. a longer write-up that
  // points at a `found` recipe entry.
  recipe: z.string().optional(),
});

const researchSchema = z.object({
  title: z.string(),
  type: z.literal('research'),
  published: z.boolean().default(false),
  date: z.coerce.date(),
  tags: z.array(z.string()).default([]),
  source: sourceSchema, // required for research — citations are non-negotiable
  summary: z.string(),
});

// A loggable ingredient line. Present in recipes you cook often enough to
// want exact-portion tracking; the tracker reads these directly and skips
// the AI-grams-estimation step.
const ingredientSchema = z.object({
  name: z.string(),
  qty: z.number().positive(),
  unit: z.string(),
  grams: z.number().positive(),
});

const recipeSchema = z
  .object({
    title: z.string(),
    type: z.literal('recipe'),
    subtype: z.enum(['original', 'adapted', 'found']),
    published: z.boolean().default(false),
    date: z.coerce.date(),
    tags: z.array(z.string()).default([]),
    source: sourceSchema.optional(),
    summary: z.string(),
    // Structured block read by the tracker's --recipe path. Required on every
    // recipe so the library stays loggable end-to-end: `pnpm log:recipe <slug>`
    // works for anything that ships. Grams represent a single serving.
    meal_type: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
    // Free-text shelf from the import (e.g. "Baking", "Canning"). The recipe
    // index uses it to split snack-type recipes into baking vs sauces.
    category: z.string().optional(),
    ingredients: z.array(ingredientSchema).min(1),
    // Optional presentation fields, used mainly by `found` write-ups: a photo
    // (URL or local path) of the dish you made, and your 1–5 rating. There is
    // deliberately NO instructions/method field anywhere on a recipe — for
    // `found` entries the method lives only at the source, and the page links
    // out to it. Facts (the ingredient list) are fair game; the source's
    // expressive prose is not reproduced.
    image: z.string().optional(),
    rating: z.number().int().min(1).max(5).optional(),
  })
  .refine(
    (data) =>
      data.subtype === 'original' ||
      (data.source !== undefined && data.source.url.length > 0),
    {
      message: 'Non-original recipes (subtype: adapted | found) require source.url',
      path: ['source', 'url'],
    },
  );

// One planned meal within a weekly menu. A meal is EITHER a library recipe
// (`recipe` slug → /content/recipes/<slug>, exact per-serving nutrition) or a
// discovered dish linked out to its `source`. Nutrition fields are the
// per-serving totals the planner computed (FDC-derived); they may be null when
// an FDC lookup missed — never fabricated, same rule as the tracker.
const menuMealSchema = z.object({
  meal_type: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  title: z.string(),
  recipe: z.string().optional(), // slug in /content/recipes (library meal)
  source: z.string().url().optional(), // external link (discovered meal)
  kcal: z.number().nullable().optional(),
  protein_g: z.number().nullable().optional(),
  carbs_g: z.number().nullable().optional(),
  fat_g: z.number().nullable().optional(),
  fiber_g: z.number().nullable().optional(),
  // Foods in the meal with no FDC match (counted as 0): the macros are a floor.
  nutrition_misses: z.array(z.string()).optional(),
});

// A published weekly menu. Built (by hand now, by the planner CLI later) from a
// week's key-ingredient focus and validated against daily targets derived from
// personal stats — see docs/menus.md. Like `found` recipes, the structured
// `days` are the data the page renders; the markdown body carries the prose
// intro. `published: false` keeps drafts off the public site until reviewed.
const menuSchema = z.object({
  title: z.string(),
  type: z.literal('menu'),
  published: z.boolean().default(false),
  date: z.coerce.date(),
  week_start: z.coerce.date(),
  focus_ingredients: z.array(z.string()).min(1),
  tags: z.array(z.string()).default([]),
  summary: z.string(),
  // Daily targets used to validate the week (derived from stats; see docs/menus.md).
  targets: z
    .object({
      kcal: z.number(),
      protein_g: z.number(),
      carbs_g: z.number(),
      fat_g: z.number(),
      fiber_g: z.number(),
    })
    .optional(),
  days: z
    .array(
      z.object({
        label: z.string(), // "Monday"
        meals: z.array(menuMealSchema).min(1),
      }),
    )
    .min(1),
  article: z.string().optional(), // slug of the post-week write-up
});

const articles = defineCollection({
  loader: glob({ pattern: '**/*.md', base: '../content/articles' }),
  schema: articleSchema,
});

const research = defineCollection({
  loader: glob({ pattern: '**/*.md', base: '../content/research' }),
  schema: researchSchema,
});

const recipes = defineCollection({
  loader: glob({ pattern: '**/*.md', base: '../content/recipes' }),
  schema: recipeSchema,
});

const menus = defineCollection({
  loader: glob({ pattern: '**/*.md', base: '../content/menus' }),
  schema: menuSchema,
});

export const collections = { articles, research, recipes, menus };
