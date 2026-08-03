import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';
import AdmZip from 'adm-zip';
import { parsePaprikaExport } from './paprika.js';

/** Build an in-memory `.paprikarecipes` zip buffer from raw JSON objects,
 * mirroring Paprika's real format (zip of gzip-compressed per-recipe JSON)
 * without touching disk. */
function buildExport(entries: Record<string, unknown>): Buffer {
  const zip = new AdmZip();
  for (const [filename, json] of Object.entries(entries)) {
    zip.addFile(filename, gzipSync(Buffer.from(JSON.stringify(json), 'utf8')));
  }
  return zip.toBuffer();
}

test('parses a full recipe with all fields present', () => {
  const buf = buildExport({
    'Salmon.paprikarecipe': {
      name: 'Lemon Dill Salmon',
      ingredients: '1 lb salmon\n2 tbsp dill\n\n1 lemon',
      directions: 'Season salmon.\nBake at 400F for 12 minutes.',
      notes: 'Great with rice.',
      source: 'Serious Eats',
      source_url: 'https://www.seriouseats.com/lemon-dill-salmon',
      servings: '4',
      categories: ['Dinner', 'Seafood'],
    },
  });

  const recipes = parsePaprikaExport(buf);
  assert.equal(recipes.length, 1);
  const r = recipes[0]!;
  assert.equal(r.name, 'Lemon Dill Salmon');
  // Blank line in the ingredients blob is dropped.
  assert.deepEqual(r.ingredients, ['1 lb salmon', '2 tbsp dill', '1 lemon']);
  assert.equal(r.directions, 'Season salmon.\nBake at 400F for 12 minutes.');
  assert.equal(r.notes, 'Great with rice.');
  assert.equal(r.source, 'Serious Eats');
  assert.equal(r.sourceUrl, 'https://www.seriouseats.com/lemon-dill-salmon');
  assert.equal(r.servings, '4');
  assert.deepEqual(r.categories, ['Dinner', 'Seafood']);
});

test('fills in defaults for a minimal recipe with only a name', () => {
  const buf = buildExport({
    'Toast.paprikarecipe': { name: 'Toast' },
  });

  const recipes = parsePaprikaExport(buf);
  assert.equal(recipes.length, 1);
  const r = recipes[0]!;
  assert.equal(r.name, 'Toast');
  assert.deepEqual(r.ingredients, []);
  assert.equal(r.directions, '');
  assert.equal(r.notes, '');
  assert.equal(r.sourceUrl, '');
  assert.deepEqual(r.categories, []);
});

test('parses multiple entries and ignores non-.paprikarecipe files', () => {
  const zip = new AdmZip();
  zip.addFile(
    'A.paprikarecipe',
    gzipSync(Buffer.from(JSON.stringify({ name: 'A', ingredients: '1 egg' }), 'utf8')),
  );
  zip.addFile(
    'B.paprikarecipe',
    gzipSync(Buffer.from(JSON.stringify({ name: 'B', ingredients: '1 apple' }), 'utf8')),
  );
  zip.addFile('metadata.json', Buffer.from('{}', 'utf8'));

  const recipes = parsePaprikaExport(zip.toBuffer());
  assert.deepEqual(
    recipes.map((r) => r.name).sort(),
    ['A', 'B'],
  );
});

test('throws when a recipe entry has no name', () => {
  const buf = buildExport({ 'Bad.paprikarecipe': { ingredients: '1 egg' } });
  assert.throws(() => parsePaprikaExport(buf), /has no "name" field/);
});
