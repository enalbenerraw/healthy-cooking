import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { test } from 'node:test';
import {
  type InboxRecipe,
  toPerServing,
  type Normalization,
  readInbox,
  writeNormalized,
} from './normalize.js';

// Helper to build a minimally valid InboxRecipe in tests without going
// through readInbox (which reads from a fixed inbox dir).
function inbox(overrides: Partial<InboxRecipe['frontmatter']> = {}): InboxRecipe {
  const fm = {
    title: 'Garlicky Gochujang Tomato Bucatini',
    subtype: 'adapted' as const,
    source: {
      author: 'Laila Ibrahim',
      url: 'https://www.seriouseats.com/garlicky-gochujang-tomato-bucatini-recipe-11983201',
      license: '',
    },
    recipe_yield: '4',
    category: 'Dinner',
    cuisine: 'Italian, Fusion',
    ingredients_prose: [
      '1 pound (450 g) dried bucatini',
      '3 tablespoons (45 ml) extra-virgin olive oil',
      'Kosher salt',
    ],
    ...overrides,
  };
  const rawFrontmatter = [
    `title: ${JSON.stringify(fm.title)}`,
    `type: recipe`,
    `subtype: ${fm.subtype}`,
    `published: false`,
    `date: 2026-05-28`,
    `tags: []`,
    `summary: "A bright weeknight pasta."`,
    `source:`,
    `  author: ${JSON.stringify(fm.source!.author)}`,
    `  url: ${JSON.stringify(fm.source!.url)}`,
    `  license: ${JSON.stringify(fm.source!.license)}`,
    `recipe_yield: ${JSON.stringify(String(fm.recipe_yield))}`,
    `category: ${JSON.stringify(fm.category)}`,
    `cuisine: ${JSON.stringify(fm.cuisine)}`,
    `source_host: "seriouseats.com"`,
    `ingredients_prose:`,
    ...fm.ingredients_prose.map((line) => `  - ${JSON.stringify(line)}`),
  ].join('\n');
  return { slug: 'bucatini', frontmatter: fm, rawFrontmatter };
}

function proposal(): Normalization {
  return {
    servings: 4,
    meal_type: 'dinner',
    lines: [
      { kind: 'row', name: 'bucatini', qty: 4, unit: 'oz', grams: 113 },
      { kind: 'row', name: 'olive oil', qty: 0.75, unit: 'tbsp', grams: 11 },
      { kind: 'skip', reason: 'seasoning, minimal calories' },
    ],
  };
}

test('writeNormalized produces a file that satisfies the strict recipe schema', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'adapted-test-'));
  try {
    const path = await writeNormalized(inbox(), proposal(), { outDir: dir });
    const content = await readFile(path, 'utf8');
    const fmEnd = content.indexOf('\n---\n', 4);
    assert.ok(fmEnd > 0);
    const fm = content.slice(4, fmEnd);

    // Strict-schema-required fields
    assert.match(fm, /^title: "Garlicky Gochujang Tomato Bucatini"$/m);
    assert.match(fm, /^subtype: adapted$/m);
    assert.match(fm, /^published: false$/m);
    assert.match(fm, /^meal_type: dinner$/m);
    // summary carries through verbatim from inbox — must NOT be re-quoted
    // (regression check: previously JSON.stringify wrapped an already-quoted
    // value, producing "\"...\"").
    assert.match(fm, /^summary: "A bright weeknight pasta\."$/m);
    assert.doesNotMatch(fm, /summary: "\\"/);
    assert.match(fm, /^source:$/m);
    assert.match(fm, /^ {2}url: "https:\/\/www\.seriouseats\.com\//m);

    // Structured ingredients block (one entry per non-skipped proposal row)
    assert.match(fm, /^ingredients:$/m);
    assert.match(fm, /^ {2}- name: "bucatini"$/m);
    assert.match(fm, /^ {4}qty: 4$/m);
    assert.match(fm, /^ {4}grams: 113$/m);
    assert.match(fm, /^ {2}- name: "olive oil"$/m);

    // Provenance carry-through: original prose preserved
    assert.match(fm, /^ingredients_prose:$/m);
    assert.match(fm, /^ {2}- "1 pound \(450 g\) dried bucatini"$/m);

    // Skipped lines recorded with reasons for audit
    assert.match(fm, /^normalize_skipped:$/m);
    assert.match(fm, /^ {4}reason: "seasoning, minimal calories"$/m);

    // Provenance scalars carry through unmodified (they came from the raw FM)
    assert.match(fm, /^recipe_yield: "4"$/m);
    assert.match(fm, /^category: "Dinner"$/m);
    assert.match(fm, /^source_host: "seriouseats\.com"$/m);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('writeNormalized refuses to overwrite an existing adapted file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'adapted-test-'));
  try {
    await writeNormalized(inbox(), proposal(), { outDir: dir });
    await assert.rejects(
      () => writeNormalized(inbox(), proposal(), { outDir: dir }),
      /Refusing to overwrite/,
    );
    const files = await readdir(dir);
    assert.equal(files.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('writeNormalized writes only structured rows; skipped lines are not in ingredients[]', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'adapted-test-'));
  try {
    const path = await writeNormalized(inbox(), proposal(), { outDir: dir });
    const fm = (await readFile(path, 'utf8')).split('---\n')[1] ?? '';
    // Two row proposals → two name entries under ingredients:
    const nameMatches = fm.match(/^ {2}- name: /gm) ?? [];
    assert.equal(nameMatches.length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('writeNormalized for a found inbox writes subtype found + write-up body, no method', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'found-test-'));
  try {
    const path = await writeNormalized(inbox({ subtype: 'found' }), proposal(), { outDir: dir });
    const content = await readFile(path, 'utf8');
    const fmEnd = content.indexOf('\n---\n', 4);
    const fm = content.slice(4, fmEnd);
    const body = content.slice(fmEnd + 5);

    // Frontmatter still carries the loggable structured block + source.
    assert.match(fm, /^subtype: found$/m);
    assert.match(fm, /^meal_type: dinner$/m);
    assert.match(fm, /^ {2}- name: "bucatini"$/m);
    assert.match(fm, /^source:$/m);
    // The source's description is NOT carried into a found summary — the
    // write-up's summary is the user's own words, not republished prose.
    assert.match(fm, /^summary: ""$/m);

    // Body is a write-up scaffold — NOT the imported ingredient prose, and
    // there is no Method/Instructions heading (the no-reproduction guardrail).
    assert.doesNotMatch(body, /## Ingredients \(as imported\)/);
    assert.doesNotMatch(body, /##\s*(Method|Instructions)/i);
    assert.match(body, /keep coming back to/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('readInbox surfaces a clear error when the file is missing', async () => {
  await assert.rejects(
    () => readInbox('this-slug-definitely-does-not-exist-12345'),
    /Inbox file not found/,
  );
});

test('readInbox parses a valid inbox file and surfaces structured frontmatter', async () => {
  // Write a fixture into the actual INBOX_DIR temporarily, then clean up.
  // Importing INBOX_DIR to keep the test honest about the production path.
  const { INBOX_DIR } = await import('./inbox.js');
  await mkdir(INBOX_DIR, { recursive: true });
  const slug = '__test_fixture_normalize_readInbox__';
  const path = join(INBOX_DIR, `${slug}.md`);
  const content = [
    '---',
    'title: "Test Fixture"',
    'type: recipe',
    'subtype: adapted',
    'published: false',
    'date: 2026-05-28',
    'tags: []',
    'summary: ""',
    'source:',
    '  author: "Test Author"',
    '  url: "https://example.com/recipe"',
    '  license: ""',
    'recipe_yield: "2"',
    'ingredients_prose:',
    '  - "1 cup lentils"',
    '  - "1 lemon"',
    '---',
    '',
    'body',
  ].join('\n');
  await writeFile(path, content, 'utf8');
  try {
    const inbox = await readInbox(slug);
    assert.equal(inbox.slug, slug);
    assert.equal(inbox.frontmatter.title, 'Test Fixture');
    assert.equal(inbox.frontmatter.subtype, 'adapted');
    assert.equal(inbox.frontmatter.recipe_yield, '2');
    assert.deepEqual(inbox.frontmatter.ingredients_prose, ['1 cup lentils', '1 lemon']);
    assert.equal(inbox.frontmatter.source?.url, 'https://example.com/recipe');
  } finally {
    await rm(path, { force: true });
  }
});

test('toPerServing divides whole-recipe rows by servings and leaves skips alone', () => {
  const batch: Normalization = {
    servings: 6,
    meal_type: 'lunch',
    lines: [
      { kind: 'row', name: 'eggs', qty: 10, unit: 'piece', grams: 500 },
      { kind: 'row', name: 'mayonnaise', qty: 0.5, unit: 'cup', grams: 118 },
      { kind: 'skip', reason: 'seasoning' },
    ],
  };
  const per = toPerServing(batch);
  assert.deepEqual(per.lines[0], { kind: 'row', name: 'eggs', qty: 1.67, unit: 'piece', grams: 83.3 });
  assert.deepEqual(per.lines[1], { kind: 'row', name: 'mayonnaise', qty: 0.08, unit: 'cup', grams: 19.7 });
  assert.deepEqual(per.lines[2], { kind: 'skip', reason: 'seasoning' });
  assert.equal(per.servings, 6);
});
