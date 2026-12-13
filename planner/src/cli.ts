import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { DailyTargets } from '@healthy-cooking/shared';
import { isoWeekStamp } from 'tracker/backup';
import { REPO_ROOT } from 'tracker/config';
import { formatDigestMarkdown, weeklyDigest } from 'tracker/digest';
import { ask } from 'tracker/prompt';
import { readRows } from 'tracker/sheets';
import { createGapFiller } from './discover.js';
import { buildMenu, upcomingMonday, weekdayLabels, writeMenu } from './emit.js';
import { gatherFocus } from './focus.js';
import { fillMenuFile, writeMenuFile } from './menu-nutrition.js';
import { loadLibrary } from './library.js';
import { computeMealNutrition } from './nutrition.js';
import { profile } from './targets.config.js';
import { ACTIVITY_FACTORS, computeTargets } from './targets.js';
import { selectWeek } from './select.js';
import { sumDay, validateDay } from './validate.js';
import type { MenuDay } from './types.js';

/** Print the daily targets derived from the profile, showing the work so the
 * numbers are auditable (per the repo's "never invent nutrition" posture). */
function printTargets(): void {
  const b = computeTargets(profile);
  const t = b.targets;
  const factor = ACTIVITY_FACTORS[profile.activity];

  const lines = [
    `Profile: ${profile.sex}, age ${profile.age}, ${profile.heightIn} in, ${profile.weightLb} lb`,
    `         activity: ${profile.activity} (×${factor}) · goal: ${profile.goal}`,
    ``,
    `  BMR (Mifflin–St Jeor):   ${b.bmr} kcal/day`,
    `  Maintenance (TDEE):      ${b.tdee} kcal/day`,
    `  Deficit${b.explicitTarget ? ' (implied)' : '        '}:        −${b.deficitKcal} kcal/day  (≈${b.weeklyLossLb} lb/week)`,
    ``,
    `Daily targets${b.explicitTarget ? ' (kcal set explicitly)' : ''}:`,
    `  ${t.kcal} kcal`,
    `  ${t.protein_g} g protein   (floor; spread across 3 meals + 2 snacks)`,
    `  ${t.carbs_g} g carbs`,
    `  ${t.fat_g} g fat`,
    `  ${t.fiber_g} g fiber`,
    ``,
    `These are the values to copy into a menu's \`targets:\` block, or run`,
    `\`pnpm menu\` to build a full week against them (see docs/menus.md).`,
  ];
  console.log(lines.join('\n'));
}

/** Render the per-day validation report against the daily targets. */
function printValidation(days: MenuDay[], targets: DailyTargets): void {
  console.log('\nDaily nutrition vs targets:');
  for (const day of days) {
    const total = sumDay(day.meals);
    const verdict = validateDay(total, targets);
    const macros = `${total.kcal} kcal · ${total.protein_g}P · ${total.carbs_g}C · ${total.fat_g}F · ${total.fiber_g}fiber`;
    if (verdict.onTarget) {
      console.log(`  ✓ ${day.label.padEnd(10)} ${macros}`);
    } else {
      console.log(`  ⚠ ${day.label.padEnd(10)} ${macros}`);
      for (const flag of verdict.flags) console.log(`      - ${flag}`);
    }
  }
}

async function runMenu(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      text: { type: 'string' },
      days: { type: 'string', default: '7' },
      'dry-run': { type: 'boolean', default: false },
      yes: { type: 'boolean', default: false },
      slug: { type: 'string' },
    },
  });

  const days = Math.max(1, Math.min(7, Number.parseInt(values.days ?? '7', 10) || 7));

  // 1. Focus — name the week (text or voice → structured).
  console.log('🍳 Gathering this week’s focus...');
  const focus = await gatherFocus({ text: values.text });
  console.log(`   Focus: ${focus.focus_ingredients.join(', ')}`);
  if (focus.notes) console.log(`   Notes: ${focus.notes}`);

  // 2. Targets — derived from the profile (cited, never invented).
  const targets = computeTargets(profile).targets;
  console.log(
    `   Targets: ${targets.kcal} kcal · ${targets.protein_g}g protein · ${targets.fiber_g}g fiber`,
  );

  // 3. Library — load the recipe collection.
  console.log('📚 Loading recipe library...');
  const library = await loadLibrary();
  console.log(`   ${library.length} loggable recipe(s) available.`);

  // 4. Select — library-first, discovery fills the gaps.
  console.log(`🗓️  Planning ${days} day(s)...`);
  const gap = createGapFiller();
  const menuDays = await selectWeek(library, focus, weekdayLabels(days), {
    mealNutrition: (recipe) => computeMealNutrition(recipe.ingredients),
    discoverMeal: (slot, f) => gap.discoverMeal(slot, f),
  });

  // 5. Validate — show each day against the targets.
  printValidation(menuDays, targets);

  // 6. Build the draft (always published: false).
  const now = new Date();
  const rendered = buildMenu({
    focus,
    targets,
    days: menuDays,
    weekStart: upcomingMonday(now),
    today: now,
    slug: values.slug,
  });

  if (values['dry-run']) {
    console.log(`\n--- ${rendered.filename} (dry run, not written) ---\n`);
    console.log(rendered.content);
    return;
  }

  console.log(`\n--- ${rendered.filename} ---\n`);
  console.log(rendered.content);

  if (!values.yes) {
    const answer = (await ask('\nWrite this draft to content/menus/? [y/n] ')).toLowerCase();
    if (answer !== 'y' && answer !== 'yes') {
      console.log('Aborted — nothing written.');
      return;
    }
  }

  const path = await writeMenu(rendered);
  console.log(`\n✅ Wrote ${path}`);
  console.log('   Draft is published: false. Review the meals, fill any TODO slots,');
  console.log('   then flip published: true to publish (your call, always).');
}

/**
 * Read-only weekly digest: read the log, aggregate the ISO week's totals +
 * per-logged-day averages against the profile's targets, and write a markdown
 * summary to data/digests/<ISO-week>.md (the digest sibling of log:backup's
 * CSV). Targets come from the planner (single source of truth), the log read
 * + aggregation from the tracker — this command is the one place both meet,
 * which is why it lives here rather than in `pnpm log`.
 */
async function runDigest(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      week: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      test: { type: 'boolean', default: false },
    },
  });

  const weekStamp = values.week ?? isoWeekStamp(new Date());
  console.log(`📅 Building digest for ${weekStamp}${values.test ? ' (test sheet)' : ''}...`);
  const rows = await readRows({ test: values.test });
  const targets = computeTargets(profile).targets;
  const digest = weeklyDigest(rows, weekStamp, targets);
  const markdown = formatDigestMarkdown(digest);

  if (values['dry-run']) {
    console.log(`\n--- data/digests/${weekStamp}.md (dry run, not written) ---\n`);
    console.log(markdown);
    return;
  }

  const dir = join(REPO_ROOT, 'data', 'digests');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${weekStamp}.md`);
  writeFileSync(file, markdown);
  console.log(`\n✅ Wrote ${file} (${digest.daysLogged}/7 days logged).`);
}

/** `pnpm menu:nutrition <slug>`: backfill FDC nutrition into a menu file's
 * blank meals (see menu-nutrition.ts), show the work, confirm, write. */
async function runMenuNutrition(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      'dry-run': { type: 'boolean', default: false },
      yes: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
    },
  });
  const slug = positionals[0]?.replace(/\.md$/, '');
  if (!slug) throw new Error('Usage: pnpm menu:nutrition <menu-slug> [--dry-run] [--yes] [--force]');
  const file = join(REPO_ROOT, 'content', 'menus', `${slug}.md`);

  console.log(`🥗 Looking up nutrition for ${slug}...`);
  const plan = await fillMenuFile(file, { force: values.force });
  if (plan.results.length === 0) {
    console.log('Every meal already has nutrition (use --force to recompute).');
    return;
  }

  let day = '';
  for (const r of plan.results) {
    if (r.day !== day) console.log(`\n${(day = r.day)}`);
    const t = r.totals;
    console.log(
      `  ${r.meal_type.padEnd(9)} ${t.kcal} kcal · ${t.protein_g}P · ${t.carbs_g}C · ${t.fat_g}F · ${t.fiber_g}fiber  ${r.basis === 'recipe' ? '(library recipe)' : ''}`,
    );
    console.log(`            ${r.title}`);
    if (r.basis === 'parsed') {
      for (const i of r.items) console.log(`              - ${i.name}, ${i.grams} g → ${i.fdc ?? 'NO FDC MATCH'}`);
    }
    if (r.misses.length) console.log(`            ⚠ FDC miss (counted as 0): ${r.misses.join(', ')}`);
  }

  if (values['dry-run']) {
    console.log('\n(dry run: nothing written)');
    return;
  }
  if (!values.yes) {
    const answer = (await ask(`\nWrite these numbers to content/menus/${slug}.md? [y/n] `)).toLowerCase();
    if (answer !== 'y' && answer !== 'yes') {
      console.log('Nothing written.');
      return;
    }
  }
  writeMenuFile(file, plan);
  console.log(`\n✅ Updated ${plan.results.length} meals in content/menus/${slug}.md`);
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'targets';
  switch (command) {
    case 'targets':
      printTargets();
      break;
    case 'menu':
      await runMenu(process.argv.slice(3));
      break;
    case 'digest':
      await runDigest(process.argv.slice(3));
      break;
    case 'nutrition':
      await runMenuNutrition(process.argv.slice(3));
      break;
    default:
      console.error(
        `Unknown command: ${command}\nUsage: pnpm menu | pnpm menu:targets | pnpm menu:nutrition <slug> | pnpm digest`,
      );
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
