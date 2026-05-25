import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractRecipes } from './extract.js';

const SOURCE = 'https://example.com/recipes/x';

function htmlWith(jsonLd: unknown): string {
  return `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head><body></body></html>`;
}

test('extracts a bare Recipe object', () => {
  const html = htmlWith({
    '@context': 'https://schema.org',
    '@type': 'Recipe',
    name: 'Lemon-Lentil Soup',
    author: { '@type': 'Person', name: 'A. Cook' },
    recipeIngredient: ['1 cup lentils', '1 lemon', 'salt'],
    recipeCategory: 'Soup',
    recipeCuisine: 'Mediterranean',
    recipeYield: '4 servings',
    url: 'https://example.com/recipes/lemon-lentil-soup',
  });
  const out = extractRecipes(html, SOURCE);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.title, 'Lemon-Lentil Soup');
  assert.equal(out[0]!.author, 'A. Cook');
  assert.deepEqual(out[0]!.ingredients, ['1 cup lentils', '1 lemon', 'salt']);
  assert.equal(out[0]!.category, 'Soup');
  assert.equal(out[0]!.cuisine, 'Mediterranean');
  assert.equal(out[0]!.url, 'https://example.com/recipes/lemon-lentil-soup');
  assert.equal(out[0]!.sourceHost, 'example.com');
});

test('extracts a Recipe nested inside an @graph wrapper', () => {
  const html = htmlWith({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', name: 'Article wrapper' },
      {
        '@type': 'Recipe',
        name: 'Kale Salad',
        recipeIngredient: ['1 bunch kale', 'olive oil', 'lemon juice'],
      },
    ],
  });
  const out = extractRecipes(html, SOURCE);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.title, 'Kale Salad');
  assert.equal(out[0]!.ingredients.length, 3);
});

test('extracts a Recipe when @type is an array', () => {
  const html = htmlWith({
    '@context': 'https://schema.org',
    '@type': ['Recipe', 'NewsArticle'],
    name: 'Multi-type Recipe',
    recipeIngredient: ['flour'],
  });
  const out = extractRecipes(html, SOURCE);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.title, 'Multi-type Recipe');
});

test('handles polymorphic author and image shapes', () => {
  const html = htmlWith({
    '@type': 'Recipe',
    name: 'Polymorphic',
    author: [
      { '@type': 'Person', name: 'First Author' },
      { '@type': 'Person', name: 'Second Author' },
    ],
    image: [{ url: 'https://cdn.example.com/a.jpg' }, 'https://cdn.example.com/b.jpg'],
    recipeIngredient: ['x'],
  });
  const out = extractRecipes(html, SOURCE);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.author, 'First Author');
  assert.equal(out[0]!.image, 'https://cdn.example.com/a.jpg');
});

test('accepts the legacy `ingredients` field when `recipeIngredient` is absent', () => {
  const html = htmlWith({
    '@type': 'Recipe',
    name: 'Legacy fields',
    ingredients: ['legacy item 1', 'legacy item 2'],
  });
  const out = extractRecipes(html, SOURCE);
  assert.deepEqual(out[0]!.ingredients, ['legacy item 1', 'legacy item 2']);
});

test('skips malformed JSON-LD blocks without throwing', () => {
  const html = `<!doctype html><html><head>
    <script type="application/ld+json">{ this is not json }</script>
    <script type="application/ld+json">${JSON.stringify({
      '@type': 'Recipe',
      name: 'Survived',
      recipeIngredient: ['ok'],
    })}</script>
  </head></html>`;
  const out = extractRecipes(html, SOURCE);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.title, 'Survived');
});

test('returns an empty array when no JSON-LD is present', () => {
  const html = '<!doctype html><html><body><p>no recipes here</p></body></html>';
  const out = extractRecipes(html, SOURCE);
  assert.deepEqual(out, []);
});

test('falls back to sourceUrl when the Recipe omits its own url', () => {
  const html = htmlWith({ '@type': 'Recipe', name: 'No URL', recipeIngredient: [] });
  const out = extractRecipes(html, SOURCE);
  assert.equal(out[0]!.url, SOURCE);
});
