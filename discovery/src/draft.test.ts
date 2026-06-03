import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDraft, bodyIsEmpty, setScalar, type ParsedRecipe } from './draft.js';

test('bodyIsEmpty treats whitespace and HTML comments as empty', () => {
  assert.equal(bodyIsEmpty(''), true);
  assert.equal(bodyIsEmpty('\n  \n'), true);
  assert.equal(bodyIsEmpty('<!-- a guidance comment -->\n\n'), true);
  assert.equal(bodyIsEmpty('A real intro sentence.'), false);
  assert.equal(bodyIsEmpty('<!-- note -->\n## Ingredients\n- oats'), false);
});

test('setScalar replaces an existing key line and preserves others', () => {
  const fm = 'title: Old\nmeal_type: breakfast\nsummary: terse';
  const out = setScalar(fm, 'summary', 'A better one-liner');
  assert.match(out, /^summary: "A better one-liner"$/m);
  assert.match(out, /^title: Old$/m); // other lines untouched
  assert.match(out, /^meal_type: breakfast$/m);
});

test('setScalar inserts the key when absent', () => {
  const fm = 'title: Old\nmeal_type: breakfast';
  const out = setScalar(fm, 'summary', 'New');
  assert.match(out, /^summary: "New"$/m);
});

test('setScalar JSON-encodes values with special characters', () => {
  const out = setScalar('title: x', 'title', 'Blane’s "Best" Smoothie');
  assert.match(out, /^title: "Blane’s \\"Best\\" Smoothie"$/m);
});

test('applyDraft updates title/summary, preserves frontmatter, sets body', () => {
  const recipe: ParsedRecipe = {
    slug: 'x',
    path: '/tmp/x.md',
    frontmatterText:
      'title: Old Title\ntype: recipe\nsubtype: original\npublished: false\nmeal_type: dinner\nsummary: terse\ningredients:\n  - name: tofu\n    qty: 1\n    unit: block\n    grams: 200',
    body: '',
    data: {
      title: 'Old Title',
      subtype: 'original',
      summary: 'terse',
      meal_type: 'dinner',
      ingredients: [{ name: 'tofu', qty: 1, unit: 'block', grams: 200 }],
    },
  };
  const out = applyDraft(recipe, {
    title: 'Polished Title',
    summary: 'A crisp one-liner',
    body_markdown: 'Intro.\n\n## Ingredients\n- 1 block tofu\n\n## Method\n1. Cook it.',
  });

  // Frontmatter updated where expected, preserved elsewhere.
  assert.match(out, /^title: "Polished Title"$/m);
  assert.match(out, /^summary: "A crisp one-liner"$/m);
  assert.match(out, /^subtype: original$/m);
  assert.match(out, /^published: false$/m);
  assert.match(out, /^ {2}- name: tofu$/m);
  // Body follows the closing fence; method drafted.
  assert.match(out, /\n---\n\nIntro\./);
  assert.match(out, /## Method\n1\. Cook it\./);
  // Well-formed single frontmatter block.
  assert.equal(out.startsWith('---\n'), true);
  assert.equal(out.match(/^---$/gm)?.length, 2);
});
