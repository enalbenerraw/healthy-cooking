import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadRecipe } from './recipe.js';

const VALID = `---
title: Test Recipe
meal_type: dinner
ingredients:
  - name: tofu
    qty: 1
    unit: block
    grams: 200
---
Body text.
`;

/** Build a temp content/recipes/ tree, run `fn` with its root, then clean up. */
async function withRecipes(
  files: Record<string, string>,
  fn: (root: string) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'recipes-'));
  try {
    for (const [rel, body] of Object.entries(files)) {
      const path = join(root, rel);
      await mkdir(join(path, '..'), { recursive: true });
      await writeFile(path, body);
    }
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('loadRecipe resolves a recipe in the adapted collection', async () => {
  await withRecipes({ 'adapted/gochujang-bucatini.md': VALID }, async (root) => {
    const recipe = await loadRecipe('gochujang-bucatini', root);
    assert.equal(recipe.title, 'Test Recipe');
    assert.equal(recipe.meal_type, 'dinner');
    assert.equal(recipe.ingredients[0]!.name, 'tofu');
  });
});

test('loadRecipe resolves a recipe in the original collection', async () => {
  await withRecipes({ 'original/my-meal.md': VALID }, async (root) => {
    const recipe = await loadRecipe('my-meal', root);
    assert.equal(recipe.ingredients.length, 1);
  });
});

test('loadRecipe throws not-found listing all collections', async () => {
  await withRecipes({ 'original/other.md': VALID }, async (root) => {
    await assert.rejects(
      () => loadRecipe('missing', root),
      /not found[\s\S]*original\/[\s\S]*adapted\/[\s\S]*found\//,
    );
  });
});

test('loadRecipe throws on a slug that exists in two collections', async () => {
  await withRecipes(
    { 'original/dup.md': VALID, 'adapted/dup.md': VALID },
    async (root) => {
      await assert.rejects(() => loadRecipe('dup', root), /ambiguous/);
    },
  );
});

test('loadRecipe rejects invalid frontmatter (non-positive grams)', async () => {
  const bad = VALID.replace('grams: 200', 'grams: 0');
  await withRecipes({ 'found/bad.md': bad }, async (root) => {
    await assert.rejects(() => loadRecipe('bad', root), /invalid frontmatter/);
  });
});
