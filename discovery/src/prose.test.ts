import assert from 'node:assert/strict';
import { test } from 'node:test';
import { htmlToText, proseExtractRecipe, type ProseCompleter } from './prose.js';

test('htmlToText strips non-content, prefers main, collapses whitespace', () => {
  const html = `<html><head><style>.x{}</style></head><body>
    <nav>menu menu</nav>
    <main>  Spiced   Lentil Bowl

      <p>1 cup lentils</p>
      <script>track()</script>
    </main>
    <footer>copyright</footer>
  </body></html>`;
  const text = htmlToText(html);
  assert.match(text, /Spiced Lentil Bowl/);
  assert.match(text, /1 cup lentils/);
  assert.doesNotMatch(text, /menu menu/); // nav removed
  assert.doesNotMatch(text, /copyright/); // footer removed
  assert.doesNotMatch(text, /track/); // script removed
  assert.doesNotMatch(text, / {2,}/); // runs of spaces collapsed
});

/** A fake completer returning a fixed parse, so mapping is tested offline. */
const fakeCompleter =
  (out: Awaited<ReturnType<ProseCompleter>>): ProseCompleter =>
  async () =>
    out;

test('proseExtractRecipe maps a recipe to a facts-only candidate', async () => {
  const c = await proseExtractRecipe(
    '<main>recipe</main>',
    'https://www.brianlagerstrom.com/recipes/weeknight-pasta',
    fakeCompleter({
      is_recipe: true,
      title: 'Weeknight Pasta',
      ingredients: ['1 lb pasta', '2 tbsp olive oil', '  '], // blank dropped
      author: 'Brian Lagerstrom',
      recipe_yield: '4 servings',
      description: 'A fast pasta.',
    }),
  );
  assert.ok(c);
  assert.equal(c.title, 'Weeknight Pasta');
  assert.deepEqual(c.ingredients, ['1 lb pasta', '2 tbsp olive oil']);
  assert.equal(c.sourceHost, 'brianlagerstrom.com'); // www. stripped
  assert.equal(c.author, 'Brian Lagerstrom');
  assert.equal(c.recipeYield, '4 servings');
  assert.equal(c.category, null); // facts the LLM path doesn't supply stay null
  assert.equal(c.image, null);
});

test('proseExtractRecipe returns null when the page is not a recipe', async () => {
  const c = await proseExtractRecipe(
    '<main>an article</main>',
    'https://example.com/post',
    fakeCompleter({ is_recipe: false, title: '', ingredients: [], author: null, recipe_yield: null, description: null }),
  );
  assert.equal(c, null);
});

test('proseExtractRecipe returns null when ingredients are empty (never fabricated)', async () => {
  const c = await proseExtractRecipe(
    '<main>recipe-ish</main>',
    'https://example.com/r',
    fakeCompleter({ is_recipe: true, title: 'Has a title', ingredients: ['  ', ''], author: null, recipe_yield: null, description: null }),
  );
  assert.equal(c, null);
});

test('proseExtractRecipe returns null for empty page text without calling the model', async () => {
  let called = false;
  const c = await proseExtractRecipe('<main></main>', 'https://example.com/r', async () => {
    called = true;
    return null;
  });
  assert.equal(c, null);
  assert.equal(called, false); // short-circuits on empty text
});
