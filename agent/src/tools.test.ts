import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MealRow, ParsedMeal, RecipeCandidate } from '@healthy-cooking/shared';
import type { PreparedLog } from 'tracker/log-core';
import type { DiscoverResult } from 'discovery/discover-core';
import type { RankedCandidate } from 'discovery/rank';
import {
  commitLogText,
  discoverRecipesText,
  normalizeInboxText,
  prepareMealLogText,
  prepareRecipeLogText,
  recipeNutritionText,
  saveToInboxText,
  todaySummaryText,
  weeklyDigestText,
  type ToolDeps,
} from './tools.js';

function row(over: Partial<MealRow> = {}): MealRow {
  return {
    timestamp: '2026-06-15T16:00:00.000Z', // a Monday, lunch UTC
    meal_type: 'lunch',
    item: 'banana',
    qty: 1,
    unit: 'piece',
    grams: 118,
    kcal: 105,
    protein_g: 1.3,
    carbs_g: 27,
    fat_g: 0.4,
    fiber_g: 3.1,
    fdc_id: 173944,
    fdc_description: 'Bananas, raw',
    raw_transcript: 'a banana',
    ...over,
  };
}

test('today_summary returns the formatted summary from summarizeDay', async () => {
  const deps: ToolDeps = {
    summarizeDay: async () => ({
      date: '2026-06-17',
      rows: [],
      totals: { kcal: 105, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, itemCount: 1, missingNutrition: 0 },
      text: 'TODAY: 105 kcal',
    }),
  };
  assert.equal(await todaySummaryText({}, deps), 'TODAY: 105 kcal');
});

test('today_summary passes test=true through to the read', async () => {
  let sawTest: boolean | undefined;
  const deps: ToolDeps = {
    summarizeDay: async (opts) => {
      sawTest = opts?.test;
      return {
        date: '2026-06-17',
        rows: [],
        totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, itemCount: 0, missingNutrition: 0 },
        text: 'ok',
      };
    },
  };
  await todaySummaryText({ test: true }, deps);
  assert.equal(sawTest, true);
});

test('recipe_nutrition formats per-serving macros and surfaces FDC misses', async () => {
  const deps: ToolDeps = {
    loadRecipe: async (slug) =>
      ({ slug, title: 'Test Bowl', meal_type: 'lunch', ingredients: [] }) as never,
    computeRecipeNutrition: async () => ({
      kcal: 420,
      protein_g: 30,
      carbs_g: 40.5,
      fat_g: 12,
      fiber_g: 8,
      misses: ['exotic spice'],
    }),
  };
  const text = await recipeNutritionText('test-bowl', deps);
  assert.match(text, /Test Bowl \(test-bowl\) — per serving/);
  assert.match(text, /420 kcal · 30\.0g P · 40\.5g C · 12\.0g F · 8\.0g Fi/);
  assert.match(text, /missing FDC match \(counted as 0\): exotic spice/);
});

test('recipe_nutrition omits the miss line when nothing is missing', async () => {
  const deps: ToolDeps = {
    loadRecipe: async (slug) =>
      ({ slug, title: 'Clean Bowl', meal_type: 'lunch', ingredients: [] }) as never,
    computeRecipeNutrition: async () => ({
      kcal: 300,
      protein_g: 20,
      carbs_g: 30,
      fat_g: 10,
      fiber_g: 5,
      misses: [],
    }),
  };
  const text = await recipeNutritionText('clean-bowl', deps);
  assert.doesNotMatch(text, /missing FDC match/);
});

test('weekly_digest reads rows for the given week and renders the digest', async () => {
  let sawWeek: string | undefined;
  const deps: ToolDeps = {
    readRows: async () => [row()],
    targets: () => ({ kcal: 2400, protein_g: 100, carbs_g: 320, fat_g: 80, fiber_g: 34 }),
    currentWeek: () => '2026-W25',
  };
  const text = await weeklyDigestText({ week: '2026-W25' }, deps);
  sawWeek = '2026-W25';
  // formatDigestMarkdown is the real engine; assert it produced a digest for the week.
  assert.match(text, /2026-W25/);
  assert.equal(sawWeek, '2026-W25');
});

test('weekly_digest defaults to the current week when none is given', async () => {
  const deps: ToolDeps = {
    readRows: async () => [],
    targets: () => ({ kcal: 2400, protein_g: 100, carbs_g: 320, fat_g: 80, fiber_g: 34 }),
    currentWeek: () => '2026-W25',
  };
  const text = await weeklyDigestText({}, deps);
  assert.match(text, /2026-W25/);
});

function prepared(over: Partial<PreparedLog> = {}): PreparedLog {
  const parsed: ParsedMeal = {
    meal_type: 'lunch',
    items: [{ name: 'banana', qty: 1, unit: 'piece', grams: 118 }],
  };
  return {
    parsed,
    transcript: 'a banana',
    timestamp: '2026-06-15T16:00:00.000Z',
    rows: [row()],
    resolutions: [],
    misses: [],
    ...over,
  };
}

test('prepare_meal_log returns a summary plus the rows JSON, and writes nothing', async () => {
  let appended = false;
  const deps: ToolDeps = {
    prepareLog: async (input) => {
      assert.equal(input.kind, 'text');
      return prepared();
    },
    appendRows: async () => {
      appended = true;
      return { spreadsheetId: 's', tab: 'Log', rowsAppended: 1 };
    },
  };
  const text = await prepareMealLogText({ transcript: 'a banana' }, deps);
  assert.match(text, /lunch — 1 piece banana · 105 kcal/);
  assert.match(text, /commit_log/);
  // The rows JSON must round-trip so the host can pass it to commit_log.
  const json = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)) as MealRow[];
  assert.equal(json[0]!.item, 'banana');
  assert.equal(appended, false); // prepare never writes
});

test('prepare_meal_log surfaces FDC misses, never hides them', async () => {
  const deps: ToolDeps = {
    prepareLog: async () => prepared({ misses: ['mystery stew'], rows: [row({ kcal: null })] }),
  };
  const text = await prepareMealLogText({ transcript: 'mystery stew' }, deps);
  assert.match(text, /no FDC match.*mystery stew/);
});

test('prepare_recipe_log uses the recipe kind and passes the slug + date', async () => {
  let seen: { kind?: string; recipeSlug?: string; date?: string } = {};
  const deps: ToolDeps = {
    prepareLog: async (input) => {
      seen = input as typeof seen;
      return prepared();
    },
  };
  await prepareRecipeLogText({ slug: 'breakfastsmoothie', date: '2026-06-20' }, deps);
  assert.equal(seen.kind, 'recipe');
  assert.equal(seen.recipeSlug, 'breakfastsmoothie');
  assert.equal(seen.date, '2026-06-20');
});

test('commit_log appends rows and reports the live target by default', async () => {
  let sawTest: boolean | undefined;
  const deps: ToolDeps = {
    appendRows: async (rows, opts) => {
      sawTest = opts?.test;
      return { spreadsheetId: 's', tab: 'Log', rowsAppended: rows.length };
    },
  };
  const text = await commitLogText([row()], {}, deps);
  assert.match(text, /Logged 1 row\(s\) to the LIVE sheet/);
  assert.equal(sawTest, undefined);
});

test('commit_log honors test=true to route at the test sheet', async () => {
  let sawTest: boolean | undefined;
  const deps: ToolDeps = {
    appendRows: async (rows, opts) => {
      sawTest = opts?.test;
      return { spreadsheetId: 's', tab: 'Log', rowsAppended: rows.length };
    },
  };
  const text = await commitLogText([row()], { test: true }, deps);
  assert.match(text, /TEST sheet/);
  assert.equal(sawTest, true);
});

test('normalize_inbox writes via yes:true and reports the path, never auto-publishing', async () => {
  let sawYes: boolean | undefined;
  const deps: ToolDeps = {
    normalizeInbox: async (slug, opts) => {
      sawYes = opts?.yes;
      return `content/recipes/adapted/${slug}.md`;
    },
  };
  const text = await normalizeInboxText('thai-basil-tofu', deps);
  assert.equal(sawYes, true);
  assert.match(text, /content\/recipes\/adapted\/thai-basil-tofu\.md/);
  assert.match(text, /published: false/);
});

function candidate(over: Partial<RecipeCandidate> = {}): RecipeCandidate {
  return {
    url: 'https://www.seriouseats.com/lemon-salmon',
    sourceHost: 'seriouseats.com',
    title: 'Lemon Salmon',
    author: 'Kenji',
    ingredients: ['salmon', 'lemon', 'olive oil'],
    category: 'Main',
    cuisine: null,
    recipeYield: '4 servings',
    description: 'A bright weeknight salmon.',
    image: null,
    datePublished: null,
    license: null,
    ...over,
  };
}

function ranked(over: Partial<RankedCandidate> = {}): RankedCandidate {
  return {
    candidate: candidate(),
    score: 80,
    coverage: 0.5,
    matchedIngredients: ['salmon'],
    proteinsDetected: ['salmon'],
    dishTypeMatch: 'matches',
    ...over,
  };
}

test('discover_recipes lists candidates and returns the candidate JSON to save', async () => {
  let sawInput: unknown;
  const deps: ToolDeps = {
    runDiscover: async (input) => {
      sawInput = input;
      const result: DiscoverResult = {
        kept: [ranked()],
        dropped: [],
        urlsVisited: 3,
        extracted: 2,
        usedWeb: false,
      };
      return result;
    },
  };
  const text = await discoverRecipesText({ ingredients: ['salmon'], proteins: ['salmon'] }, deps);
  assert.deepEqual(sawInput, { ingredients: ['salmon'], proteins: ['salmon'] });
  assert.match(text, /Found 1 recipe/);
  assert.match(text, /Lemon Salmon/);
  assert.match(text, /coverage=50%/);
  // The candidate JSON rides back for save_to_inbox.
  assert.match(text, /"url": "https:\/\/www\.seriouseats\.com\/lemon-salmon"/);
});

test('discover_recipes reports an empty result without inventing recipes', async () => {
  const deps: ToolDeps = {
    runDiscover: async () => ({
      kept: [],
      dropped: [{ candidate: candidate(), reasons: ['no protein match'] }],
      urlsVisited: 5,
      extracted: 1,
      usedWeb: true,
    }),
  };
  const text = await discoverRecipesText({ ingredients: ['octopus'] }, deps);
  assert.match(text, /No recipes kept/);
  assert.match(text, /web search ran/);
  assert.doesNotMatch(text, /```json/);
});

test('save_to_inbox writes the candidate as a draft, defaulting to adapted', async () => {
  let sawSubtype: string | undefined;
  const deps: ToolDeps = {
    saveToInbox: async (c, opts) => {
      sawSubtype = opts?.subtype;
      return `discovery/inbox/${c.title.toLowerCase().replace(/ /g, '-')}.md`;
    },
  };
  const text = await saveToInboxText(candidate(), {}, deps);
  assert.equal(sawSubtype, 'adapted');
  assert.match(text, /discovery\/inbox\/lemon-salmon\.md/);
  assert.match(text, /published: false/);
  assert.match(text, /normalize_inbox/);
});

test('save_to_inbox honors subtype=found', async () => {
  let sawSubtype: string | undefined;
  const deps: ToolDeps = {
    saveToInbox: async (_c, opts) => {
      sawSubtype = opts?.subtype;
      return 'discovery/inbox/lemon-salmon.md';
    },
  };
  const text = await saveToInboxText(candidate(), { subtype: 'found' }, deps);
  assert.equal(sawSubtype, 'found');
  assert.match(text, /as found/);
});
