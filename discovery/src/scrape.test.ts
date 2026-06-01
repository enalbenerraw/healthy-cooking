import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scrapeRecipes } from './scrape.js';

const SOURCE = 'https://www.example.com/recipes/x';

test('extracts a basic Recipe microdata block', () => {
  const html = `<!doctype html><html><body>
    <div itemscope itemtype="http://schema.org/Recipe">
      <h1 itemprop="name">Lemon-Lentil Soup</h1>
      <span itemprop="recipeYield">4 servings</span>
      <span itemprop="recipeCategory">Soup</span>
      <ul>
        <li itemprop="recipeIngredient">1 cup lentils</li>
        <li itemprop="recipeIngredient">1 lemon</li>
        <li itemprop="recipeIngredient">salt</li>
      </ul>
    </div>
  </body></html>`;
  const out = scrapeRecipes(html, SOURCE);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.title, 'Lemon-Lentil Soup');
  assert.deepEqual(out[0]!.ingredients, ['1 cup lentils', '1 lemon', 'salt']);
  assert.equal(out[0]!.recipeYield, '4 servings');
  assert.equal(out[0]!.category, 'Soup');
  // No own url → falls back to the page URL; host strips www.
  assert.equal(out[0]!.url, SOURCE);
  assert.equal(out[0]!.sourceHost, 'example.com');
});

test('reads property values from meta/img/time/data elements', () => {
  const html = `<!doctype html><html><body>
    <div itemscope itemtype="https://schema.org/Recipe">
      <meta itemprop="name" content="Sheet-Pan Salmon">
      <img itemprop="image" src="https://cdn.example.com/salmon.jpg">
      <time itemprop="datePublished" datetime="2026-05-01">May 1</time>
      <li itemprop="recipeIngredient">2 salmon fillets</li>
    </div>
  </body></html>`;
  const out = scrapeRecipes(html, SOURCE);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.title, 'Sheet-Pan Salmon');
  assert.equal(out[0]!.image, 'https://cdn.example.com/salmon.jpg');
  assert.equal(out[0]!.datePublished, '2026-05-01');
});

test('resolves a nested author Person without polluting ingredients', () => {
  const html = `<!doctype html><html><body>
    <div itemscope itemtype="https://schema.org/Recipe">
      <span itemprop="name">Tofu Stir-Fry</span>
      <div itemprop="author" itemscope itemtype="https://schema.org/Person">
        <span itemprop="name">J. Lemon</span>
      </div>
      <li itemprop="recipeIngredient">1 block tofu</li>
      <li itemprop="recipeIngredient">2 tbsp soy sauce</li>
    </div>
  </body></html>`;
  const out = scrapeRecipes(html, SOURCE);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.author, 'J. Lemon');
  // The Person's `name` must not leak into the recipe title or ingredients.
  assert.equal(out[0]!.title, 'Tofu Stir-Fry');
  assert.deepEqual(out[0]!.ingredients, ['1 block tofu', '2 tbsp soy sauce']);
});

test('skips a Recipe scope with no ingredient list (facts-or-nothing)', () => {
  const html = `<!doctype html><html><body>
    <div itemscope itemtype="https://schema.org/Recipe">
      <h1 itemprop="name">Ingredient-less Article</h1>
      <p itemprop="description">A story with no ingredient markup.</p>
    </div>
  </body></html>`;
  assert.deepEqual(scrapeRecipes(html, SOURCE), []);
});

test('returns [] when the page has no Recipe microdata', () => {
  const html = `<!doctype html><html><body>
    <div itemscope itemtype="https://schema.org/Article">
      <h1 itemprop="headline">Just an article</h1>
    </div>
  </body></html>`;
  assert.deepEqual(scrapeRecipes(html, SOURCE), []);
});
