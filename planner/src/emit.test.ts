import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse as parseYaml } from 'yaml';
import type { DailyTargets } from '@healthy-cooking/shared';
import { buildMenu, isoWeekLabel, upcomingMonday, weekdayLabels } from './emit.js';
import type { FocusSession, MenuDay } from './types.js';

const TARGETS: DailyTargets = { kcal: 2400, protein_g: 100, carbs_g: 320, fat_g: 80, fiber_g: 34 };
const FOCUS: FocusSession = {
  focus_ingredients: ['salmon', 'lentils', 'kale', 'tofu'],
  notes: null,
  proteins: ['salmon', 'lentils', 'tofu'],
  dish_type: 'main',
};

test('upcomingMonday returns the Monday on or after the date', () => {
  // 2026-06-08 is a Monday; 2026-06-03 is the Wednesday before it.
  assert.equal(upcomingMonday(new Date(2026, 5, 3)).getDate(), 8);
  assert.equal(upcomingMonday(new Date(2026, 5, 8)).getDate(), 8); // already Monday
});

test('isoWeekLabel matches the ISO week of the Monday', () => {
  assert.equal(isoWeekLabel(new Date(2026, 5, 8)), '2026-w24');
});

test('weekdayLabels yields Monday-first day names', () => {
  assert.deepEqual(weekdayLabels(3), ['Monday', 'Tuesday', 'Wednesday']);
  assert.equal(weekdayLabels(7).length, 7);
  assert.equal(weekdayLabels(7)[6], 'Sunday');
});

test('buildMenu emits parseable, schema-shaped frontmatter and a draft body', () => {
  const days: MenuDay[] = [
    {
      label: 'Monday',
      meals: [
        {
          meal_type: 'breakfast',
          title: 'Berry smoothie',
          recipe: 'original/breakfastsmoothie',
          kcal: 420,
          protein_g: 30,
          carbs_g: 55,
          fat_g: 10,
          fiber_g: 8,
        },
        {
          meal_type: 'snack',
          title: 'TODO: snack idea (salmon / lentils)',
          kcal: null,
          protein_g: null,
          carbs_g: null,
          fat_g: null,
          fiber_g: null,
        },
      ],
    },
  ];

  const rendered = buildMenu({
    focus: FOCUS,
    targets: TARGETS,
    days,
    weekStart: new Date(2026, 5, 8),
    today: new Date(2026, 5, 4),
  });

  assert.equal(rendered.filename, '2026-w24-salmon-lentils-kale.md');
  assert.match(rendered.content, /_Draft —/);

  const fmText = rendered.content.match(/^---\n([\s\S]*?)\n---/)![1]!;
  const fm = parseYaml(fmText);

  assert.equal(fm.type, 'menu');
  assert.equal(fm.published, false);
  assert.equal(fm.week_start, '2026-06-08');
  assert.equal(fm.date, '2026-06-04');
  assert.match(fm.title, /^Week of June 8 — Salmon, Lentils, Kale & Tofu/);
  assert.deepEqual(fm.focus_ingredients, ['salmon', 'lentils', 'kale', 'tofu']);
  assert.deepEqual(fm.targets, TARGETS);
  assert.equal(fm.days.length, 1);
  assert.equal(fm.days[0].meals[0].recipe, 'original/breakfastsmoothie');
  // an unset optional (recipe/source on the stub) must be omitted, not null
  assert.equal('recipe' in fm.days[0].meals[1], false);
  assert.equal(fm.days[0].meals[1].kcal, null);
});
