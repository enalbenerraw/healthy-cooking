import { defineCollection, z } from 'astro:content';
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

export const collections = { articles, research, recipes };
