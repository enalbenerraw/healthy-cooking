#!/usr/bin/env node
import Anthropic from '@anthropic-ai/sdk';
import { parseArgs } from 'node:util';
import type { MealRow } from '@healthy-cooking/shared';
import { lookupFood } from './fdc.js';
import { formatNutrients, pad } from './format.js';
import { parseMeal } from './parse.js';
import { recordMeal } from './record.js';
import { transcribe } from './transcribe.js';

const HELP = `Usage: pnpm log [options]

Options:
  --dry-run       Phase 2 only: parse, look up nutrition, print the would-write row.
                  (Default and currently the only supported mode. Sheet writes land in Phase 3.)
  --text "..."    Skip recording + whisper; use this string as the transcript.
                  Useful for testing without a mic or before whisper.cpp is built.
  --help          Show this message.

Examples:
  pnpm log --dry-run
  pnpm log --dry-run --text "two scrambled eggs with a slice of sourdough toast for breakfast"
`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      'dry-run': { type: 'boolean', default: true },
      text: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
    allowPositionals: false,
  });

  if (values.help) {
    process.stdout.write(HELP);
    return;
  }

  if (!values['dry-run']) {
    throw new Error(
      'Live sheet writes are not implemented yet — Phase 3 will add them. Run with --dry-run.',
    );
  }

  // 1. Get a transcript, either from voice or from --text.
  let transcript: string;
  if (values.text) {
    transcript = values.text;
    console.log(`📝 ${transcript}`);
  } else {
    const wavPath = await recordMeal();
    console.log('🎯 Transcribing...');
    transcript = await transcribe(wavPath);
    console.log(`   "${transcript}"`);
  }

  // 2. Structured parse via Claude Haiku 4.5.
  console.log('🤖 Parsing into structured items...');
  const parsed = await parseMeal(transcript);
  console.log(`   meal_type: ${parsed.meal_type}`);
  for (const item of parsed.items) {
    console.log(`     - ${item.qty} ${item.unit} ${item.name}`);
  }

  // 3. USDA FoodData Central lookups, one per item.
  console.log('🍎 Looking up nutrition (USDA FoodData Central)...');
  const rows: MealRow[] = [];
  const timestamp = new Date().toISOString();

  for (const item of parsed.items) {
    const food = await lookupFood(item.name);
    const label = pad(item.name, 28);

    if (food) {
      console.log(`   ${label} → fdc:${food.fdc_id} "${food.description}" [${food.data_type}]`);
      console.log(`      ${formatNutrients(food.nutrients)}`);
      rows.push({
        timestamp,
        meal_type: parsed.meal_type,
        item: item.name,
        qty: item.qty,
        unit: item.unit,
        kcal: food.nutrients.kcal ?? null,
        protein_g: food.nutrients.protein_g ?? null,
        carbs_g: food.nutrients.carbs_g ?? null,
        fat_g: food.nutrients.fat_g ?? null,
        fiber_g: food.nutrients.fiber_g ?? null,
        fdc_id: food.fdc_id,
        fdc_description: food.description,
        raw_transcript: transcript,
      });
    } else {
      console.log(`   ${label} → ⚠️  not found in FDC; row will have null nutrients`);
      rows.push({
        timestamp,
        meal_type: parsed.meal_type,
        item: item.name,
        qty: item.qty,
        unit: item.unit,
        kcal: null, protein_g: null, carbs_g: null, fat_g: null, fiber_g: null,
        fdc_id: null,
        fdc_description: null,
        raw_transcript: transcript,
      });
    }
  }

  // 4. Print what Phase 3 will write to the sheet.
  console.log(`\n📊 DRY RUN — would write ${rows.length} row(s) to the sheet:`);
  for (const row of rows) {
    console.log(`   ${JSON.stringify(row)}`);
  }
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
