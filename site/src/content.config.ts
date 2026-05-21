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
  tags: z.array(z.string()).default([]),
  source: sourceSchema.optional(),
  summary: z.string(),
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
