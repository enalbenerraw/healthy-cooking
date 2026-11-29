import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectionSchema } from './fdc-select.js';

const candidates = [
  { fdcId: 169269, description: 'Potato salad, home-prepared' },
  { fdcId: 169056, description: 'Salad dressing, coleslaw' },
];

test('selectionSchema accepts a listed id or "none"', () => {
  const schema = selectionSchema(candidates);
  assert.equal(schema.parse({ fdc_id: '169269', usda_name: null }).fdc_id, '169269');
  assert.equal(schema.parse({ fdc_id: 'none', usda_name: 'Milk, whole' }).usda_name, 'Milk, whole');
});

test('selectionSchema rejects an id that was not offered', () => {
  const schema = selectionSchema(candidates);
  assert.throws(() => schema.parse({ fdc_id: '123', usda_name: null }));
});

test('selectionSchema tolerates a candidate id listed twice', () => {
  const schema = selectionSchema([...candidates, candidates[0]!]);
  assert.equal(schema.parse({ fdc_id: '169269', usda_name: null }).fdc_id, '169269');
});
