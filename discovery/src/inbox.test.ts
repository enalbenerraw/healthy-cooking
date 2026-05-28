import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { RecipeCandidate } from '@healthy-cooking/shared';
import { saveToInbox, slugify } from './inbox.js';

function makeCandidate(overrides: Partial<RecipeCandidate> = {}): RecipeCandidate {
  return {
    url: 'https://example.com/recipes/lemon-lentil-soup',
    sourceHost: 'example.com',
    title: 'Lemon-Lentil Soup',
    author: 'A. Cook',
    ingredients: ['1 cup lentils', '1 lemon', 'salt'],
    category: 'Soup',
    cuisine: 'Mediterranean',
    recipeYield: '4 servings',
    description: 'A bright weeknight soup.',
    image: 'https://example.com/img.jpg',
    datePublished: '2024-01-15',
    license: null,
    ...overrides,
  };
}

test('slugify produces filesystem-safe kebab-case', () => {
  assert.equal(slugify('Lemon-Lentil Soup'), 'lemon-lentil-soup');
  assert.equal(slugify('  Many   Spaces  '), 'many-spaces');
  assert.equal(slugify("Bob's BBQ & Grill"), 'bob-s-bbq-grill');
});

test('slugify strips diacritics', () => {
  assert.equal(slugify('Crème brûlée'), 'creme-brulee');
  assert.equal(slugify('Niçoise Salad'), 'nicoise-salad');
});

test('slugify caps length at 60 chars without trailing hyphen', () => {
  const long = 'a'.repeat(40) + ' ' + 'b'.repeat(40);
  const out = slugify(long);
  assert.ok(out.length <= 60, `slug too long: ${out.length}`);
  assert.ok(!out.endsWith('-'), `slug ends with hyphen: ${out}`);
});

test('slugify falls back to "untitled" when input is empty after cleaning', () => {
  assert.equal(slugify(''), 'untitled');
  assert.equal(slugify('!!!'), 'untitled');
  assert.equal(slugify('   '), 'untitled');
});

test('saveToInbox writes a valid markdown draft with all required frontmatter', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'inbox-test-'));
  try {
    const path = await saveToInbox(makeCandidate(), { dir });
    const content = await readFile(path, 'utf8');

    // Frontmatter fence and required fields
    assert.ok(content.startsWith('---\n'), 'missing frontmatter open fence');
    const fmEnd = content.indexOf('\n---\n', 4);
    assert.ok(fmEnd > 0, 'missing frontmatter close fence');
    const fm = content.slice(4, fmEnd);

    assert.match(fm, /^title: "Lemon-Lentil Soup"$/m);
    assert.match(fm, /^type: recipe$/m);
    assert.match(fm, /^subtype: adapted$/m);
    assert.match(fm, /^published: false$/m);
    assert.match(fm, /^source:$/m);
    assert.match(fm, /^ {2}author: "A\. Cook"$/m);
    assert.match(fm, /^ {2}url: "https:\/\/example\.com\/recipes\/lemon-lentil-soup"$/m);
    assert.match(fm, /^recipe_yield: "4 servings"$/m);
    assert.match(fm, /^category: "Soup"$/m);
    assert.match(fm, /^cuisine: "Mediterranean"$/m);
    assert.match(fm, /^source_host: "example\.com"$/m);

    // ingredients_prose carries through the raw lines verbatim
    assert.match(fm, /^ingredients_prose:\n {2}- "1 cup lentils"\n {2}- "1 lemon"\n {2}- "salt"$/m);

    // Body has the readable list and the next-step pointer
    const body = content.slice(fmEnd + 5);
    assert.match(body, /## Ingredients \(as imported\)/);
    assert.match(body, /- 1 cup lentils/);
    assert.match(body, /pnpm discover:normalize <slug>/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('saveToInbox dedupes filename collisions with -2, -3 suffixes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'inbox-test-'));
  try {
    const c = makeCandidate();
    const a = await saveToInbox(c, { dir });
    const b = await saveToInbox(c, { dir });
    const cc = await saveToInbox(c, { dir });

    assert.notEqual(a, b);
    assert.notEqual(b, cc);
    const names = (await readdir(dir)).sort();
    assert.deepEqual(names, [
      'lemon-lentil-soup-2.md',
      'lemon-lentil-soup-3.md',
      'lemon-lentil-soup.md',
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('saveToInbox omits optional fields when the candidate lacks them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'inbox-test-'));
  try {
    const path = await saveToInbox(
      makeCandidate({
        author: null,
        category: null,
        cuisine: null,
        recipeYield: null,
        image: null,
        datePublished: null,
        description: null,
      }),
      { dir },
    );
    const fm = (await readFile(path, 'utf8')).split('---\n')[1] ?? '';
    assert.doesNotMatch(fm, /^recipe_yield:/m);
    assert.doesNotMatch(fm, /^category:/m);
    assert.doesNotMatch(fm, /^cuisine:/m);
    assert.doesNotMatch(fm, /^image:/m);
    // author still emitted as empty string so source: block stays well-formed
    assert.match(fm, /^ {2}author: ""$/m);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
