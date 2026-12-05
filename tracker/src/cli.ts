#!/usr/bin/env node
import Anthropic from '@anthropic-ai/sdk';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { isoWeekStamp, rowsToCsv } from './backup.js';
import { REPO_ROOT } from './config.js';
import { parseDateArg } from './date.js';
import { formatNutrients, pad } from './format.js';
import { computeRecipeNutrition } from './nutrition.js';
import {
  prepareLog,
  summarizeDay,
  type ItemResolution,
  type PreparedLog,
} from './log-core.js';
import { ask, editJson } from './prompt.js';
import { loadRecipe } from './recipe.js';
import { recordMeal } from './record.js';
import { appendRows, installDashboard, readRows } from './sheets.js';
import { transcribe } from './transcribe.js';

const HELP = `Usage: pnpm log [options]

Modes (mutually exclusive):
  (default)       Parse, look up nutrition, confirm, then append to SHEETS_ID.
  --test          Same as default but appends to SHEETS_ID_TEST.
  --dry-run       Parse, look up nutrition, print the would-write rows.
                  Never touches Sheets.
  --today         Read back today's rows and print a totals summary.
                  Read-only; no recording, parsing, or writing. Combine
                  with --test to summarize the test sheet.
  --backup        Export the whole live sheet to a CSV snapshot at
                  $HC_BACKUP_DIR/<ISO-week>.csv (e.g. 2026-W22.csv), or
                  data/log-backup/ (gitignored) when HC_BACKUP_DIR is unset.
                  Read-only. With --dry-run, prints the target + preview
                  instead of writing.
  --dashboard     Install/refresh an at-a-glance "Dashboard" tab in the
                  sheet: daily totals + a per-meal calorie breakdown, driven
                  by live formulas. Non-destructive to the log. Combine with
                  --test (build on the test sheet) or --dry-run (preview the
                  formulas without writing).

Input (mutually exclusive):
  (default)       Record voice from the mic and transcribe locally.
  --text "..."    Skip recording + whisper; use this string as the transcript.
  --recipe <slug> Load content/recipes/original/<slug>.md and use its
                  ingredients (exact grams, no AI estimation).

Read-only:
  --nutrition     With --recipe <slug>: compute and print the recipe's
                  per-serving nutrition (sum of FDC lookups across its
                  ingredients). No recording, parsing, or Sheets write.
                  Ingredients with no FDC match are flagged, never guessed.

Other:
  --date <YYYY-MM-DD>  Backdate the entry to this day (anchored at noon
                  local) instead of now — for catching up on missed meals.
                  Must be today or earlier. Works with any input/write mode;
                  not with the read-only --today / --backup modes.
  --yes           Skip the [y/n/edit] confirmation. Use with care.
  --help          Show this message.

Examples:
  pnpm log --dry-run --text "two eggs and toast for breakfast"
  pnpm log --test    --text "a banana"
  pnpm log --recipe sunday-scramble --dry-run    # exact portions, no AI
  pnpm log:recipe sunday-scramble                # same, via script alias
  pnpm log                                       # voice → live sheet
  pnpm log --today                               # summarize today's totals
  pnpm log --backup                              # snapshot the sheet to CSV
  pnpm log --dashboard                           # build/refresh the Dashboard tab
  pnpm log --dashboard --dry-run                 # preview the formulas, no write
  pnpm log --date 2026-06-03 --text "grilled chicken salad for lunch"
                                                 # backdate a missed meal
  pnpm log:recipe sunday-scramble --nutrition    # per-serving macros, no write
`;

async function getTranscript(textArg: string | undefined): Promise<string> {
  if (textArg) {
    console.log(`📝 ${textArg}`);
    return textArg;
  }
  const wavPath = await recordMeal();
  console.log('🎯 Transcribing...');
  const text = await transcribe(wavPath);
  console.log(`   "${text}"`);
  return text;
}

/** Narrate the parsed meal — meal_type + each item. `exact` flags the recipe
 * path (exact grams) versus the AI-estimated voice/text path (≈ grams). */
function printParsed(prepared: PreparedLog, exact: boolean): void {
  console.log(`   meal_type: ${prepared.parsed.meal_type}`);
  for (const item of prepared.parsed.items) {
    if (exact) {
      console.log(`     - ${item.qty} ${item.unit} ${item.name} (${item.grams}g exact)`);
    } else {
      const ref = item.recipe_slug ? ` [recipe:${item.recipe_slug}]` : '';
      console.log(`     - ${item.qty} ${item.unit} ${item.name} (≈${item.grams}g)${ref}`);
    }
  }
}

/** Narrate how each item resolved, in the order prepareLog recorded it. */
function printResolutions(resolutions: ItemResolution[]): void {
  for (const r of resolutions) {
    const label = pad(r.name, 28);
    if (r.kind === 'recipe') {
      console.log(
        `   ${label} → 📖 recipe "${r.slug}" × ${r.servings} serving(s) (${r.kcal} kcal)`,
      );
      if (r.misses.length > 0) {
        console.log(
          `      ⚠️  ${r.misses.length} ingredient(s) missing FDC match ` +
            `(counted as 0): ${r.misses.join(', ')}`,
        );
      }
    } else if (r.kind === 'recipe-missing') {
      console.log(`   ${label} → ⚠️  recipe "${r.slug}" not found; treating as a plain food.`);
    } else if (r.kind === 'fdc') {
      console.log(`   ${label} → fdc:${r.food.fdc_id} "${r.food.description}" [${r.food.data_type}]`);
      console.log(`      ${formatNutrients(r.food.nutrients)}`);
    } else {
      console.log(`   ${label} → ⚠️  not found in FDC; row will have null nutrients`);
    }
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      'dry-run': { type: 'boolean', default: false },
      test: { type: 'boolean', default: false },
      today: { type: 'boolean', default: false },
      backup: { type: 'boolean', default: false },
      dashboard: { type: 'boolean', default: false },
      nutrition: { type: 'boolean', default: false },
      yes: { type: 'boolean', default: false },
      text: { type: 'string' },
      recipe: { type: 'string' },
      date: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
    allowPositionals: false,
  });

  if (values.help) {
    process.stdout.write(HELP);
    return;
  }

  // --today is a read-only summary mode: no recording, parsing, or writing.
  // It only meaningfully combines with --test (which sheet to read).
  if (values.today) {
    if (values['dry-run'] || values.text || values.recipe || values.yes || values.date) {
      throw new Error('--today is read-only; combine it only with --test.');
    }
    const { text } = await summarizeDay({ test: values.test });
    console.log(text);
    return;
  }

  // --backup is a read-only export of the live sheet to a weekly CSV
  // snapshot. It only meaningfully combines with --dry-run (preview).
  if (values.backup) {
    if (values.test || values.text || values.recipe || values.yes || values.today || values.date) {
      throw new Error('--backup is read-only; combine it only with --dry-run.');
    }
    const rows = await readRows();
    // Meal logs are personal health data, so they never land in this repo:
    // HC_BACKUP_DIR points at a private location, and the fallback is gitignored.
    const dir = process.env.HC_BACKUP_DIR || join(REPO_ROOT, 'data', 'log-backup');
    const file = join(dir, `${isoWeekStamp(new Date())}.csv`);
    const csv = rowsToCsv(rows);
    if (values['dry-run']) {
      console.log(`📦 DRY RUN — would write ${rows.length} row(s) to ${file}:`);
      console.log(csv.split('\n').slice(0, 4).join('\n'));
      return;
    }
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, csv);
    console.log(`📦 Backed up ${rows.length} row(s) to ${file}`);
    return;
  }

  // --dashboard installs/refreshes the at-a-glance Dashboard tab. It writes
  // only that tab (never the log), so it composes with --test (which sheet)
  // and --dry-run (preview the formulas), but no input/write flags.
  if (values.dashboard) {
    if (values.text || values.recipe || values.yes || values.today || values.backup || values.date) {
      throw new Error('--dashboard only combines with --test and --dry-run.');
    }
    const result = await installDashboard({ test: values.test, dryRun: values['dry-run'] });
    if (values['dry-run']) {
      console.log(
        `📊 DRY RUN — would build the "${result.dashboardTab}" tab reading from "${result.logTab}":`,
      );
      for (const c of result.cells) console.log(`   ${c.a1}: ${c.value}`);
      return;
    }
    console.log(
      `📊 ${result.created ? 'Created' : 'Refreshed'} the "${result.dashboardTab}" tab ` +
        `(reads from "${result.logTab}") in ${result.spreadsheetId}.`,
    );
    return;
  }

  // --nutrition is a read-only compute: sum a recipe's per-serving nutrition
  // from FDC. It needs a --recipe slug and writes nothing, so it rejects the
  // write/input and other read-only flags.
  if (values.nutrition) {
    if (!values.recipe) {
      throw new Error('--nutrition needs a recipe: pnpm log:recipe <slug> --nutrition');
    }
    if (
      values.text ||
      values.yes ||
      values.date ||
      values.test ||
      values['dry-run'] ||
      values.today ||
      values.backup ||
      values.dashboard
    ) {
      throw new Error('--nutrition is read-only; combine it only with --recipe <slug>.');
    }
    const recipe = await loadRecipe(values.recipe);
    const n = await computeRecipeNutrition(recipe);
    console.log(`\n📖 ${recipe.title} (${recipe.slug}) — per serving`);
    console.log(
      `   ${n.kcal} kcal · ${n.protein_g.toFixed(1)}g P · ${n.carbs_g.toFixed(1)}g C · ` +
        `${n.fat_g.toFixed(1)}g F · ${n.fiber_g.toFixed(1)}g Fi`,
    );
    if (n.misses.length > 0) {
      console.log(
        `   ⚠️  ${n.misses.length} ingredient(s) missing FDC match ` +
          `(counted as 0): ${n.misses.join(', ')}`,
      );
    }
    return;
  }

  if (values['dry-run'] && values.test) {
    throw new Error('--dry-run and --test are mutually exclusive.');
  }
  if (values.text && values.recipe) {
    throw new Error('--text and --recipe are mutually exclusive.');
  }

  // Validate --date up front so a bad date fails before we record audio, call
  // Claude, or hit FDC. prepareLog re-resolves it into the row timestamp.
  if (values.date) {
    parseDateArg(values.date);
    console.log(`📅 Backdating to ${values.date} (12:00 local).`);
  }

  // 1. Prepare the rows — from a recipe file, or from voice/text via Claude —
  //    then narrate. prepareLog does the parse + FDC lookups; the CLI owns the
  //    narration, the confirm loop, and the write.
  let prepared: PreparedLog;
  if (values.recipe) {
    prepared = await prepareLog({ kind: 'recipe', recipeSlug: values.recipe, date: values.date });
    console.log(`📖 Recipe: ${prepared.recipe?.title} (${prepared.recipe?.slug})`);
    printParsed(prepared, true);
  } else {
    const transcript = await getTranscript(values.text);
    console.log('🤖 Parsing into structured items...');
    prepared = await prepareLog({ kind: 'text', transcript, date: values.date });
    printParsed(prepared, false);
  }

  console.log('🍎 Looking up nutrition (USDA FoodData Central)...');
  printResolutions(prepared.resolutions);
  let rows = prepared.rows;

  // 2. Dry-run short-circuit — never touches Sheets.
  if (values['dry-run']) {
    console.log(`\n📊 DRY RUN — would write ${rows.length} row(s):`);
    for (const row of rows) console.log(`   ${JSON.stringify(row)}`);
    return;
  }

  // 3. Confirmation loop ([y/n/edit]). --yes skips it.
  const target = values.test ? 'TEST' : 'LIVE';
  if (!values.yes) {
    for (;;) {
      console.log(`\nReview ${rows.length} row(s) to log to ${target} sheet:`);
      for (const row of rows) console.log(`   ${JSON.stringify(row)}`);
      const reply = (await ask(`Log to ${target} sheet? [y/n/edit] `)).toLowerCase();
      if (reply === 'y' || reply === 'yes') break;
      if (reply === 'n' || reply === 'no') {
        console.log('Discarded. Nothing written.');
        return;
      }
      if (reply === 'e' || reply === 'edit') {
        rows = await editJson(rows);
        continue;
      }
      console.log('Expected y / n / edit.');
    }
  }

  // 4. Write
  const result = await appendRows(rows, { test: values.test });
  console.log(
    `✅ Logged ${result.rowsAppended} row(s) to ${target} sheet ` +
      `(${result.spreadsheetId}, tab "${result.tab}").`,
  );
}

main().catch((err: unknown) => {
  if (err instanceof Anthropic.APIError) {
    console.error(`❌ Anthropic ${err.status}: ${err.message}`);
  } else if (err instanceof Error) {
    console.error(`❌ ${err.message}`);
  } else {
    console.error('❌ Unknown error:', err);
  }
  process.exit(1);
});
